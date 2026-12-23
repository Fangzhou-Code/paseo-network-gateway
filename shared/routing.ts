import { z } from "zod";
const id = z
  .string()
  .min(1)
  .max(160)
  .refine((s) => !(s in Object.prototype));
const name = z.string().trim().min(1).max(64);
export function isLoopback(value: string) {
  return value === "::1" || (value.startsWith("127.") && ipv4(value));
}
export function endpoint(address: string | undefined, port: number) {
  return (address === "::1" ? "[::1]" : (address ?? "127.0.0.1")) + ":" + port;
}
export const gateway = z.discriminatedUnion("kind", [
  z.object({ id, name, kind: z.literal("system") }),
  z.object({ id, name, kind: z.literal("adapter"), device: name }),
  z.object({
    id,
    name,
    kind: z.enum(["http", "socks5"]),
    address: z.string().refine(isLoopback).optional(),
    port: z.number().int().min(1).max(65535),
  }),
]);
export type Gateway = z.infer<typeof gateway>;
// Protocol and display name don't change the local socket being used.
export function gatewayKey(g: Gateway) {
  if (g.kind === "system") return "system";
  if (g.kind === "adapter") return "adapter:" + g.device.trim().toLowerCase();
  return "socket:" + endpoint(g.address, g.port);
}
export function duplicate(gateways: Gateway[], candidate: Gateway) {
  return gateways.find(
    (g) => g.id !== candidate.id && gatewayKey(g) === gatewayKey(candidate),
  );
}
export function ipv4(s: string) {
  return (
    s.split(".").length === 4 &&
    s.split(".").every((n) => /^(0|[1-9]\d{0,2})$/.test(n) && +n < 256)
  );
}
export function norm(s: string) {
  return s.trim().toLowerCase().replace(/\.$/, "");
}
export function validTarget(k: string, s: string) {
  if (k === "cidr") {
    const [ip, b] = s.split("/");
    return ipv4(ip) && /^[0-9.]+\/(0|[1-9]\d?)$/.test(s) && +b <= 32;
  }
  if (k === "ip") return ipv4(s);
  return (
    !/^[\d.]+$/.test(s) &&
    s.split(".").every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l))
  );
}
export const rule = z
  .object({
    id,
    name,
    kind: z.enum(["host", "suffix", "ip", "cidr"]),
    target: z.string().min(1).max(253),
    via: id,
  })
  .refine((r) => validTarget(r.kind, r.target));
export type Rule = z.infer<typeof rule>;
const rules = z.array(rule).max(256);
const udpTarget = z.object({
  host: z
    .string()
    .min(1)
    .max(253)
    .transform(norm)
    .refine((s) => ipv4(s) || validTarget("host", s)),
  port: z.number().int().min(1).max(65535),
});
export type UdpTarget = z.infer<typeof udpTarget>;
const agent = z.object({
  ssh: z.boolean().optional(),
  udp: z
    .array(udpTarget)
    .max(16)
    .refine(
      (list) =>
        new Set(list.map((x) => endpoint(x.host, x.port))).size === list.length,
    )
    .optional(),
  enabled: z.boolean().optional(),
  fallback: id.optional(),
  rules,
  overrides: z.record(id, id),
  denied: z.array(id),
});
export type Profile = z.infer<typeof agent>;
export function blank(): Profile {
  return { rules: [], overrides: {}, denied: [] };
}
export const schema = z
  .object({
    enabled: z.boolean().default(false),
    ssh: z.boolean().optional(),
    fallback: id.default("system"),
    gateways: z
      .array(gateway)
      .max(64)
      .default([{ id: "system", name: "系统路由", kind: "system" }]),
    denied: z.array(id).default([]),
    rules: rules.default([]),
    agents: z.record(id, agent).default({}),
    history: z.boolean().default(true),
  })
  .refine((c) => {
    const ids = new Set(c.gateways.map((g) => g.id));
    const globalRules = new Set(c.rules.map((r) => r.id));
    const unique = (a: string[]) => new Set(a).size === a.length;
    return (
      ids.size === c.gateways.length &&
      ids.has("system") &&
      c.gateways.every((g) => (g.kind === "system") === (g.id === "system")) &&
      unique(c.gateways.map((g) => g.name)) &&
      ids.has(c.fallback) &&
      c.denied.every((g) => ids.has(g)) &&
      globalRules.size === c.rules.length &&
      c.rules.every((r) => ids.has(r.via)) &&
      Object.values(c.agents).every(
        (a) =>
          (!a.fallback || ids.has(a.fallback)) &&
          a.denied.every((g) => ids.has(g)) &&
          unique(a.rules.map((r) => r.id)) &&
          a.rules.every((r) => ids.has(r.via) && !globalRules.has(r.id)) &&
          Object.entries(a.overrides).every(
            ([r, g]) => globalRules.has(r) && ids.has(g),
          ),
      )
    );
  });
export type Config = z.infer<typeof schema>;
// Materialize existing alias restrictions before editing or deleting a gateway.
// Otherwise removing the originally denied alias could reopen an endpoint.
export function editableConfig(config: Config) {
  const draft = schema.parse(config);
  for (const scope of [draft, ...Object.values(draft.agents)]) {
    if (!scope.denied.length) continue;
    const keys = new Set(
      draft.gateways.filter((g) => scope.denied.includes(g.id)).map(gatewayKey),
    );
    scope.denied = draft.gateways
      .filter((g) => keys.has(gatewayKey(g)))
      .map((g) => g.id);
  }
  return draft;
}
export function profile(c: Config, a: string) {
  return Object.hasOwn(c.agents, a) ? c.agents[a] : blank();
}
export function enabled(c: Config, a: string) {
  return profile(c, a).enabled ?? c.enabled;
}
export function useSsh(c: Config, a: string) {
  return profile(c, a).ssh ?? c.ssh ?? false;
}
export function allowed(c: Config, a: string, g: string) {
  // Keep old settings readable. A deny also covers any legacy alias.
  const target = c.gateways.find((x) => x.id === g);
  if (!target) return false;
  const denied = new Set([...c.denied, ...profile(c, a).denied]);
  return !c.gateways.some(
    (x) => denied.has(x.id) && gatewayKey(x) === gatewayKey(target),
  );
}
function ipnum(s: string) {
  return s.split(".").reduce((n, p) => (n << 8) | +p, 0);
}
function matches(host: string, r: Rule) {
  if (r.kind === "suffix")
    return host === r.target || host.endsWith("." + r.target);
  if (r.kind !== "cidr") return host === r.target;
  const [ip, bits] = r.target.split("/");
  return (
    ipv4(host) &&
    (+bits === 0 || ipnum(ip) >>> (32 - +bits) === ipnum(host) >>> (32 - +bits))
  );
}
export function decide(c: Config, a: string, target: string) {
  const p = profile(c, a),
    host = norm(target);
  const local = p.rules.find((r) => matches(host, r)),
    r = local ?? c.rules.find((r) => matches(host, r));
  const via = r
    ? (!local && p.overrides[r.id]) || r.via
    : (p.fallback ?? c.fallback);
  const g = c.gateways.find((x) => x.id === via);
  return {
    via,
    g,
    fallback: !r,
    rule: r?.name ?? "默认出口",
    blocked: !g || !allowed(c, a, via),
  };
}
