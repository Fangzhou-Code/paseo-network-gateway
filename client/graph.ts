import type { AgentItem, RuntimeSnapshot } from "../shared/contracts";
import { allowed, enabled, profile, type Config } from "../shared/routing";

const day = 86400000;
function timestamp(s?: string) {
  const value = s && Date.parse(s);
  return value && Number.isFinite(value) ? value : 0;
}
export function agentState(a: AgentItem, now: number) {
  const updated = timestamp(a.updatedAt);
  const finished = timestamp(a.attentionAt) || updated;
  if (a.attention === "permission") return "graphPermission";
  if (a.status === "running") return "graphRunning";
  if (a.status === "initializing") return "graphReady";
  if (
    a.attention === "finished" &&
    finished &&
    finished <= now &&
    now - finished < day
  )
    return "graphUnread";
  if (updated && now - Math.max(updated, finished) >= 7 * day)
    return "graphDormant";
  if (a.attention === "error" || a.status === "error") return "graphError";
  if (a.attention === "finished") return "graphOldUnread";
  if (a.status === "closed") return "closed";
  return a.status === "idle" ? "graphIdle" : "graphUnknown";
}
export type AgentState = ReturnType<typeof agentState>;
export type LinkKind = "used" | "default" | "rule";
export type Mode = "recorded" | "planned";
export const pageSize = 8;

// Use the same suffix on every page. Extend only colliding IDs.
export function shortIds(ids: Iterable<string>) {
  const labels = new Map<string, string>();
  let pending = [...new Set(ids)];
  for (let length = 6; pending.length; length++) {
    const counts = new Map<string, number>();
    for (const id of pending) {
      const suffix = id.slice(-length);
      counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
    }
    pending = pending.filter((id) => {
      const suffix = id.slice(-length);
      if (id.length > length && counts.get(suffix)! > 1) return true;
      labels.set(id, "#" + suffix);
      return false;
    });
  }
  return labels;
}

export function duplicateAgentTags(agents: AgentItem[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { title } of agents) {
    if (seen.has(title)) repeated.add(title);
    seen.add(title);
  }
  return shortIds(agents.filter((a) => repeated.has(a.title)).map((a) => a.id));
}

export function agentLabel(
  a: AgentItem,
  workspace: string | undefined,
  tag?: string,
) {
  return tag ? [a.title, workspace, tag].filter(Boolean).join(" · ") : a.title;
}

// An absent ID can be archived or simply outside the loaded pages. Keep its
// history readable without treating it as a configurable, live agent.
export function withHistory(agents: AgentItem[], ids: Iterable<string>) {
  type ListedAgent = AgentItem & { historyOnly?: boolean };
  const list = new Map<string, ListedAgent>(agents.map((a) => [a.id, a]));
  for (const id of ids) {
    if (id && !list.has(id))
      list.set(id, { id, title: id, provider: "", historyOnly: true });
  }
  return [...list.values()];
}

export function buildGraph(
  agents: AgentItem[],
  c: Config,
  data: RuntimeSnapshot | undefined,
  now: number,
) {
  const usage = new Map<string, Map<string, number>>();
  const previousNames = new Map<string, string>();
  function record(
    agent: string,
    id: string | undefined,
    label: string,
    bytes: number,
  ) {
    // Never infer a gateway ID from a reused display name.
    if (!id) return;
    const links = usage.get(agent) ?? new Map<string, number>();
    if (!links.has(id)) links.set(id, bytes);
    usage.set(agent, links);
    if (!previousNames.has(id)) previousNames.set(id, label);
  }
  if (c.history) {
    for (const row of data?.usage ?? [])
      if (row.bytes > 0)
        record(row.agent, row.gatewayId, row.gateway, row.bytes);
    for (const e of data?.events ?? [])
      if (e.state === "已连接" || (e.state === "已结束" && e.bytes > 0))
        record(e.agent, e.gatewayId, e.gateway, e.bytes);
  }
  const rows = withHistory(agents, usage.keys())
    .map((agent) => {
      const id = agent.id,
        p = profile(c, id);
      const fallback = p.fallback ?? c.fallback;
      const planned = new Map<string, LinkKind>();
      const blocked = new Set<string>();
      const add = (key: string, kind: LinkKind) => {
        if (planned.has(key) || blocked.has(key)) return;
        if (allowed(c, id, key)) planned.set(key, kind);
        else blocked.add(key);
      };
      if (!agent.historyOnly) {
        add(fallback, "default");
        for (const r of p.rules) add(r.via, "rule");
        for (const r of c.rules) add(p.overrides[r.id] ?? r.via, "rule");
      }
      const bytes = usage.get(id) ?? new Map<string, number>();
      const recorded = new Map<string, LinkKind>();
      for (const key of bytes.keys()) recorded.set(key, "used");
      const state: AgentState = agentState(agent, now);
      const time =
        state === "graphUnread"
          ? timestamp(agent.attentionAt) || timestamp(agent.updatedAt)
          : timestamp(agent.updatedAt);
      const priority =
        state === "graphRunning"
          ? 0
          : state === "graphUnread"
            ? 1
            : state === "graphDormant"
              ? 4
              : state === "graphUnknown"
                ? 3
                : 2;
      return {
        agent,
        planned,
        recorded,
        bytes,
        blocked,
        enabled: !agent.historyOnly && enabled(c, id),
        state,
        priority,
        time,
        days: Math.max(0, Math.floor((now - time) / day)),
      } as const;
    })
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        b.time - a.time ||
        a.agent.id.localeCompare(b.agent.id),
    );
  return {
    rows,
    previousNames,
    hasUsage: rows.some((r) => r.recorded.size > 0),
  };
}
export type GraphRow = ReturnType<typeof buildGraph>["rows"][number];

// Partition before paging, keeping activity order within both groups.
export function orderedAgents(rows: GraphRow[], mode: Mode) {
  if (mode === "planned") return rows.filter((r) => !r.agent.historyOnly);
  return [
    ...rows.filter((r) => r.recorded.size > 0),
    ...rows.filter((r) => !r.recorded.size),
  ];
}

// Place each destination near the agents that use it, reducing crossings.
export function orderedGateways(rows: GraphRow[], mode: Mode, ids: string[]) {
  const positions = new Map<string, { sum: number; count: number }>();
  rows.forEach((row, i) => {
    for (const key of row[mode].keys()) {
      const v = positions.get(key) ?? { sum: 0, count: 0 };
      v.sum += i;
      v.count++;
      positions.set(key, v);
    }
  });
  const position = (id: string) => {
    const v = positions.get(id);
    return v ? v.sum / v.count : Infinity;
  };
  return [...new Set([...ids, ...positions.keys()])].sort(
    (a, b) => position(a) - position(b),
  );
}
