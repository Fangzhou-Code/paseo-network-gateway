import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentState,
  buildGraph,
  duplicateAgentTags,
  orderedAgents,
  orderedGateways,
  pageSize,
  shortIds,
} from "../client/graph";
import { blank, schema } from "../shared/routing";
import type { AgentItem, RuntimeSnapshot } from "../shared/contracts";

const now = Date.UTC(2026, 11, 23, 12);
const ago = (hours: number) => new Date(now - hours * 3600000).toISOString();
const base: AgentItem = {
  id: "a",
  title: "A",
  provider: "Codex",
  status: "idle",
  updatedAt: ago(1),
};
const c = schema.parse({
  enabled: true,
  gateways: [
    ...schema.parse({}).gateways,
    { id: "api", name: "API", kind: "http", port: 7081 },
    { id: "vpn", name: "Work", kind: "adapter", device: "Example" },
    { id: "blocked", name: "Blocked", kind: "http", port: 7003 },
  ],
  denied: ["blocked"],
  rules: [
    {
      id: "r",
      name: "Internal",
      target: "internal.test",
      via: "system",
      kind: "host",
    },
    {
      id: "denied",
      name: "Blocked",
      target: "blocked.test",
      via: "blocked",
      kind: "host",
    },
  ],
  agents: {
    a: {
      ...blank(),
      fallback: "api",
      overrides: { r: "vpn" },
      rules: [
        {
          id: "local",
          target: "example.test",
          name: "Local",
          via: "api",
          kind: "host",
        },
      ],
    },
  },
});
const runtime: RuntimeSnapshot = {
  events: [],
  usage: [],
  ports: {},
  devices: [],
};

test("同名智能体和历史网关的短 ID 遇到相同末尾时仍能区分", () => {
  const agents = ["prefix-A123456", "prefix-B123456", "123456"].map((id) => ({
    ...base,
    id,
  }));
  const tags = duplicateAgentTags([...agents, { ...base, title: "唯一" }]);
  assert.equal(tags.size, 3);
  assert.equal(new Set(tags.values()).size, 3);
  assert.deepEqual(tags, shortIds(agents.reverse().map((a) => a.id)));
  assert.equal(tags.get("123456"), "#123456");
});

test("仅第二页有记录时，使用记录先显示有连线的智能体，配置顺序保持不变", () => {
  const running = Array.from({ length: pageSize }, (_, i) => ({
    ...base,
    id: "run-" + i,
    status: "running",
    updatedAt: ago(i),
  }));
  const { rows } = buildGraph(
    [...running, base],
    c,
    {
      ...runtime,
      usage: [{ agent: base.id, gateway: "Work", gatewayId: "vpn", bytes: 1 }],
    },
    now,
  );
  const usage = orderedAgents(rows, "recorded");
  assert.deepEqual(
    usage.map((r) => r.agent),
    [base, ...running],
  );
  assert.equal(
    orderedGateways(usage.slice(0, pageSize), "recorded", ["system"])[0],
    "vpn",
  );
  assert.deepEqual(
    orderedAgents(rows, "planned").map((r) => r.agent),
    [...running, base],
  );
});

test("仅有历史流量时按 ID 补全节点，不生成分流配置或重复累计", () => {
  const row = {
    agent: "archived",
    gatewayId: "api",
    gateway: "API",
    bytes: 64,
  };
  const event = {
    ...row,
    at: now,
    host: "example.test",
    port: 443,
    rule: "R",
    state: "已结束" as const,
  };
  const data = { ...runtime, usage: [row], events: [{ ...event, bytes: 12 }] };
  const graph = buildGraph([], c, data, now);
  assert.equal(graph.hasUsage, true);
  assert.equal(graph.rows.length, 1);
  assert.equal(graph.rows[0].agent.historyOnly, true);
  assert.equal(graph.rows[0].bytes.get("api"), 64);
  assert.equal(graph.rows[0].planned.size, 0);
  assert.equal(orderedAgents(graph.rows, "planned").length, 0);
  assert.equal(
    buildGraph([], { ...c, history: false }, data, now).rows.length,
    0,
  );
  const restored = buildGraph([{ ...base, id: row.agent }], c, data, now);
  assert.equal(restored.rows.length, 1);
  assert.equal(restored.rows[0].agent.title, base.title);
  assert.equal(restored.rows[0].agent.historyOnly, undefined);
});

test("仅成功连接能从历史明细补全连线，拒绝和失败不补全", () => {
  const event = {
    agent: "gone",
    gatewayId: "vpn",
    gateway: "Work",
    at: now,
    host: "example.test",
    port: 443,
    rule: "R",
    bytes: 0,
  };
  const graph = buildGraph(
    [],
    c,
    {
      ...runtime,
      events: [
        { ...event, state: "已连接" },
        { ...event, agent: "denied", state: "已拒绝" },
        { ...event, agent: "failed", state: "连接失败" },
      ],
    },
    now,
  );
  assert.deepEqual(
    graph.rows.map((r) => r.agent.id),
    ["gone"],
  );
  assert.equal(graph.rows[0].recorded.get("vpn"), "used");
});

test("连接图按运行、刚结束未读、其他和长期未活动排序，已读与待授权不会标绿", () => {
  const list: AgentItem[] = [
    { ...base, id: "old", updatedAt: ago(168) },
    {
      ...base,
      id: "new",
      attention: "finished",
      attentionAt: ago(0.5),
      status: "closed",
    },
    { ...base, id: "active", status: "running", updatedAt: ago(192) },
    base,
  ];
  assert.deepEqual(
    buildGraph(list, c, undefined, now).rows.map((r) => r.state),
    ["graphRunning", "graphUnread", "graphIdle", "graphDormant"],
  );
  assert.equal(
    agentState({ ...base, attention: "finished", attentionAt: ago(24) }, now),
    "graphOldUnread",
  );
  assert.equal(
    agentState({ ...base, attention: "permission", status: "running" }, now),
    "graphPermission",
  );
  assert.equal(agentState({ ...base, attention: "error" }, now), "graphError");
  assert.equal(
    agentState({ ...base, updatedAt: undefined, attention: "finished" }, now),
    "graphOldUnread",
  );
});
test("配置图合并重复出口，处理 Agent 覆盖和禁止规则，未分流不产生实际连线", () => {
  const graph = buildGraph([base], { ...c, enabled: false }, runtime, now);
  assert.equal(graph.hasUsage, false);
  const [row] = graph.rows;
  assert.equal(row.enabled, false);
  assert.deepEqual(
    [...row.planned],
    [
      ["api", "default"],
      ["vpn", "rule"],
    ],
  );
  assert.deepEqual([...row.blocked], ["blocked"]);
  assert.equal(row.recorded.size, 0);
  assert.deepEqual(
    orderedGateways([row], "planned", ["system", "api", "vpn"]),
    ["api", "vpn", "system"],
  );
});
test("实际连线只认该 Agent 的转发数据，拒绝、失败及同名旧记录不冒充新网关", () => {
  const e = {
    agent: "a",
    at: now,
    host: "example.test",
    port: 443,
    bytes: 0,
    gateway: "Work",
    rule: "Example",
  };
  const data: RuntimeSnapshot = {
    ...runtime,
    usage: [
      { agent: "a", gateway: "API", gatewayId: "retired", bytes: 11 },
      { agent: "a", gateway: "API", bytes: 12 },
      { agent: "b", gateway: "API", gatewayId: "api", bytes: 23 },
    ],
    events: [
      { ...e, state: "已连接", gatewayId: "vpn" },
      { ...e, state: "已拒绝", gatewayId: "blocked" },
      { ...e, state: "连接失败", gatewayId: "api" },
      { ...e, state: "已结束", gatewayId: "system", bytes: 5 },
    ],
  };
  const model = buildGraph([base], c, data, now);
  assert.equal(model.hasUsage, true);
  assert.deepEqual(
    [...model.rows[0].recorded.keys()],
    ["retired", "vpn", "system"],
  );
  assert.equal(model.rows[0].bytes.get("retired"), 11);
  assert.equal(
    buildGraph([base], { ...c, history: false }, data, now).hasUsage,
    false,
  );
});
