import { createSocket, type Socket } from "node:dgram";
import type { Socket as Tcp } from "node:net";
import { lookup } from "node:dns/promises";
import { setTimeout, clearTimeout } from "node:timers";
import { SocksClient } from "socks";
import {
  type Config,
  type UdpTarget,
  type Gateway,
  decide,
  enabled,
  profile,
  isLoopback,
  ipv4,
} from "../shared/routing";
import type { Entry } from "../shared/contracts";
import { interfaces } from "./connect";

const loop = "127.0.0.1";
// Buffer startup bursts without allowing an unavailable relay to grow indefinitely.
const maxQueuePackets = 256,
  maxQueueBytes = 1024 * 1024;
type Flow = { send: (b: Buffer) => void; end: (state: Entry["state"]) => void };
type Hooks = {
  config: () => Config;
  reserved: (port: number) => boolean;
  event: (entry: Entry) => void;
  bytes: (entry: Entry, n: number) => void;
};
function close(s: Socket) {
  try {
    s.close();
  } catch {
    /* Already closed or not bound. */
  }
}

// One fixed destination per loopback socket. A different connected upstream
// socket for each local sender prevents one client's replies reaching another.
export class UdpRelay {
  readonly inbound = createSocket("udp4");
  private flows = new Map<number, Flow>();
  private closed = false;
  private signature = "";
  private queuedBytes = 0;
  dropped = 0;
  private drop(n = 1) {
    if (this.hooks.config().history) this.dropped += n;
  }
  local = 0;
  constructor(
    readonly agent: string,
    readonly target: UdpTarget,
    private hooks: Hooks,
  ) {
    this.inbound.on("error", () => this.close());
    this.inbound.on("message", (data, from) => {
      if (
        this.closed ||
        from.address !== loop ||
        !this.local ||
        this.hooks.reserved(from.port)
      )
        return;
      const flow = this.flows.get(from.port);
      if (flow) flow.send(data);
      else if (this.flows.size < 32) this.start(from.port, data);
      else this.drop();
    });
  }
  async listen() {
    await new Promise<void>((resolve, reject) => {
      const error = (e: Error) => reject(e);
      this.inbound.once("error", error);
      this.inbound.bind(0, loop, () => {
        this.inbound.off("error", error);
        this.local = this.inbound.address().port;
        resolve();
      });
    });
    this.refresh();
  }
  refresh() {
    const c = this.hooks.config();
    const { host, port } = this.target;
    if (
      !enabled(c, this.agent) ||
      !profile(c, this.agent).udp?.some(
        (t) => t.host === host && t.port === port,
      )
    )
      this.close();
    if (this.closed) return false;
    const signature = JSON.stringify(decide(c, this.agent, host));
    if (signature !== this.signature) {
      this.signature = signature;
      for (const f of this.flows.values()) f.end("权限撤销");
    }
    return true;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.local = 0;
    for (const f of this.flows.values()) f.end("权限撤销");
    close(this.inbound);
  }
  private start(sender: number, first: Buffer) {
    const { target, agent, hooks } = this;
    const c = hooks.config();
    const {
      g,
      via: gatewayId,
      blocked,
      rule,
      fallback,
    } = decide(c, agent, target.host);
    const entry: Entry = {
      ...target,
      agent,
      at: Date.now(),
      gatewayId,
      gateway: g?.name ?? "缺失",
      system: g?.kind === "system",
      protocol: "UDP",
      rule,
      fallback,
      bytes: 0,
      state: "连接中",
    };
    hooks.event(entry);
    if (!g || blocked || !enabled(c, agent) || g.kind === "http") {
      entry.state = "已拒绝";
      return;
    }
    const via: Gateway = g;
    const socks = via.kind === "socks5";
    const socket = createSocket(
      socks && via.address === "::1" ? "udp6" : "udp4",
    );
    let control: Tcp | undefined;
    let stopped = false,
      ready = false;
    const queue: Buffer[] = [];
    const releaseQueue = () => {
      for (const b of queue) this.queuedBytes -= b.length;
      queue.length = 0;
    };
    let timer = setTimeout(() => end("已结束"), 30000);
    const end = (state: Entry["state"]) => {
      if (stopped) return;
      stopped = true;
      if (state === "连接失败") this.drop(queue.length);
      releaseQueue();
      clearTimeout(timer);
      this.flows.delete(sender);
      entry.state = state;
      control?.destroy();
      close(socket);
    };
    const fail = () => end("连接失败");
    const count = (n: number) => {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(() => end("已结束"), 30000);
      hooks.bytes(entry, n);
    };
    const send = (data: Buffer) => {
      if (stopped) return;
      if (!ready) {
        if (
          queue.length >= maxQueuePackets ||
          this.queuedBytes + data.length > maxQueueBytes
        ) {
          this.drop();
          return;
        }
        this.queuedBytes += data.length;
        queue.push(data);
        return;
      }
      try {
        const packet = socks
          ? SocksClient.createUDPFrame({ remoteHost: target, data })
          : data;
        socket.send(packet, (err) => (err ? fail() : count(data.length)));
      } catch {
        fail();
      }
    };
    this.flows.set(sender, { send, end });
    send(first);
    socket.on("error", fail);
    socket.on("message", (packet) => {
      if (stopped || !ready) return;
      try {
        let data: Buffer = packet;
        if (socks) {
          if (packet.length < 7 || packet[0] || packet[1] || packet[2]) return;
          const frame = SocksClient.parseUDPFrame(packet);
          if (
            frame.remoteHost.port !== target.port ||
            (ipv4(target.host) && frame.remoteHost.host !== target.host)
          )
            return;
          data = frame.data;
        }
        this.inbound.send(data, sender, loop, (err) =>
          err ? fail() : count(data.length),
        );
      } catch {
        fail();
      }
    });
    const open = (host: string, port: number) => {
      if (stopped) return;
      if (isLoopback(host) && hooks.reserved(port)) return fail();
      try {
        socket.connect(port, host, () => {
          if (stopped) return;
          ready = true;
          entry.state = "已连接";
          for (const data of queue) send(data);
          releaseQueue();
        });
      } catch {
        fail();
      }
    };
    try {
      if (via.kind === "socks5") {
        const address = via.address ?? loop;
        const client = new SocksClient({
          command: "associate",
          proxy: { host: address, port: via.port, type: 5 },
          destination: { host: address === "::1" ? "::" : "0.0.0.0", port: 0 },
          timeout: 10000,
        });
        client.on("error", fail);
        client.once("established", ({ socket: tcp, remoteHost: r }) => {
          if (stopped) {
            tcp.destroy();
            return;
          }
          control = tcp;
          tcp.on("error", fail).on("close", fail);
          if (
            !r ||
            !r.port ||
            !(r.host === address || r.host === "0.0.0.0" || r.host === "::")
          )
            return fail();
          open(address, r.port);
        });
        client.connect();
      } else {
        const local =
          via.kind === "adapter" ? interfaces().get(via.device) : "0.0.0.0";
        if (!local) return fail();
        socket.bind(0, local, () => {
          if (stopped) return;
          if (ipv4(target.host)) open(target.host, target.port);
          else
            void lookup(target.host, { family: 4 }).then(
              (x) => open(x.address, target.port),
              fail,
            );
        });
      }
    } catch {
      fail();
    }
  }
}
