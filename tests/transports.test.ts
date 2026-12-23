import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createSocket } from "node:dgram";
import { createServer } from "node:net";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SocksClient } from "socks";
import { blank, schema } from "../shared/routing";
import { Router } from "../server/proxy";
import { UdpRelay } from "../server/udp";
import { SshLauncher } from "../server/ssh";
const loop = "127.0.0.1";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function udp(t: TestContext) {
  const s = createSocket("udp4");
  s.bind(0, loop);
  await once(s, "listening");
  t.after(() => {
    s.close();
  });
  return s;
}
async function setup(t: TestContext) {
  const sink = await udp(t);
  let hits = 0;
  sink.on("message", (msg, from) => {
    hits++;
    sink.send(msg, from.port, loop);
  });
  const target = { host: loop, port: sink.address().port };
  const c = schema.parse({
    enabled: true,
    agents: {
      a: { ...blank(), udp: [target] },
      b: { ...blank(), udp: [target] },
    },
  });
  const r = new Router(c);
  t.after(() => r.dispose());
  return { r, c, target, hits: () => hits };
}
async function exchange(
  s: Awaited<ReturnType<typeof udp>>,
  port: number,
  data: string,
) {
  const response = once(s, "message", { signal: AbortSignal.timeout(3500) });
  s.send(Buffer.from(data), port, loop);
  const [result, from] = await response;
  assert.equal(String(result), data);
  assert.equal(from.port, port);
}
test(
  "UDP 入口按 Agent 分配，复用、撤权、删除与关闭",
  { timeout: 9000 },
  async (t) => {
    const { r, c, hits } = await setup(t);
    await r.open("a");
    await r.open("b");
    await r.open("a");
    const [a, b] = r.snapshot().udp;
    assert.equal(r.snapshot().udp.length, 2);
    assert.notEqual(a.local, b.local);
    const s = await udp(t),
      s2 = await udp(t);
    await Promise.all([
      exchange(s, a.local, "alpha"),
      exchange(s2, a.local, "bravo"),
    ]);
    assert.equal(r.snapshot().usage[0].bytes, 20);
    c.agents.a.denied = ["system"];
    r.update(c);
    s.send("blocked", a.local, loop);
    await exchange(s2, b.local, "ok");
    await wait(80);
    assert.equal(hits(), 3);
    assert.ok(
      r
        .snapshot()
        .events.some((x) => x.protocol === "UDP" && x.state === "已拒绝"),
    );
    c.agents.a.udp = [];
    r.update(c);
    assert.equal(r.snapshot().udp.length, 1);
    c.enabled = false;
    r.update(c);
    assert.equal(r.snapshot().udp.length, 0);
  },
);
test("同一 Agent 并发打开只分配一套入口，新增 UDP 目标也不重复", async (t) => {
  const { r, c, target } = await setup(t);
  c.agents.a.udp = [];
  const open = () => Promise.all(Array.from({ length: 5 }, () => r.open("a")));
  const first = await open();
  assert.equal(new Set(first).size, 1);
  c.agents.a.udp = [target];
  r.update(c);
  assert.deepEqual(await open(), first);
  const rows = r.snapshot().udp;
  assert.equal(rows.length, 1);
  await exchange(await udp(t), rows[0].local, "unique");
  r.close("a");
  assert.deepEqual(r.snapshot().udp, []);
});
test("UDP 等待中继时保留突发数据，达到容量后明确计数", async (t) => {
  const { c, target } = await setup(t);
  const relay = new UdpRelay("a", target, {
    config: () => c,
    event: () => {},
    reserved: () => false,
    bytes: () => {},
  });
  t.after(() => relay.close());
  await relay.listen();
  // Synchronous events keep bind pending so the OS receive buffer cannot
  // affect the count. No packets are sent to an external destination.
  for (let n = 0; n < 256; n++)
    relay.inbound.emit("message", Buffer.from([n]), {
      address: loop,
      port: 12000,
    });
  assert.equal(relay.dropped, 0);
  relay.inbound.emit("message", Buffer.from([0]), {
    address: loop,
    port: 12000,
  });
  assert.equal(relay.dropped, 1);
  relay.close();
});
test("UDP 不回退到 HTTP 或不可用的网卡，配置禁止重复", async (t) => {
  const { r, c, target, hits } = await setup(t);
  const s = await udp(t);
  c.gateways.push(
    { kind: "http", id: "web", name: "web", port: 9000 },
    {
      kind: "adapter",
      id: "unknown",
      device: "nonexistent-test",
      name: "test",
    },
  );
  c.fallback = "web";
  await r.open("a");
  const [a] = r.snapshot().udp;
  s.send("blocked", a.local, loop);
  await wait(100);
  assert.equal(r.snapshot().events[0]?.state, "已拒绝");
  c.fallback = "unknown";
  r.update(c);
  s.send("blocked", a.local, loop);
  await wait(100);
  assert.equal(r.snapshot().events[0]?.state, "连接失败");
  assert.equal(hits(), 0);
  c.agents.a.udp = [target, target];
  assert.equal(schema.safeParse(c).success, false);
});
test(
  "UDP 通过 SOCKS5 中继，域名规则优先，停用后释放连接",
  { timeout: 8000 },
  async (t) => {
    const { r, c, hits } = await setup(t);
    const remote = { host: "service.example.test", port: 12345 };
    c.agents.a.udp = [remote];
    const server = await udp(t);
    const relay = server.address().port;
    const received: number[] = [];
    server.on("message", (packet, from) => {
      const x = SocksClient.parseUDPFrame(packet);
      assert.deepEqual(x.remoteHost, remote);
      received.push(x.data[0]);
      server.send(packet, from.port, loop);
    });
    const ctrl = createServer((s) => {
      s.on("error", () => s.destroy());
      s.once("data", () => {
        s.write(Buffer.from([5, 0]));
        s.once("data", (data) => {
          assert.equal(data[1], 3);
          setTimeout(
            () =>
              s.write(
                Buffer.from([
                  5,
                  0,
                  0,
                  1,
                  127,
                  0,
                  0,
                  1,
                  relay >> 8,
                  relay & 255,
                ]),
              ),
            180,
          );
        });
      });
    });
    ctrl.listen(0, loop);
    await once(ctrl, "listening");
    t.after(() => {
      ctrl.close();
    });
    c.gateways.push({
      id: "s",
      kind: "socks5",
      port: (ctrl.address() as any).port,
      name: "test",
    });
    c.rules = [
      {
        id: "r",
        name: "UDP test",
        kind: "host",
        target: remote.host,
        via: "s",
      },
    ];
    await r.open("a");
    const s = await udp(t);
    const port = r.snapshot().udp[0].local;
    const burst = Array.from({ length: 16 }, (_, i) => i);
    for (const n of burst) s.send(Buffer.from([n]), port, loop);
    for (let i = 0; i < 150 && received.length < burst.length; i++)
      await wait(20);
    assert.deepEqual(received, burst);
    assert.equal(r.snapshot().udp[0].dropped, 0);
    await exchange(await udp(t), port, "through relay");
    assert.equal(r.snapshot().events[0].rule, "UDP test");
    assert.equal(r.snapshot().events[0].gatewayId, "s");
    assert.equal(r.snapshot().usage[0].gatewayId, "s");
    assert.equal(hits(), 0);
    r.close("a");
    assert.equal(r.snapshot().udp.length, 0);
  },
);
test(
  "系统 OpenSSH 使用专用路径，保留自定义 Git 命令，连接本机模拟服务",
  { timeout: 18000 },
  async (t) => {
    const c = schema.parse({ enabled: true, ssh: true });
    const r = new Router(c),
      launcher = new SshLauncher();
    t.after(() => {
      r.dispose();
      launcher.dispose();
    });
    const env: Record<string, string> = { PATH: process.env.PATH! };
    const port = (await r.open("agent"))!;
    launcher.configure(env, port);
    const custom: Record<string, string> = { GIT_SSH_COMMAND: "custom" };
    assert.equal(launcher.configure(custom, port), "custom");
    assert.equal(custom.GIT_SSH_COMMAND, "custom");
    const server = createServer((s) => {
      s.on("error", () => s.destroy());
      s.once("data", (buf) => {
        assert.match(String(buf), /^SSH-2.0-/);
        s.end();
      });
    });
    server.listen(0, loop);
    await once(server, "listening");
    t.after(() => {
      server.close();
    });
    const dest = (server.address() as any).port;
    const run = promisify(execFile);
    const command =
      "ssh -F none -o BatchMode=yes -o IdentityFile=none -o IdentityAgent=none -o ConnectTimeout=4 -p " +
      dest +
      " " +
      loop;
    const win = process.platform === "win32";
    const opts = {
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) => key.toUpperCase() !== "PATH",
          ),
        ),
        ...env,
      },
      timeout: 7500,
      windowsHide: true,
    };
    const shell = win ? "powershell.exe" : "/bin/sh";
    const args = win ? ["-NoProfile", "-NonInteractive", "-Command"] : ["-c"];
    const conf = await run(
      shell,
      [...args, command.replace("ssh ", "ssh -G ")],
      opts,
    );
    assert.match(conf.stdout, /proxycommand .*proxy\.cjs/i);
    const direct = await run("ssh", ["-G", "-F", "none", loop], opts);
    assert.match(direct.stdout, /proxycommand .*proxy\.cjs/i);
    if (win) {
      const directExe = await run("ssh.exe", ["-G", "-F", "none", loop], opts);
      assert.match(directExe.stdout, /proxycommand .*proxy\.cjs/i);
    }
    // Simulated endpoint closes after the SSH identification line, before authentication.
    await run(shell, [...args, command], opts).catch((err) => {
      if (!r.snapshot().events.length) throw err;
    });
    assert.equal(r.snapshot().events[0]?.protocol, "SSH");
    assert.equal(r.snapshot().usage[0].gatewayId, "system");
    assert.equal(r.snapshot().events[0].port, dest);
    assert.ok(r.snapshot().events[0].bytes > 0);
    const before = r.snapshot().events.length;
    await assert.rejects(run("ssh", command.split(" ").slice(1), opts));
    assert.equal(r.snapshot().events.length, before + 1);
    assert.equal(r.snapshot().events[0].protocol, "SSH");
    assert.equal(r.snapshot().events[0].port, dest);
    assert.ok(r.snapshot().events[0].bytes > 0);
    c.denied = ["system"];
    r.update(c);
    const gitEnv = {
      ...opts.env,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: win ? "NUL" : "/dev/null",
      GIT_SSH_COMMAND:
        env.GIT_SSH_COMMAND +
        " -F none -o BatchMode=yes -o IdentityFile=none -o IdentityAgent=none -o ConnectTimeout=4",
    };
    await assert.rejects(
      run("git", ["ls-remote", "ssh://127.0.0.1:" + dest + "/fixture"], {
        ...opts,
        env: gitEnv,
      }),
    );
    assert.equal(r.snapshot().events[0]?.state, "已拒绝");
    assert.equal(r.snapshot().events[0]?.protocol, "SSH");
  },
);
