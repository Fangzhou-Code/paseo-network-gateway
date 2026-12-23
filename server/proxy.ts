import * as http from "node:http";
import { isIP, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import {
  allowed,
  decide,
  enabled,
  profile,
  useSsh,
  norm,
  type Config,
  type Gateway,
} from "../shared/routing";
import type { Entry, Usage } from "../shared/contracts";
import { connect, interfaces, authority } from "./connect";
import { UdpRelay } from "./udp";

export function destination(value: string, tunnel: boolean) {
  if (tunnel && !/^(\[[a-f0-9:.]+\]|[a-z0-9.-]+):[0-9]{1,5}$/i.test(value))
    throw Error();
  if (!tunnel && !/^http:\/\//i.test(value)) throw Error();
  const url = new URL(tunnel ? "http://" + value : value);
  const host = norm(url.hostname.replace(/^\[|\]$/g, ""));
  const port = Number(url.port || 80);
  if (
    !host ||
    !port ||
    url.username ||
    url.password ||
    url.hash ||
    (!isIP(host) && !/^[a-z0-9.-]+$/.test(host))
  )
    throw Error();
  return { host, port, url };
}
function transportHeaders(h: http.IncomingHttpHeaders) {
  const out = { ...h };
  for (const key of [
    "proxy-authorization",
    "proxy-authenticate",
    "proxy-connection",
    "connection",
    "upgrade",
    "keep-alive",
    "te",
    "trailer",
    "transfer-encoding",
    ...(h.connection ?? "").toLowerCase().split(","),
  ])
    delete out[key.trim()];
  return out;
}
type Live = {
  entry: Entry;
  gateway: Gateway;
  close: () => void;
  count: () => void;
};
export class Router {
  private opening = new Map<string, Promise<number | null>>();
  private logging: boolean;
  private udp = new Set<UdpRelay>();
  private ssh = new Map<string, "active" | "custom">();
  setSsh(agent: string, mode: "active" | "custom" | undefined) {
    if (mode) this.ssh.set(agent, mode);
    else this.ssh.delete(agent);
  }
  private log(entry: Entry) {
    if (!this.config.history) return;
    this.events.unshift(entry);
    this.events.length = Math.min(this.events.length, 200);
  }
  private countBytes(entry: Entry, delta: number) {
    if (delta <= 0 || !this.config.history) return;
    const { agent, gatewayId, gateway, system } = entry;
    const key = JSON.stringify([agent, gatewayId]);
    const item = this.usage.get(key) ?? {
      agent,
      gatewayId,
      gateway,
      system,
      bytes: 0,
    };
    item.bytes += delta;
    this.usage.set(key, item);
  }
  private config: Config;
  private listeners = new Map<
    string,
    { server: http.Server; port: number; clients: Set<Socket> }
  >();
  private live = new Set<Live>();
  private events: Entry[] = [];
  private usage = new Map<string, Usage>();
  constructor(config: Config) {
    this.config = config;
    this.logging = config.history;
  }
  clear() {
    for (const relay of this.udp) relay.dropped = 0;
    for (const l of this.live) l.count();
    this.events = [];
    this.usage.clear();
  }
  update(c: Config) {
    this.config = c;
    // Cancel starts that have not delivered their environment yet. Established
    // agents keep their old listener until restart so it can refuse new traffic.
    for (const agent of this.opening.keys()) {
      if (!enabled(c, agent)) this.close(agent);
    }
    for (const relay of this.udp) if (!relay.refresh()) this.udp.delete(relay);
    // A live TCP socket's counters continue advancing even with logging off.
    // Resample them on both edges so the disabled interval is never billed.
    if (this.logging !== c.history) this.clear();
    this.logging = c.history;
    for (const l of this.live) {
      const { agent } = l.entry;
      const current = c.gateways.find((g) => g.id === l.gateway.id);
      if (
        !enabled(c, agent) ||
        (l.entry.protocol === "SSH" && !useSsh(c, agent)) ||
        !allowed(c, agent, l.gateway.id) ||
        JSON.stringify(current) !== JSON.stringify(l.gateway)
      ) {
        l.entry.state = "权限撤销";
        l.close();
      }
    }
    // Update totals after closing old connections. Events keep the original name.
    if (this.usage.size) {
      const names = new Map(c.gateways.map((g) => [g.id, g.name]));
      for (const item of this.usage.values())
        item.gateway = names.get(item.gatewayId) ?? item.gateway;
    }
  }
  snapshot() {
    for (const l of this.live) l.count();
    return {
      devices: [...interfaces().keys()],
      events: this.events,
      usage: [...this.usage.values()],
      ssh: Object.fromEntries(this.ssh),
      udp: [...this.udp]
        .filter((x) => x.local)
        .map(({ agent, target, local, dropped }) => ({
          agent,
          ...target,
          local,
          dropped,
        })),
      ports: Object.fromEntries(
        [...this.listeners]
          .filter(([, v]) => v.port)
          .map(([k, v]) => [k, v.port]),
      ),
    };
  }
  close(agent: string) {
    this.opening.delete(agent);
    this.ssh.delete(agent);
    for (const relay of this.udp)
      if (relay.agent === agent) {
        relay.close();
        this.udp.delete(relay);
      }
    const l = this.listeners.get(agent);
    if (!l) return;
    this.listeners.delete(agent);
    for (const s of l.clients) s.destroy();
    l.server.close();
  }
  dispose() {
    for (const id of this.listeners.keys()) this.close(id);
  }
  async open(agent: string) {
    if (!enabled(this.config, agent)) {
      this.close(agent);
      return null;
    }
    const pending = this.opening.get(agent);
    if (pending) return pending;
    const start = this.start(agent);
    this.opening.set(agent, start);
    try {
      return await start;
    } finally {
      if (this.opening.get(agent) === start) this.opening.delete(agent);
    }
  }
  private async start(agent: string) {
    const old = this.listeners.get(agent);
    if (old?.port) {
      await this.openUdp(agent);
      if (this.listeners.get(agent) !== old) return null;
      return old.port;
    }
    if (old) throw Error("网关正在启动");
    const server = http.createServer(
      (req, res) => void this.forward(agent, req, req.socket, res),
    );
    server.on(
      "connect",
      (req, socket, head) =>
        void this.forward(agent, req, socket, undefined, head),
    );
    server.maxConnections = 128;
    server.keepAliveTimeout = 3000;
    const item = { server, clients: new Set<Socket>(), port: 0 };
    this.listeners.set(agent, item);
    server.on("connection", (s) => {
      item.clients.add(s);
      s.once("close", () => item.clients.delete(s));
      s.on("error", () => s.destroy());
    });
    try {
      await new Promise<void>((resolve, reject) => {
        // Closing during DNS/bind can suppress the listen callback entirely.
        // Always settle the wait, then check who owns this listener.
        const closed = () => resolve();
        server.once("close", closed);
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("close", closed);
          resolve();
        });
      });
      if (this.listeners.get(agent) !== item) return null;
      const address = server.address();
      if (!address || typeof address === "string") throw Error("入口已关闭");
      item.port = address.port;
      await this.openUdp(agent);
      if (this.listeners.get(agent) !== item) return null;
      return item.port;
    } catch (err) {
      if (this.listeners.get(agent) !== item) return null;
      this.close(agent);
      throw err;
    }
  }
  private async openUdp(agent: string) {
    const owner = this.listeners.get(agent);
    if (!owner) return;
    for (const target of profile(this.config, agent).udp ?? []) {
      if (
        [...this.udp].some(
          (x) =>
            x.agent === agent &&
            x.local &&
            x.target.host === target.host &&
            x.target.port === target.port,
        )
      )
        continue;
      const relay = new UdpRelay(agent, target, {
        config: () => this.config,
        reserved: (port) => [...this.udp].some((x) => x.local === port),
        event: (e) => this.log(e),
        bytes: (e, n) => {
          if (this.config.history) {
            e.bytes += n;
            this.countBytes(e, n);
          }
        },
      });
      try {
        await relay.listen();
        if (this.listeners.get(agent) !== owner || !relay.local) {
          relay.close();
          return;
        }
        this.udp.add(relay);
      } catch (e) {
        relay.close();
        throw e;
      }
    }
  }
  private async forward(
    agent: string,
    req: http.IncomingMessage,
    client: Duplex,
    res?: http.ServerResponse,
    head?: Buffer,
  ) {
    const fail = (status: number) => {
      if (client.destroyed) return;
      if (res) {
        if (res.headersSent) {
          res.destroy();
          return;
        }
        res.writeHead(status, { Connection: "close" });
        res.end();
      } else
        client.end(
          "HTTP/1.1 " +
            status +
            " " +
            http.STATUS_CODES[status] +
            "\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        );
    };
    let target;
    try {
      target = destination(req.url ?? "", !res);
    } catch {
      return fail(400);
    }
    const { host, port, url } = target;
    const ssh = !res && req.headers["x-paseo-protocol"] === "SSH";
    const {
      g,
      via: gatewayId,
      blocked,
      rule,
      fallback,
    } = decide(this.config, agent, host);
    const entry: Entry = {
      protocol: res ? "HTTP" : ssh ? "SSH" : "CONNECT",
      at: Date.now(),
      host,
      port,
      agent,
      rule,
      fallback,
      gatewayId,
      system: g?.kind === "system",
      gateway: g?.name ?? "缺失",
      state: "连接中",
      bytes: 0,
    };
    this.log(entry);
    const recursive = [...this.listeners.values()].some(
      (l) =>
        (l.port === port &&
          (host === "localhost" ||
            host.startsWith("127.") ||
            host === "::1" ||
            host.startsWith("::ffff:"))) ||
        (g && "port" in g && g.port === l.port),
    );
    if (
      blocked ||
      !g ||
      !enabled(this.config, agent) ||
      recursive ||
      (ssh && !useSsh(this.config, agent))
    ) {
      entry.state = "已拒绝";
      return fail(403);
    }
    let upstream: Socket | undefined,
      baseline = 0,
      ended = false;
    const count = () => {
      if (!upstream) return;
      const total = Math.max(
        0,
        upstream.bytesRead + upstream.bytesWritten - baseline,
      );
      const delta = total - entry.bytes;
      entry.bytes = total;
      this.countBytes(entry, delta);
    };
    const stop = () => {
      if (ended) return;
      ended = true;
      count();
      this.live.delete(live);
      if (entry.state === "已连接" || entry.state === "连接中")
        entry.state = "已结束";
      upstream?.destroy();
    };
    const live: Live = {
      entry,
      gateway: g,
      count,
      close: () => {
        stop();
        client.destroy();
      },
    };
    this.live.add(live);
    client.once("close", stop);
    const error = () => {
      if (ended) return;
      const established = entry.state === "已连接";
      entry.state = "连接失败";
      stop();
      if (established && !res) client.destroy();
      else fail(502);
    };
    try {
      const peer = await connect(g, host, port, !res);
      if (ended || client.destroyed) {
        peer.destroy();
        stop();
        return;
      }
      upstream = peer;
      baseline = peer.bytesRead + peer.bytesWritten;
      peer.on("error", error);
      if (!res) {
        entry.state = "已连接";
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head?.length) peer.write(head);
        peer.pipe(client);
        client.pipe(peer);
        peer.once("close", () => {
          stop();
          client.end();
        });
        return;
      }
      const headers = transportHeaders(req.headers);
      headers.host = authority(host, port);
      headers.connection = "close";
      const outgoing = http.request(
        {
          hostname: host,
          port,
          method: req.method,
          path: g.kind === "http" ? url.href : url.pathname + url.search,
          headers,
          createConnection: () => peer,
        },
        (response) => {
          entry.state = "已连接";
          const responseHeaders = transportHeaders(response.headers);
          responseHeaders.connection = "close";
          res.writeHead(response.statusCode ?? 502, responseHeaders);
          response.on("error", error);
          response.pipe(res);
        },
      );
      outgoing.on("error", error);
      res.once("finish", stop);
      req.pipe(outgoing);
    } catch {
      error();
    }
  }
}
