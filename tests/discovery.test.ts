import assert from "node:assert/strict";
import test from "node:test";
import { collect, discoveryCache, type Inventory } from "../server/discovery";
import { canAdd, configured, resourceKey } from "../shared/discovery";
import { gateway, schema } from "../shared/routing";
const empty: Inventory = {
  adapters: [],
  listeners: [],
  proxy: [],
  partial: [],
};
test("发现可用 MotionPro，过滤重复驱动，区分虚拟网卡和断开状态", () => {
  const r = collect(
    {
      ...empty,
      adapters: [
        {
          name: "Array Networks SSL VPN",
          description: "Array Networks SSL VPN",
          up: true,
        },
        {
          name: "旧驱动",
          description: "Array Networks TAP-Windows Adapter",
          up: false,
        },
        { name: "Meta", description: "Meta Tunnel", up: true },
        { name: "以太网 2", description: "Sangfor SSL VPN", up: false },
      ],
    },
    ["Array Networks SSL VPN", "Meta", "WLAN"],
  );
  assert.deepEqual(
    r.items.map((i) => i.name),
    ["MotionPro", "Clash 虚拟网卡", "深信服 VPN"],
  );
  assert.deepEqual(r.items.map(canAdd), [true, false, false]);
  assert.equal(
    configured(r.items[0], [
      {
        id: "v",
        name: "专网",
        kind: "adapter",
        device: "Array Networks SSL VPN",
      },
    ])?.id,
    "v",
  );
});
test("MotionPro 网卡改名后仍根据驱动描述去除已断开的辅助网卡", () => {
  const old = {
    name: "旧驱动",
    description: "Array Networks TAP-Windows Adapter",
    up: false,
  };
  for (const live of [
    { name: "VPN connection", description: "Array Networks SSL VPN", up: true },
    { name: "办公网络", description: "MotionPro Virtual Adapter", up: true },
    { name: "MotionPro", description: "Virtual Adapter", up: true },
  ]) {
    const report = collect({ ...empty, adapters: [old, live] }, [live.name]);
    assert.deepEqual(report.items.map(resourceKey), ["vpn:" + live.name]);
    assert.equal(report.items[0].name, "MotionPro");
    assert.equal(canAdd(report.items[0]), true);
  }
  const fallback = collect({ ...empty, adapters: [old] }, ["MotionPro"]);
  assert.deepEqual(fallback.items.map(resourceKey), ["vpn:MotionPro"]);
});
test("保留不同的在线 MotionPro 连接、其他 VPN 以及单独的离线网卡", () => {
  const old = { name: "旧连接", description: "MotionPro TAP", up: false };
  const other = { name: "其他", description: "Sangfor VPN", up: false };
  const offline = collect({ ...empty, adapters: [old, other] }, []);
  assert.equal(offline.items.length, 2);
  assert.ok(offline.items.every((x) => !canAdd(x)));
  const online = ["办公", "研发"].map((name) => ({
    name,
    description: "Array Networks SSL VPN",
    up: true,
  }));
  const report = collect({ ...empty, adapters: [old, other, ...online] }, [
    "办公",
    "研发",
  ]);
  assert.deepEqual(
    report.items.map(resourceKey).sort(),
    ["vpn:办公", "vpn:研发", "vpn:其他"].sort(),
  );
  assert.equal(report.items.filter(canAdd).length, 2);
});
test("本机代理按地址和端口去重，忽略管理程序、非回环和插件自己的端口", () => {
  const item = {
    app: "verge-mihomo",
    address: "127.0.0.1",
    port: 7897,
    mode: "unknown" as const,
  };
  const r = collect(
    {
      ...empty,
      proxy: ["http=localhost:7897", "https=127.0.0.1:7897"],
      listeners: [
        item,
        item,
        { ...item, app: "clash-verge", port: 50814 },
        { ...item, address: "192.0.2.1" },
        { ...item, port: 54321 },
      ],
    },
    [],
    [54321],
  );
  assert.equal(r.items.length, 1);
  assert.equal(configured(r.items[0], schema.parse({}).gateways), undefined);
  assert.equal(canAdd(r.items[0]), true);
  const unknown = collect({ ...empty, listeners: [item] }, []);
  assert.equal(canAdd(unknown.items[0]), false);
});
test("只有明确识别的 SSH 动态代理允许导入，固定转发只展示", () => {
  const listeners: Inventory["listeners"] = ["local", "dynamic", "unknown"].map(
    (mode, i) => ({
      app: "ssh",
      address: "127.0.0.2",
      port: 13000 + i,
      mode: mode as "local" | "dynamic" | "unknown",
    }),
  );
  const r = collect({ ...empty, listeners }, []);
  assert.equal(r.items.length, 3);
  assert.deepEqual(r.items.filter(canAdd).map(resourceKey), [
    "dynamic:127.0.0.2:13001",
  ]);
  assert.equal(
    configured(r.items[0], [
      { id: "p", kind: "http", name: "测试", port: 13000 },
    ]),
    undefined,
  );
});
test("代理入口只允许回环地址，兼容之前的配置", () => {
  const g = { id: "a", name: "代理", port: 7897, kind: "http" };
  for (const address of [undefined, "127.0.0.1", "127.0.0.2", "::1"])
    assert.ok(gateway.safeParse({ ...g, address }).success);
  for (const address of [
    "0.0.0.0",
    "127.0.0.999",
    "localhost.invalid",
    "example.org",
    "10.0.0.1",
  ])
    assert.ok(!gateway.safeParse({ ...g, address }).success);
});
test("缓存合并并发查询、支持手动刷新，信息不足时仍返回可用网卡", async () => {
  let calls = 0;
  const check = discoveryCache(async () => {
    calls++;
    return {
      ...collect({ ...empty, partial: ["windows"] }, [
        "Array Networks SSL VPN",
      ]),
      at: Date.now() - 5000,
    };
  });
  const [r] = await Promise.all([check(), check(), check(true)]);
  assert.equal(r.items[0].name, "MotionPro");
  assert.equal(r.warnings.length, 1);
  await check();
  assert.equal(calls, 1);
  await check(true);
  assert.equal(calls, 2);
});
