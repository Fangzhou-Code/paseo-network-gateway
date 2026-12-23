import { z } from "zod";
import { defineRpc } from "@getpaseo/plugin";
import { isLoopback, type Gateway, endpoint } from "./routing";

const resource = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("vpn"),
    name: z.string(),
    device: z.string(),
    online: z.boolean(),
    virtual: z.boolean(),
  }),
  z.object({
    kind: z.enum(["proxy", "dynamic", "local", "unknown"]),
    name: z.string(),
    address: z.string().refine(isLoopback),
    port: z.number().int().min(1).max(65535),
    protocol: z.enum(["http", "socks5"]).optional(),
  }),
]);
export const report = z.object({
  at: z.number(),
  items: z.array(resource),
  warnings: z.array(z.string()),
});
export type Resource = z.infer<typeof resource>;
export type Report = z.infer<typeof report>;
export const discovery = defineRpc({
  name: "gateway.discovery",
  input: z.object({ refresh: z.boolean().optional() }),
  output: report,
});
export function configured(item: Resource, gateways: Gateway[]) {
  return gateways.find((g) =>
    item.kind === "vpn"
      ? g.kind === "adapter" &&
        g.device.trim().toLowerCase() === item.device.trim().toLowerCase()
      : "port" in g &&
        endpoint(g.address, g.port) === endpoint(item.address, item.port),
  );
}
export function canAdd(item: Resource) {
  return item.kind === "vpn"
    ? item.online && !item.virtual
    : item.kind === "dynamic" || (item.kind === "proxy" && !!item.protocol);
}
export function resourceKey(item: Resource) {
  return item.kind === "vpn"
    ? "vpn:" + item.device
    : item.kind + ":" + endpoint(item.address, item.port);
}
