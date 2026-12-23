import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as http from "node:http";
import * as net from "node:net";
import { once } from "node:events";
import {
  schema,
  blank,
  decide,
  duplicate,
  allowed,
  type Rule,
} from "../shared/routing";
import { Router, destination } from "../server/proxy";
import contribute from "../index.server";
import { agents, snapshot } from "../shared/contracts";
import { editableConfig } from "../shared/routing";
const host = "127.0.0.1";
test("网关列表返回工作区名称、路径及 ID，兼容无工作区的记录并保留分页", async (t) => {
  const rpc: Record<string, Function> = {};
  const cleanup = contribute({
    registerSettings: () => ({ subscribe: () => () => {} }),
    addHook: () => {},
    handle: ({ name }: { name: string }, f: Function) => (rpc[name] = f),
  } as any);
  t.after(() => {
    cleanup();
  });
  const list = async (args: unknown) => {
    assert.deepEqual(args, {
      filter: { includeArchived: false },
      page: { cursor: "p2", limit: 50 },
    });
    return {
      entries: [
        {
          agent: {
            id: "a",
            title: "A",
            provider: "Codex",
            workspaceId: "one",
            status: "idle",
            updatedAt: "2026-12-20T10:00:00.000Z",
            requiresAttention: true,
            attentionReason: "finished",
            attentionTimestamp: "2026-12-20T09:59:00.000Z",
            cwd: "/src/app/sub",
          },
          project: {
            projectName: "Demo",
            workspaceName: "后端",
            checkout: { cwd: "/src/app" },
          },
        },
        {
          agent: {
            id: "b",
            title: "B",
            status: "idle",
            activeTurn: { turnId: "test" },
            attentionReason: "finished",
            requiresAttention: false,
            provider: "Codex",
            cwd: "C:\\Work\\Docs\\",
          },
          project: null,
        },
        { agent: { id: "c", title: "C", provider: "Codex" }, project: null },
      ],
      pageInfo: { nextCursor: "p3" },
    };
  };
  const result = agents.output.parse(
    await rpc["gateway.agents"](
      { cursor: "p2" },
      { paseo: { agents: { list } } },
    ),
  );
  assert.equal(result.next, "p3");
  assert.equal(result.items[0].attention, "finished");
  assert.equal(result.items[0].attentionAt, "2026-12-20T09:59:00.000Z");
  assert.equal(result.items[1].status, "running");
  assert.equal(result.items[1].attention, undefined);
  assert.deepEqual(result.items[0].workspace, {
    id: "one",
    name: "后端",
    path: "/src/app",
    project: "Demo",
  });
  assert.equal(result.items[1].workspace?.name, "Docs");
  assert.equal(result.items[2].workspace, undefined);
});
test("新安装不预设代理，保留旧别名并统一权限，网卡与代理独立", () => {
  const c = schema.parse({});
  assert.deepEqual(
    c.gateways.map((g) => g.kind),
    ["system"],
  );
  c.gateways.push(
    { id: "a", kind: "http", port: 8000, name: "Clash" },
    {
      id: "b",
      kind: "socks5",
      port: 8000,
      name: "other",
      address: "127.0.0.1",
    },
    { id: "m", kind: "adapter", name: "Meta", device: "Meta" },
  );
  assert.equal(duplicate(c.gateways, c.gateways[2])?.id, "a");
  assert.equal(
    duplicate(c.gateways, {
      id: "test",
      kind: "adapter",
      device: " Meta ",
      name: "test",
    })?.id,
    "m",
  );
  assert.equal(
    duplicate(c.gateways, {
      id: "test",
      kind: "http",
      address: "::1",
      port: 8000,
      name: "v6",
    }),
    undefined,
  );
  c.denied = ["a"];
  assert.equal(allowed(schema.parse(c), "x", "b"), false);
  assert.equal(allowed(c, "x", "m"), true);
  const updated = editableConfig(c);
  assert.deepEqual(updated.denied, ["a", "b"]);
  assert.deepEqual(c.denied, ["a"]);
  updated.gateways = updated.gateways.filter((g) => g.id !== "a");
  updated.denied = updated.denied.filter((id) => id !== "a");
  assert.equal(allowed(schema.parse(updated), "x", "b"), false);
});
const gateways = [
  ...schema.parse({}).gateways,
  { id: "clash", name: "Clash", kind: "http", port: 8080 },
];
const suffix: Rule = {
  id: "one",
  kind: "suffix",
  target: "example.test",
  name: "域名",
  via: "clash",
};
const cidr: Rule = {
  id: "two",
  kind: "cidr",
  target: "10.0.0.0/8",
  name: "网段",
  via: "system",
};
function router(t: TestContext) {
  const c = schema.parse({ enabled: true }),
    r = new Router(c);
  t.after(() => r.dispose());
  return { c, r };
}
async function listen(t: TestContext, s: net.Server) {
  s.listen(0, host);
  await once(s, "listening");
  t.after(() => {
    s.close();
  });
  return (s.address() as net.AddressInfo).port;
}
function request(port: number, path: string) {
  return new Promise<{ code: number; text: string }>((resolve, reject) => {
    const q = http.get(
      {
        host,
        port,
        path,
        agent: false,
        headers: { "Proxy-Authorization": "test", Host: "wrong.invalid" },
      },
      (r) => {
        let text = "";
        r.on("data", (d) => (text += d));
        r.on("end", () => resolve({ code: r.statusCode!, text }));
        r.on("error", reject);
      },
    );
    q.setTimeout(3500, () => q.destroy(Error("timeout")));
    q.on("error", reject);
  });
}
async function tunnel(t: TestContext, port: number, target: string) {
  const s = net.connect(port, host);
  t.after(() => {
    s.destroy();
  });
  s.setTimeout(3500, () => s.destroy(Error("timeout")));
  s.write("CONNECT " + target + " HTTP/1.1\r\nHost: " + target + "\r\n\r\n");
  const [data] = await once(s, "data");
  assert.match(String(data), /^HTTP\/1.1 200/);
  return s;
}
test("默认关闭，网关全部允许，域名边界与网段精确匹配", () => {
  const c = schema.parse({ gateways, rules: [suffix, cidr] });
  assert.equal(c.enabled, false);
  assert.deepEqual(c.denied, []);
  assert.equal(decide(c, "a", "API.EXAMPLE.TEST.").via, "clash");
  assert.equal(decide(c, "a", "notexample.test").via, "system");
  assert.equal(decide(c, "a", "10.255.0.1").rule, "网段");
  assert.equal(decide(c, "a", "110.0.0.1").rule, "默认出口");
  assert.equal(
    schema.safeParse({ rules: [{ ...cidr, target: "10.0.0.1/33" }] }).success,
    false,
  );
  assert.throws(() => destination("u:p@proxy:443", true));
  assert.throws(() => destination("/", false));
});
test("单独覆盖、优先级、全局权限和每个 Agent 的权限相互独立", () => {
  const c = schema.parse({
    gateways,
    rules: [suffix],
    agents: {
      a: { ...blank(), overrides: { one: "system" }, denied: ["system"] },
    },
  });
  assert.equal(decide(c, "a", "example.test").blocked, true);
  assert.equal(decide(c, "b", "example.test").blocked, false);
  c.agents.a.rules = [{ ...suffix, id: "local" }];
  assert.equal(decide(c, "a", "example.test").via, "clash");
  c.denied = ["clash"];
  assert.equal(decide(c, "a", "example.test").blocked, true);
});
test("两个入口经不同 HTTP 网关访问同一目标，隐藏授权头和请求路径", async (t) => {
  const { c, r } = router(t);
  const service = (tag: string) =>
    http.createServer((req, res) => {
      assert.equal(req.headers["proxy-authorization"], undefined);
      assert.equal(req.headers.host, "127.0.0.1:" + direct);
      res.end(tag);
    });
  const direct = await listen(t, service("direct")),
    proxy = await listen(t, service("gateway"));
  c.gateways[1] = { id: "clash", kind: "http", name: "代理", port: proxy };
  c.agents.a = { ...blank(), fallback: "clash" };
  const a = (await r.open("a"))!,
    b = (await r.open("b"))!;
  assert.notEqual(a, b);
  assert.equal(await r.open("a"), a);
  const path = "http://127.0.0.1:" + direct + "/private?secret=redacted";
  assert.equal((await request(a, path)).text, "gateway");
  assert.equal((await request(b, path)).text, "direct");
  assert.equal(JSON.stringify(r.snapshot()).includes("secret"), false);
  assert.ok(r.snapshot().usage.some((i) => i.bytes > 0));
  c.denied = ["clash"];
  r.update(c);
  assert.equal((await request(a, path)).code, 403);
  assert.equal((await request(b, path)).code, 200);
  r.clear();
  assert.deepEqual(r.snapshot().events, []);
});
test("网关改名保留累计流量，复用旧名称或删除重建不会合并统计", async (t) => {
  const { c, r } = router(t);
  const gateway = async (id: string, name: string) => ({
    id,
    name,
    kind: "http" as const,
    port: await listen(
      t,
      http.createServer((_req, res) => res.end(id)),
    ),
  });
  const one = await gateway("g1", "Office");
  const two = await gateway("g2", "Office");
  const set = (list: (typeof one)[], fallback: string) =>
    r.update(
      schema.parse({ ...c, gateways: [...c.gateways, ...list], fallback }),
    );
  const read = () => snapshot.output.parse(r.snapshot());
  set([one], one.id);
  const port = (await r.open("a"))!;
  const send = async (expected: string) =>
    assert.equal((await request(port, "http://example.test/")).text, expected);
  await send("g1");
  const first = read().usage[0].bytes;
  assert.ok(first > 0);
  const renamed = { ...one, name: "Work" };
  set([renamed, two], one.id);
  assert.equal(read().usage[0].gateway, "Work");
  assert.equal(read().events[0].gateway, "Office");
  assert.equal(read().events[0].gatewayId, "g1");
  await send("g1");
  const total = read().usage[0].bytes;
  assert.ok(total > first);
  assert.equal(read().usage.length, 1);
  set([renamed, two], two.id);
  await send("g2");
  const rows = read().usage;
  assert.deepEqual(
    rows.map((x) => [x.gatewayId, x.gateway]),
    [
      ["g1", "Work"],
      ["g2", "Office"],
    ],
  );
  assert.equal(rows[0].bytes, total);
  assert.ok(rows[1].bytes > 0);
  const replacement = await gateway("g3", "Office");
  set([renamed, replacement], replacement.id);
  await send("g3");
  const after = read().usage;
  assert.deepEqual(after.slice(0, 2), rows);
  assert.equal(after.length, 3);
  assert.equal(after[2].gatewayId, "g3");
  assert.ok(after[2].bytes > 0);
});
test("CONNECT 隧道双向转发，撤权时关闭已建立的连接", async (t) => {
  const { c, r } = router(t);
  const echo = await listen(
    t,
    net.createServer((s) => s.pipe(s)),
  );
  const a = (await r.open("a"))!;
  const s = await tunnel(t, a, host + ":" + echo);
  s.write("hello");
  assert.equal(String((await once(s, "data"))[0]), "hello");
  const end = once(s, "close");
  r.update({ ...c, denied: ["system"] });
  await end;
  assert.equal(r.snapshot().events[0].state, "权限撤销");
  assert.equal(r.snapshot().usage[0].gatewayId, "system");
});
test("HTTP 上游 CONNECT 保留域名，断开时不回退到系统", async (t) => {
  const { c, r } = router(t);
  const upstream = http.createServer();
  upstream.on("connect", (req, s) => {
    assert.equal(req.url, "example.test:443");
    s.write("HTTP/1.1 200 OK\r\n\r\n");
    s.pipe(s);
  });
  const port = await listen(t, upstream);
  c.gateways[1] = { id: "clash", kind: "http", name: "代理", port };
  c.fallback = "clash";
  const a = (await r.open("a"))!,
    s = await tunnel(t, a, "example.test:443");
  s.write("ping");
  assert.equal(String((await once(s, "data"))[0]), "ping");
  s.destroy();
  upstream.close();
  const local = await listen(
    t,
    http.createServer((_, res) => res.end("unexpected")),
  );
  assert.equal((await request(a, "http://127.0.0.1:" + local)).code, 502);
});
test("SOCKS5 通过上游连接，离线网卡拒绝回退", async (t) => {
  const { c, r } = router(t);
  const port = await listen(
    t,
    net.createServer((s) =>
      s.once("data", () => {
        s.write(Buffer.from([5, 0]));
        s.once("data", (buf) => {
          assert.equal(buf[3], 3);
          s.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 1, 187]));
          s.pipe(s);
        });
      }),
    ),
  );
  c.gateways[1] = { id: "clash", kind: "socks5", name: "代理", port };
  c.fallback = "clash";
  const a = (await r.open("a"))!,
    s = await tunnel(t, a, "example.test:443");
  s.write("hello");
  assert.equal(String((await once(s, "data"))[0]), "hello");
  c.gateways[1] = {
    id: "clash",
    kind: "adapter",
    name: "网卡",
    device: "does-not-exist",
  };
  r.update(c);
  assert.equal((await request(a, "http://127.0.0.1:80/")).code, 502);
});
test(
  "入口尚未监听时关闭或卸载可结束所有等待，旧请求不影响立即重开",
  { timeout: 4000 },
  async (t) => {
    const { r } = router(t);
    const first = r.open("a"),
      second = r.open("a");
    r.close("a");
    const replacement = r.open("a");
    assert.deepEqual(await Promise.all([first, second]), [null, null]);
    const port = await replacement;
    assert.ok(port);
    assert.deepEqual(r.snapshot().ports, { a: port });
    const last = r.open("b");
    r.dispose();
    assert.equal(await last, null);
    assert.deepEqual(r.snapshot().ports, {});
  },
);
test(
  "监听过程中关闭全局或单独分流会释放所有待分配入口",
  { timeout: 4000 },
  async (t) => {
    const { r, c } = router(t);
    c.agents.a = {
      ...blank(),
      udp: [{ host: "service.example.test", port: 5500 }],
    };
    const first = r.open("a");
    r.update({ ...c, enabled: false });
    assert.equal(await first, null);
    r.update(c);
    const second = r.open("a");
    r.update({ ...c, agents: { a: { ...blank(), enabled: false } } });
    assert.equal(await second, null);
    assert.deepEqual(r.snapshot().ports, {});
    assert.deepEqual(r.snapshot().udp, []);
  },
);
test(
  "关闭与归档取消未完成的设置读取，旧读取结束后不会复活已关闭的入口",
  { timeout: 4000 },
  async (t) => {
    const hooks: Record<string, Function> = {},
      rpc: Record<string, Function> = {};
    let resolve!: (value: unknown) => void;
    const pending = new Promise((r) => {
      resolve = r;
    });
    const cleanup = contribute({
      registerSettings: () => ({
        read: () => pending,
        subscribe: () => () => {},
      }),
      addHook: (k: string, f: Function) => (hooks[k] = f),
      handle: ({ name }: { name: string }, f: Function) => (rpc[name] = f),
    } as any);
    t.after(() => {
      cleanup();
    });
    for (const event of ["agent.close.after", "agent.archive.after"]) {
      const opening = hooks["agent.open.before"]({
        request: { agentId: "a", purpose: "interactive", env: {} },
      });
      await hooks[event]({ agent: { id: "a" } });
      assert.equal(await opening, undefined);
    }
    resolve({ status: "ready", values: schema.parse({ enabled: true }) });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(rpc["gateway.snapshot"]().ports, {});
  },
);
test(
  "停用通知优先于过期读取，分配完成时再次检查分流开关并保留原环境",
  { timeout: 4000 },
  async (t) => {
    const hooks: Record<string, Function> = {},
      rpc: Record<string, Function> = {};
    const config = schema.parse({
      enabled: true,
      ssh: true,
      agents: {
        a: { ...blank(), udp: [{ host: "service.example.test", port: 5500 }] },
      },
    });
    let notify!: Function;
    const cleanup = contribute({
      registerSettings: () => ({
        read: async () => ({ status: "ready", values: config }),
        subscribe: (f: Function) => {
          notify = f;
          return () => {};
        },
      }),
      addHook: (k: string, f: Function) => (hooks[k] = f),
      handle: ({ name }: { name: string }, f: Function) => (rpc[name] = f),
    } as any);
    t.after(() => {
      cleanup();
    });
    const request = {
      agentId: "a",
      purpose: "interactive",
      env: { HTTP_PROXY: "existing", PATH: "original" },
    };
    const disable = () =>
      notify({ status: "ready", values: { ...config, enabled: false } });
    const open = () => hooks["agent.open.before"]({ request });
    const pending = open();
    disable();
    assert.equal(await pending, undefined);
    assert.deepEqual(rpc["gateway.snapshot"]().ports, {});
    const original = Router.prototype.open;
    let allocated = false;
    t.mock.method(
      Router.prototype,
      "open",
      async function (this: Router, id: string) {
        const port = await original.call(this, id);
        allocated = !!port && this.snapshot().udp.length === 1;
        disable();
        return port;
      },
    );
    assert.equal(await open(), undefined);
    assert.equal(allocated, true);
    assert.deepEqual(request.env, { HTTP_PROXY: "existing", PATH: "original" });
    const status = rpc["gateway.snapshot"]();
    assert.deepEqual(status.ports, {});
    assert.deepEqual(status.udp, []);
    assert.deepEqual(status.ssh, {});
    t.mock.restoreAll();
    t.mock.method(
      Router.prototype,
      "open",
      function (this: Router, id: string) {
        const opening = original.call(this, id);
        disable();
        notify({ status: "ready", values: config });
        return opening;
      },
    );
    await assert.rejects(open(), /设置已更改/);
    assert.deepEqual(rpc["gateway.snapshot"]().ports, {});
    assert.deepEqual(request.env, { HTTP_PROXY: "existing", PATH: "original" });
  },
);
test("启动钩子默认保留现有代理，启用后按 Agent 分配入口，关闭后清理", async (t) => {
  const config = schema.parse({}),
    hooks: Record<string, Function> = {},
    rpc: Record<string, Function> = {};
  const cleanup = contribute({
    registerSettings: () => ({
      read: async () => ({ status: "ready", values: config }),
      subscribe: () => () => {},
    }),
    addHook: (name: string, cb: Function) => (hooks[name] = cb),
    handle: ({ name }: { name: string }, cb: Function) => (rpc[name] = cb),
  } as any);
  t.after(() => {
    cleanup();
  });
  const request = {
    purpose: "interactive",
    agentId: "abc",
    env: {
      HTTP_PROXY: "existing",
      OTHER: "yes",
      NO_PROXY: "local.test,localhost",
      no_proxy: "internal.test",
    },
  };
  const open = () => hooks["agent.open.before"]({ request });
  assert.equal(await open(), undefined);
  config.agents.abc = { ...blank(), enabled: true };
  const a = await open();
  assert.match(a.env.HTTPS_PROXY, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(a.env.OTHER, "yes");
  assert.equal(
    a.env.NO_PROXY,
    "localhost,127.0.0.1,::1,local.test,internal.test",
  );
  assert.equal(a.env.no_proxy, a.env.NO_PROXY);
  assert.equal(request.env.HTTP_PROXY, "existing");
  assert.equal(a.env.PASEO_GATEWAY_SSH_PORT, undefined);
  assert.equal(a.env.PASEO_GATEWAY_UDP, undefined);
  config.agents.abc.ssh = true;
  config.agents.abc.udp = [{ host: "service.example.test", port: 5000 }];
  const advanced = await open();
  const status = rpc["gateway.snapshot"]();
  assert.equal(advanced.env.PASEO_GATEWAY_SSH_PORT, String(status.ports.abc));
  assert.equal(status.ssh.abc, "active");
  assert.equal(
    JSON.parse(advanced.env.PASEO_GATEWAY_UDP)["service.example.test:5000"],
    "127.0.0.1:" + status.udp[0].local,
  );
  let reloads = 0;
  const apply = (status: string, count: number) =>
    rpc["gateway.apply"](
      { agentId: "abc" },
      {
        paseo: {
          agents: {
            ref: () => ({
              refresh: async () => ({
                agent: { status, backgroundWork: { count } },
              }),
              reload: async () => ++reloads,
            }),
          },
        },
      },
    );
  await apply("running", 0);
  await apply("idle", 1);
  assert.equal(reloads, 0);
  await apply("idle", 0);
  assert.equal(reloads, 1);
  await hooks["agent.close.after"]({ agent: { id: "abc" } });
  assert.deepEqual(rpc["gateway.snapshot"]().ports, {});
  assert.deepEqual(rpc["gateway.snapshot"]().udp, []);
  assert.deepEqual(rpc["gateway.snapshot"]().ssh, {});
});
test("记录重新开启后只统计此后的长连接流量", async (t) => {
  const { c, r } = router(t);
  const echo = await listen(
    t,
    net.createServer((s) => s.pipe(s)),
  );
  const s = await tunnel(t, (await r.open("a"))!, host + ":" + echo);
  const send = async (data: string) => {
    s.write(data);
    assert.equal(String((await once(s, "data"))[0]), data);
  };
  await send("before");
  assert.ok(r.snapshot().usage.length);
  c.history = false;
  r.update(c);
  await send("12345");
  // No snapshot while logging is off: polling must not affect the result.
  c.history = true;
  r.update(c);
  assert.deepEqual(r.snapshot().usage, []);
  assert.deepEqual(r.snapshot().events, []);
  await send("ok");
  assert.equal(r.snapshot().usage[0].bytes, 4);
});
test("关闭记录时清空统计，拒绝配置本机代理循环", async (t) => {
  const { c, r } = router(t);
  const port = (await r.open("a"))!;
  assert.equal((await request(port, "http://127.0.0.1:" + port)).code, 403);
  c.gateways[1] = { id: "clash", kind: "http", name: "代理", port };
  c.fallback = "clash";
  c.history = false;
  r.update(c);
  assert.equal((await request(port, "http://example.test")).code, 403);
  assert.equal(r.snapshot().events.length, 0);
  assert.equal(r.snapshot().usage.length, 0);
});
