// Test-only host. No actual host, network, or agent connections.
import React from "react";
import { createRoot } from "react-dom/client";
import {
  PluginTranslationProvider,
  PluginTranslationRuntime,
} from "../node_modules/@getpaseo/plugin/dist/client/translations.js";
import register from "../index.client";
import { schema, blank } from "../shared/routing";
const locale = document.documentElement.lang;
const zh = locale.startsWith("zh");
const runtime = new PluginTranslationRuntime({
  getLocale: () => locale,
  subscribe: () => () => {},
});
const example = {
  id: "sample01",
  title: zh ? "检查服务接口" : "Check the API",
  provider: "Codex",
  workspace: {
    id: "ws-api",
    name: zh ? "接口服务" : "API service",
    path: "/sample/api",
  },
};
const second = {
  id: "sample02",
  title: zh ? "整理项目文档" : "Update project docs",
  provider: "Claude",
  workspace: {
    id: "ws-docs",
    name: zh ? "文档站点" : "Docs site",
    path: "/sample/docs",
  },
};
const ago = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
const examples = [
  { ...example, status: "running", updatedAt: ago(0) },
  {
    ...second,
    status: "idle",
    attention: "finished",
    attentionAt: ago(0.3),
    updatedAt: ago(0.3),
  },
  ...[
    ["同步开发环境", "Sync dev environment", "running", 0.01, "work"],
    ["核对部署结果", "Check deployment", "idle", 0.6, "work"],
    ["分析请求耗时", "Review API latency", "idle", 3, "api"],
    ["更新前端依赖", "Update dependencies", "idle", 18, "local"],
    ["整理测试用例", "Review tests", "closed", 250, "system"],
    ["归档构建日志", "Archive build logs", "closed", 420, "system"],
    ["核对版本", "Verify release", "closed", 480, "api"],
  ].map(([cn, en, status, hours, key], i) => ({
    id: "case" + i,
    title: zh ? cn : en,
    provider: i % 2 ? "Claude" : "Codex",
    status,
    updatedAt: ago(hours),
    attention: i === 1 ? "finished" : undefined,
    attentionAt: i === 1 ? ago(hours) : undefined,
    workspace: {
      id: "project-" + i,
      name: zh ? "项目 " + (i + 1) : "Project " + (i + 1),
      path: "/teams/" + i,
    },
    key,
  })),
];
const gateways = [
  ...schema.parse({}).gateways,
  { id: "api", name: zh ? "接口代理" : "API proxy", kind: "http", port: 8010 },
  {
    id: "work",
    name: zh ? "工作网络" : "Work VPN",
    kind: "adapter",
    device: "Work VPN",
  },
  { id: "local", name: "Clash", kind: "http", port: 8020 },
];
const values = schema.parse({
  enabled: true,
  gateways,
  rules: [
    {
      id: "service",
      name: zh ? "服务接口" : "API requests",
      kind: "host",
      target: "api.example.test",
      via: "api",
    },
    {
      id: "worknet",
      name: zh ? "内部服务" : "Internal services",
      kind: "suffix",
      target: "team.example.test",
      via: "work",
    },
  ],
  agents: { [example.id]: { ...blank(), fallback: "local" } },
});
export {
  defineTranslations,
  useTranslation,
} from "../node_modules/@getpaseo/plugin/dist/client/translations.js";
let language = "system";
const watchers = new Set();
export const useRpc = () => async () => {},
  useSettings = ({ id }) => {
    const current = React.useSyncExternalStore(
      (cb) => {
        watchers.add(cb);
        return () => watchers.delete(cb);
      },
      () => language,
    );
    return {
      status: "ready",
      values: id === "language" ? { language: current } : values,
      async save(v) {
        if (id !== "language") return false;
        language = v.language;
        watchers.forEach((cb) => cb());
        return true;
      },
    };
  };
export const useQuery = ({ queryKey }) => ({
  data:
    queryKey[0] === "gateway.discovery"
      ? {
          items: [
            {
              name: "Clash",
              kind: "proxy",
              protocol: "http",
              port: 8020,
              address: "127.0.0.1",
            },
            {
              name: "Clash 虚拟网卡",
              device: "Meta",
              kind: "vpn",
              online: true,
              virtual: true,
            },
            {
              name: "MotionPro",
              device: "Work VPN",
              kind: "vpn",
              online: true,
              virtual: false,
            },
            {
              name: "SSH 动态代理",
              kind: "dynamic",
              protocol: "socks5",
              port: 8030,
              address: "127.0.0.1",
            },
          ],
        }
      : {
          events: [],
          ports: { sample01: 21001, case0: 21002 },
          usage: examples.flatMap((a, i) =>
            (i === 0 ? ["api", "local"] : i === 1 ? ["api"] : [a.key]).map(
              (gatewayId) => ({
                agent: a.id,
                gatewayId,
                gateway: gateways.find((g) => g.id === gatewayId).name,
                bytes: (i + 1) * 14323,
              }),
            ),
          ),
          devices: ["Work VPN"],
        },
});
export const useInfiniteQuery = () => ({
  data: { pages: [{ items: examples }] },
});
export const ComposerPill = () => null,
  SidebarRow = () => null;
// Stand in for Paseo's host icons in offline previews.
export function Icon({ name, size, color, icon }) {
  if (icon?.svg)
    return (
      <img
        width={size}
        height={size}
        alt=""
        data-map="true"
        src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(icon.svg)}
      />
    );
  const shapes = {
    ChevronUp: "m6 15 6-6 6 6",
    ChevronDown: "m6 9 6 6 6-6",
    Check: "M4 12l5 5L20 6",
    Bot: "M12 8V4H9M6 8h12q2 0 2 2v8q0 2-2 2H6q-2 0-2-2v-8q0-2 2-2M2 13v2m20-2v2M9 13v2m6-2v2",
    Network: "M9 2h6v6H9zM2 16h6v6H2zm14 0h6v6h-6zM12 8v4M5 16v-4h14v4",
    Globe:
      "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M2 12h20M12 2q-9 10 0 20q9-10 0-20",
  };
  if (!shapes[name]) throw Error(name);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <path d={shapes[name]} />
    </svg>
  );
}
let Screen;
const noop = () => () => {};
const colors = {
  surface0: "#f6f8fb",
  surface1: "#fff",
  foreground: "#162439",
  foregroundMuted: "#516179",
  accent: "#2054bb",
  accentForeground: "#fff",
  border: "#ccd6e3",
  statusSuccess: "#046654",
  statusWarning: "#945211",
  statusDanger: "#ab3131",
};
if (matchMedia("(prefers-color-scheme: dark)").matches) {
  Object.assign(colors, {
    surface0: "#111722",
    surface1: "#1c2431",
    foreground: "#ecf2ff",
    foregroundMuted: "#afbed0",
    border: "#364156",
    accent: "#2258c4",
  });
}
// Wait until all modules (including the plugin entry) have initialized.
queueMicrotask(() => {
  register({
    addScreen: ({ Component }) => {
      Screen = Component;
      return () => {};
    },
    addSidebarHeaderItem: noop,
    addComposerPillItem: noop,
  });
  createRoot(document.getElementById("app")).render(
    <PluginTranslationProvider runtime={runtime}>
      <Screen
        params={{}}
        layout={{ compact: innerWidth < 500 }}
        theme={{ colors }}
        host={{ id: "sample", label: zh ? "示例主机" : "Sample host" }}
      />
    </PluginTranslationProvider>,
  );
});
