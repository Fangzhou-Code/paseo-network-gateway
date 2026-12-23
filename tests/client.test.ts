import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import React from "react";
import {
  act,
  create,
  type ReactTestRenderer,
  type ReactTestInstance,
} from "react-test-renderer";
import { schema, type Config } from "../shared/routing";
import type { Usage, Entry } from "../shared/contracts";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const requireHere = createRequire(resolve("tests/client.test.ts"));
const bundle = buildSync({
  entryPoints: ["index.client.tsx"],
  platform: "node",
  bundle: true,
  format: "cjs",
  packages: "external",
  write: false,
  jsx: "automatic",
}).outputFiles[0].text;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
for (const compact of [false, true])
  test(
    compact ? "窄屏深色对话框与全局设置联动" : "宽屏浅色全局配置和权限交互",
    async () => {
      let values = schema.parse({});
      const data = {
        ports: {},
        usage: [] as Usage[],
        events: [] as Entry[],
        devices: ["Example"],
        udp: [] as {
          agent: string;
          host: string;
          port: number;
          local: number;
          dropped: number;
        }[],
      };
      const local = {
        at: Date.now(),
        warnings: [],
        items: [
          {
            kind: "vpn",
            name: "MotionPro",
            device: "Example",
            online: true,
            virtual: false,
          },
          {
            kind: "proxy",
            name: "Clash",
            port: 7897,
            address: "127.0.0.1",
            protocol: "http",
          },
          {
            kind: "local",
            name: "SSH 固定转发",
            port: 13000,
            address: "127.0.0.2",
          },
          {
            kind: "dynamic",
            name: "SSH 动态代理",
            port: 1080,
            address: "127.0.0.2",
            protocol: "socks5",
          },
        ],
      };
      const doc = {
        status: "ready",
        revision: "1",
        get values() {
          return values;
        },
        async save(v: Config) {
          values = schema.parse(v);
          return true;
        },
      };
      const pref = {
        status: "ready",
        revision: "1",
        values: { language: "system" },
        async save(v: { language: string }) {
          pref.values = v;
          return true;
        },
      };
      const mocks: Record<string, unknown> = {
        "react-native": {
          View: "View",
          Text: "Text",
          Pressable: "Button",
          ScrollView: "Scroll",
          Switch: "Toggle",
          TextInput: "Input",
        },
        "@getpaseo/plugin/client/ui": {
          SidebarRow: "Sidebar",
          Icon: "Icon",
          ComposerPill: "Pill",
        },
        "@getpaseo/plugin/client": {
          defineTranslations: ({ resources }: any) => ({
            resources,
            message: (key: string) => resources.zh[key],
          }),
          useTranslation: ({ resources }: any) => ({
            t: (key: string) => resources.zh[key],
          }),
          useSettings: ({ id }: { id: string }) =>
            id === "language" ? pref : doc,
          useRpc: () => async () => true,
        },
        "@tanstack/react-query": {
          useQuery: ({ queryKey }: { queryKey: string[] }) => ({
            data: queryKey[0] === "gateway.discovery" ? local : data,
            refetch: async () => data,
          }),
          useInfiniteQuery: () => {
            const [more, showMore] = React.useState(false);
            const first = { id: "w1", name: "开发", path: "C:\\Work\\Server" };
            return {
              hasNextPage: !more,
              fetchNextPage: () => showMore(true),
              data: {
                pages: [
                  {
                    items: [
                      {
                        id: "abc",
                        title: "测试服务",
                        status: "running",
                        provider: "Codex",
                        workspace: first,
                      },
                      {
                        id: "abc-2",
                        title: "另一个会话",
                        status: "idle",
                        attention: "finished",
                        attentionAt: new Date().toISOString(),
                        provider: "Claude",
                        workspace: first,
                      },
                      { id: "old", title: "旧会话", provider: "Codex" },
                      ...["A", "B"].map((key) => ({
                        id: "same-" + key + "123456",
                        title: "同名会话",
                        provider: "Codex",
                        workspace: first,
                      })),
                      { id: "extra", title: "其他会话", provider: "Codex" },
                      {
                        id: "last",
                        title: "历史会话",
                        provider: "Codex",
                        updatedAt: "2020-01-01T00:00:00Z",
                      },
                    ],
                  },
                  ...(more
                    ? [
                        {
                          items: [
                            {
                              id: "xyz",
                              title: "测试网页",
                              provider: "Claude",
                              workspace: {
                                id: "w2",
                                name: "开发",
                                path: "C:\\Work\\Web",
                              },
                            },
                            {
                              id: "def",
                              title: "补充文档",
                              provider: "Codex",
                              workspace: {
                                id: "w3",
                                name: "指南",
                                path: "/src/docs",
                              },
                            },
                          ],
                        },
                      ]
                    : []),
                ],
              },
            };
          },
        },
      };
      const mod = { exports: {} as any };
      new Function("require", "module", bundle)(
        (id: string) => mocks[id] ?? requireHere(id),
        mod,
      );
      let Screen: any, Button: any, Pop: any;
      const titles = new Map<string, string>();
      const reg =
        (cb: (v: any) => void) =>
        ({ Component, id, title }: any) => {
          assert.equal(titles.has(id), false);
          titles.set(id, title);
          cb(Component);
          return () => {
            titles.delete(id);
          };
        };
      const dispose = mod.exports.default({
        addScreen: reg((v) => (Screen = v)),
        addSidebarHeaderItem: reg(() => {}),
        addComposerPillItem: reg((v) => (Button = v)),
      });
      const props = {
        theme: {
          colors: {
            surface0: compact ? "#111" : "#fff",
            foreground: compact ? "#fff" : "#111",
          },
        },
        layout: { compact },
        host: { id: "h", label: "本机" },
        params: {},
        agentId: "abc",
        workspaceId: "w",
        openPopover: (v: any) => {
          Pop = v;
        },
        close: () => {},
        openScreen: () => {},
      };
      let app: ReactTestRenderer;
      async function mount(type: any) {
        await act(async () => {
          const el = React.createElement<Record<string, unknown>>(
            type,
            type === Screen
              ? {
                  theme: props.theme,
                  layout: props.layout,
                  host: props.host,
                  params: {},
                }
              : props,
          );
          if (app) app.update(el);
          else app = create(el);
        });
      }
      function find(type: string, label?: string) {
        const item = app.root.findAll(
          (n: ReactTestInstance) =>
            String(n.type) === type &&
            (!label || n.props.accessibilityLabel === label),
        )[0];
        assert.ok(item, "missing " + type + " " + label);
        return item;
      }
      const press = async (label: string) => {
        await act(async () => {
          await find("Button", label).props.onPress();
        });
      };
      await mount(Screen);
      const results = () =>
        app.root
          .findAll((n) => String(n.type) === "Text")
          .map((n) => n.children.join(""))
          .join(" ");
      const searchFor = async (text: string) =>
        act(async () => {
          find("Input", "查找 Agent").props.onChangeText(text);
        });
      assert.match(results(), /连接图/);
      assert.match(results(), /运行中 · 1/);
      assert.match(results(), /已完成未读 · 1/);
      assert.match(results(), /分流已关闭 · 仅显示预设线路/);
      assert.doesNotMatch(results(), /查找 Agent|全部工作区/);
      const layoutGraph = async () => {
        const area = app.root.find(
          (n) => String(n.type) === "View" && n.props.onLayout,
        );
        await act(async () => {
          area.props.onLayout({
            nativeEvent: { layout: { width: compact ? 320 : 700 } },
          });
        });
      };
      await layoutGraph();
      await press("网关 · 系统路由");
      const sameTitle = "同名会话 · 开发 · C:\\Work\\Server · #";
      find("Button", sameTitle + "A123456");
      await press(sameTitle + "B123456");
      await press("范围 · " + sameTitle + "B123456");
      await press("全局设置");
      await press("总览");
      await layoutGraph();
      await press("使用记录");
      assert.match(results(), /暂无实际转发记录/);
      await press("分流配置");
      await press("智能体 · 下一页");
      assert.match(results(), /历史会话/);
      data.usage = ["A", "B"].map((key) => ({
        agent: "last",
        gateway: "旧网关",
        gatewayId: "old-" + key + "123456",
        bytes: 21,
      }));
      await mount(Screen);
      await press("使用记录");
      assert.match(results(), /智能体 · 1–8 \/ 9/);
      assert.match(results(), /历史会话/);
      const drawing = () =>
        app.root.find((n) => String(n.type) === "Icon" && !!n.props.icon?.svg);
      assert.equal(drawing().props.icon.svg.match(/<path /g)?.length, 2);
      for (const key of ["A", "B"]) {
        const tag = "#" + key + "123456";
        assert.ok(results().includes(tag + " · 已删除"));
        await press("网关 · 旧网关 · 已删除 · " + tag);
        assert.ok(results().includes("旧网关 · 已删除 · " + tag));
      }
      data.usage = [];
      const entry = (agent: string): Entry => ({
        agent,
        gatewayId: "system",
        gateway: "系统路由",
        system: true,
        bytes: 64,
        at: 1,
        host: "example.test",
        port: 443,
        rule: "测试",
        state: "已结束",
      });
      data.events = [entry("same-A123456"), entry("same-B123456")];
      await press("记录");
      assert.ok(results().includes(sameTitle + "A123456"));
      assert.ok(results().includes(sameTitle + "B123456"));

      data.usage = [entry("abc")];
      data.events = Array.from({ length: 200 }, () => entry("old"));
      await press("查找");
      await searchFor("测试服务");
      assert.match(results(), /有累计流量，暂无近期连接明细.*64 B/);
      assert.doesNotMatch(results(), /暂无转发记录/);
      await press("连接记录");
      assert.match(results(), /有累计流量，暂无近期连接明细/);
      await press("范围 · 测试服务 · 开发 · C:\\Work\\Server · abc");
      await press("全部 Agent");

      data.usage = [entry("archived123")];
      data.events = [entry("archived123")];
      await press("总览");
      await layoutGraph();
      assert.match(results(), /archived123.*仅历史记录/);
      assert.doesNotMatch(results(), /暂无实际转发记录/);
      assert.equal(drawing().props.icon.svg.match(/<path /g)?.length, 1);
      await press("archived123 · 仅历史记录 · 系统路由");
      assert.match(results(), /系统路由 · 64 B/);
      await press("分流配置");
      assert.doesNotMatch(results(), /archived123/);
      await press("使用记录");
      await press("网关 · 系统路由");
      await press("archived123 · 仅历史记录");
      find("Button", "范围 · archived123 · 仅历史记录");
      assert.match(results(), /example\.test:443/);
      await press("分流");
      find("Button", "范围 · 全局设置");
      await press("查找");
      await searchFor("archived123");
      assert.match(results(), /仅历史记录.*64 B/);
      assert.doesNotMatch(results(), /访问权限|默认出口/);
      values = schema.parse({ history: false });
      await mount(Screen);
      assert.doesNotMatch(results(), /64 B|仅历史记录/);
      await searchFor("测试服务");
      assert.match(results(), /记录已关闭/);
      values = schema.parse({});
      data.usage = [];
      data.events = [];
      await searchFor("");
      await press("查找");
      assert.doesNotMatch(results(), /连接图/);
      await searchFor("#B123456");
      assert.match(results(), /同名会话.*#B123456/);
      assert.doesNotMatch(results(), /#A123456/);
      await searchFor("指南");
      assert.match(results(), /补充文档/);
      assert.doesNotMatch(results(), /测试服务|测试网页|旧会话/);
      await searchFor(" c:/WORK/web  ");
      assert.match(results(), /测试网页/);
      assert.doesNotMatch(results(), /测试服务/);
      await searchFor("W1");
      assert.match(results(), /另一个会话/);
      assert.match(results(), /测试服务/);
      await searchFor("");
      await press("工作区 · 全部工作区");
      await press("开发 · C:\\Work\\Server");
      assert.doesNotMatch(results(), /测试网页|旧会话/);
      await searchFor("claude");
      assert.match(results(), /另一个会话/);
      assert.doesNotMatch(results(), /测试服务/);
      await searchFor("XYZ");
      assert.match(results(), /没有匹配/);
      await press("工作区 · 开发 · C:\\Work\\Server");
      await press("全部工作区");
      assert.match(results(), /测试网页/);
      await searchFor("旧会话");
      assert.match(results(), /旧会话/);
      await searchFor("");
      await press("分流");
      await press("范围 · 全局设置");
      await searchFor("指南");
      find("Button", "补充文档 · 指南 · def");
      assert.doesNotMatch(results(), /测试网页/);
      await press("范围 · 全局设置");
      await press("总览");
      assert.deepEqual(values, schema.parse({}));
      const checkLanguageButton = (expanded: boolean) => {
        const button = find("Button", "语言 · 跟随系统");
        assert.equal(button.props.accessibilityState.expanded, expanded);
        assert.equal(
          button.findByType("Icon" as any).props.name,
          expanded ? "ChevronUp" : "ChevronDown",
        );
      };
      checkLanguageButton(false);
      await press("语言 · 跟随系统");
      checkLanguageButton(true);
      await press("English");
      await mount(Screen);
      find("Button", "Gateways");
      data.usage = [entry("archived123")];
      await press("Search");
      assert.match(
        results(),
        /History only.*Traffic recorded\. No recent connection details available\..*64 B/,
      );
      data.usage = [];
      assert.equal(titles.get("gateways"), "Network Gateway");
      assert.equal(titles.get("routes"), "Network routing");
      await mount(Button);
      assert.equal(find("Pill").props.label, "Network routing");
      await mount(Screen);
      await press("Language · English");
      await press("简体中文");
      await mount(Screen);
      assert.equal(titles.get("gateways"), "网络网关");
      assert.equal(titles.get("gateway"), "网络网关");
      assert.equal(titles.get("routes"), "网络分流");
      await press("语言 · 简体中文");
      await press("跟随系统");
      await mount(Screen);
      assert.equal(titles.get("gateways"), "网络网关");
      assert.equal(titles.get("routes"), "网络分流");
      assert.deepEqual(values, schema.parse({}));
      await press("网关");
      assert.equal(values.gateways.length, 1);
      await press("添加为网关 · Clash");
      await press("保存网关");
      const clashId = values.gateways[1].id;
      data.usage = [
        { agent: "abc", gateway: "Clash", gatewayId: "retired", bytes: 123 },
        { agent: "abc", gateway: "Clash", gatewayId: clashId, bytes: 456 },
      ];
      data.events = [
        {
          ...data.usage[1],
          gateway: "Original",
          state: "已结束",
          at: 1,
          host: "example.test",
          port: 80,
          rule: "example",
        },
      ];
      await mount(Screen);
      await press("查找");
      assert.match(results(), /Clash · 已删除 · retired 123 B/);
      assert.match(results(), /Clash 456 B/);
      assert.match(results(), /Original · 已更名为 Clash/);
      data.usage = [];
      data.events = [];
      await mount(Screen);
      await press("网关");
      assert.equal(values.gateways.length, 2);
      const displayed = () =>
        app.root
          .findAll((n) => String(n.type) === "Text")
          .map((n) => n.children.join(""))
          .join(" ");
      assert.match(displayed(), /127\.0\.0\.2:13000/);
      assert.doesNotMatch(displayed(), /添加为网关 · (SSH 固定转发|Clash)/);
      await press("＋ 添加网关");
      await act(async () => {
        find("Input", "名称").props.onChangeText("  sYsTem   RoUTe ");
        find("Input", "本机代理端口 · 127.0.0.1").props.onChangeText("9140");
      });
      await press("保存网关");
      assert.match(displayed(), /保留名称/);
      assert.equal(values.gateways.length, 2);
      await press("取消");
      await press("添加为网关 · MotionPro");
      await press("取消");
      assert.equal(values.gateways.length, 2);
      await press("添加为网关 · MotionPro");
      await press("保存网关");
      assert.equal(values.gateways[2].kind, "adapter");
      await mount(Screen);
      await press("添加为网关 · SSH 动态代理");
      await press("保存网关");
      assert.deepEqual(values.gateways[3], {
        id: values.gateways[3].id,
        name: "SSH 动态代理",
        kind: "socks5",
        address: "127.0.0.2",
        port: 1080,
      });
      assert.equal(values.enabled, false);
      assert.equal(values.fallback, "system");
      await mount(Screen);
      await press("＋ 添加网关");
      await act(async () => {
        find("Input", "名称").props.onChangeText("重复入口");
        find("Input", "本机代理端口 · 127.0.0.1").props.onChangeText("7897");
      });
      await press("SOCKS5");
      await press("保存网关");
      assert.match(displayed(), /该端口或网卡已配置为 Clash/);
      assert.equal(values.gateways.length, 4);
      await press("HTTP");
      await act(async () => {
        find("Input", "名称").props.onChangeText("服务代理");
        find("Input", "本机代理端口 · 127.0.0.1").props.onChangeText("18880");
      });
      await press("保存网关");
      assert.equal(values.gateways.length, 5);
      await mount(Screen);
      await press("分流");
      await press("＋ 添加规则");
      await act(async () => {
        find("Input", "名称").props.onChangeText("接口");
        find("Input", "目标").props.onChangeText("api.example.test");
      });
      await press("保存规则");
      assert.equal(values.rules.length, 1);
      await mount(Button);
      find("Pill").props.onPress();
      await mount(Pop);
      await press("此 Agent 分流 · 继承 · 关闭");
      await press("开启");
      assert.equal(values.agents.abc.enabled, true);
      await mount(Pop);
      await press("默认出口 · 继承 · 系统路由");
      await press("Clash");
      assert.equal(values.agents.abc.fallback, clashId);
      await mount(Pop);
      await press("分流 OpenSSH 和 Git SSH · 继承 · 关闭");
      await press("开启");
      assert.equal(values.agents.abc.ssh, true);
      await mount(Pop);
      await press("＋ 添加目标");
      await act(async () => {
        find("Input", "UDP 目标地址").props.onChangeText(
          "SERVICE.example.test",
        );
        find("Input", "目标端口").props.onChangeText("9000");
      });
      await press("保存目标");
      assert.deepEqual(values.agents.abc.udp, [
        { host: "service.example.test", port: 9000 },
      ]);
      await mount(Pop);
      assert.match(displayed(), /HTTP 代理无法转发 UDP/);
      data.udp = [
        {
          agent: "abc",
          host: "service.example.test",
          port: 9000,
          local: 30001,
          dropped: 3,
        },
      ];
      await mount(Pop);
      assert.match(displayed(), /丢弃的 UDP 包数 · 3/);
      await mount(Screen);
      await press("权限");
      await act(async () => find("Toggle", "Clash").props.onValueChange(false));
      assert.deepEqual(values.denied, [clashId]);
      await mount(Pop);
      await press("权限");
      assert.equal(find("Toggle", "Clash").props.disabled, true);
      await press("记录");
      values = schema.parse({
        gateways: [
          ...schema.parse({}).gateways,
          { id: "legacy", name: "System route", kind: "http", port: 9140 },
        ],
      });
      await mount(Screen);
      await press("语言 · 跟随系统");
      await press("English");
      await mount(Screen);
      await press("Routing");
      await press("Default gateway · System route");
      const legacy = "System route · HTTP · 127.0.0.1:9140";
      find("Button", legacy);
      values.denied = ["system"];
      await mount(Screen);
      find("Button", "Default gateway · System route (blocked)");
      await press(legacy);
      await mount(Screen);
      assert.equal(values.fallback, "legacy");
      values.denied = ["system", "legacy"];
      await mount(Screen);
      find("Button", "Default gateway · No available gateway");
      values.denied = ["legacy"];
      await mount(Pop);
      await press("Default gateway · Inherit · " + legacy + " (blocked)");
      await press("System route");
      await mount(Pop);
      assert.equal(values.agents.abc.fallback, "system");
      assert.equal(values.fallback, "legacy");
      values.denied = ["system"];
      await mount(Pop);
      await press("Default gateway · System route (blocked)");
      await press(legacy);
      assert.equal(values.agents.abc.fallback, "legacy");
      await act(async () => app.unmount());
      dispose();
      assert.equal(titles.size, 0);
    },
  );
