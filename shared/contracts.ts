import { defineSettings, defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { schema } from "./routing";
export const settings = defineSettings({
  id: "routing",
  scope: "host",
  version: 1,
  schema,
});
const usage = z.object({
  agent: z.string(),
  gatewayId: z.string(),
  gateway: z.string(),
  system: z.boolean().optional(),
  bytes: z.number(),
});
export type Usage = z.infer<typeof usage>;
const event = usage.extend({
  protocol: z.enum(["HTTP", "CONNECT", "SSH", "UDP"]).optional(),
  at: z.number(),
  host: z.string(),
  port: z.number(),
  rule: z.string(),
  fallback: z.boolean().optional(),
  state: z.enum([
    "连接中",
    "已连接",
    "已结束",
    "已拒绝",
    "连接失败",
    "权限撤销",
  ]),
});
export type Entry = z.infer<typeof event>;
export const snapshot = defineRpc({
  name: "gateway.snapshot",
  input: z.object({}),
  output: z.object({
    ports: z.record(z.string(), z.number()),
    udp: z
      .array(
        z.object({
          agent: z.string(),
          host: z.string(),
          port: z.number(),
          local: z.number(),
          dropped: z.number().optional(),
        }),
      )
      .optional(),
    ssh: z.record(z.string(), z.enum(["active", "custom"])).optional(),
    // A client may still have a snapshot from a host preceding gateway IDs.
    events: z.array(event.partial({ gatewayId: true })),
    devices: z.array(z.string()),
    usage: z.array(usage.partial({ gatewayId: true })),
  }),
});
export type RuntimeSnapshot = z.infer<typeof snapshot.output>;
const agentItem = z.object({
  id: z.string(),
  title: z.string(),
  provider: z.string(),
  status: z.string().optional(),
  updatedAt: z.string().optional(),
  attention: z.enum(["finished", "permission", "error"]).optional(),
  attentionAt: z.string().optional(),
  workspace: z
    .object({
      id: z.string(),
      name: z.string(),
      path: z.string(),
      project: z.string().optional(),
    })
    .optional(),
});
export type AgentItem = z.infer<typeof agentItem>;
export const agents = defineRpc({
  name: "gateway.agents",
  input: z.object({ cursor: z.string().optional() }),
  output: z.object({
    items: z.array(agentItem),
    next: z.string().nullable(),
  }),
});
export const clear = defineRpc({
  name: "gateway.clear",
  input: z.object({}),
  output: z.boolean(),
});
export const applyAgent = defineRpc({
  name: "gateway.apply",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.string(),
});
