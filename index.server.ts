import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  settings,
  snapshot,
  agents,
  clear,
  applyAgent,
} from "./shared/contracts";
import { enabled, schema, useSsh } from "./shared/routing";
import { SshLauncher } from "./server/ssh";
import { Router } from "./server/proxy";
import { discovery } from "./shared/discovery";
import { discover, discoveryCache } from "./server/discovery";

export default function contribute(server: PluginServerContext) {
  const doc = server.registerSettings(settings);
  const router = new Router(schema.parse({}));
  const ssh = new SshLauncher();
  const localResources = discoveryCache(() =>
    discover(Object.values(router.snapshot().ports)),
  );
  server.handle(discovery, ({ refresh }) => localResources(refresh));
  type State = Awaited<ReturnType<typeof doc.read>>;
  let current: State | undefined;
  let issued = 0,
    applied = 0;
  let disposed = false;
  const starts = new Set<{ id: string; cancel: () => void }>();
  function stop(id: string) {
    for (const start of starts) if (start.id === id) start.cancel();
    router.close(id);
  }
  function observe(s: State, version: number) {
    if (disposed || version <= applied) return;
    current = s;
    applied = version;
    if (s.status === "ready") router.update(s.values);
  }
  const unsubscribe = doc.subscribe((s) => observe(s, ++issued));
  server.addHook("agent.open.before", async ({ request }) => {
    if (disposed || request.purpose === "history") return;
    const id = request.agentId;
    let cancelled = false;
    let finish!: () => void;
    const stopped = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const token = {
      id,
      cancel() {
        cancelled = true;
        finish();
      },
    };
    starts.add(token);
    try {
      // A newer subscription notification takes priority over an in-flight read.
      const version = ++issued;
      const read = await Promise.race([doc.read(), stopped]);
      if (cancelled || !read) return;
      observe(read, version);
      if (current?.status !== "ready")
        throw Error("网络网关设置无效，请先修复设置");
      if (!enabled(current.values, id)) {
        router.close(id);
        return;
      }
      const port = await Promise.race([router.open(id), stopped]);
      if (cancelled) return;
      if (current.status !== "ready") {
        router.close(id);
        throw Error("网络网关设置无效，请先修复设置");
      }
      if (!enabled(current.values, id)) {
        router.close(id);
        return;
      }
      if (!port) throw Error("网络网关启动时设置已更改，请重试");
      const env = { ...request.env };
      const mappings = router.snapshot().udp.filter((x) => x.agent === id);
      if (mappings.length)
        env.PASEO_GATEWAY_UDP = JSON.stringify(
          Object.fromEntries(
            mappings.map((x) => [
              x.host + ":" + x.port,
              "127.0.0.1:" + x.local,
            ]),
          ),
        );
      if (useSsh(current.values, id)) {
        try {
          router.setSsh(id, ssh.configure(env, port));
        } catch (error) {
          router.close(id);
          throw error;
        }
      } else router.setSsh(id, undefined);
      const url = "http://127.0.0.1:" + port;
      const bypass = [
        ...new Set([
          "localhost",
          "127.0.0.1",
          "::1",
          ...[
            request.env?.NO_PROXY ?? process.env.NO_PROXY,
            request.env?.no_proxy ?? process.env.no_proxy,
          ].flatMap((value) =>
            (value ?? "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ]),
      ].join(",");
      return {
        ...request,
        env: {
          ...env,
          HTTP_PROXY: url,
          HTTPS_PROXY: url,
          http_proxy: url,
          https_proxy: url,
          ALL_PROXY: url,
          all_proxy: url,
          NO_PROXY: bypass,
          no_proxy: bypass,
        },
      };
    } finally {
      starts.delete(token);
    }
  });
  server.addHook("agent.close.after", async ({ agent }) => stop(agent.id));
  server.addHook("agent.archive.after", async ({ agent }) => stop(agent.id));
  server.handle(snapshot, () => router.snapshot());
  server.handle(clear, () => {
    router.clear();
    return true;
  });
  server.handle(applyAgent, async ({ agentId }, { paseo }) => {
    const ref = paseo.agents.ref(agentId);
    const current = (await ref.refresh())?.agent;
    if (!current || current.status === "closed" || current.archivedAt)
      return "当前会话未打开，启动时自动应用。";
    if (
      current.status !== "idle" ||
      current.activeTurn ||
      current.backgroundWork?.count ||
      current.waitingOn
    )
      return "Agent 正忙，请在任务和后台工作结束后再试。";
    const updated = await ref.reload();
    return updated
      ? "已重新加载 Agent，请用连接记录确认实际流量。"
      : "未重新加载，请等待下次启动。";
  });
  server.handle(agents, async ({ cursor }, { paseo }) => {
    const page = await paseo.agents.list({
      filter: { includeArchived: false },
      page: { cursor, limit: 50 },
    });
    return {
      items: page.entries.map(({ agent: a, project }) => {
        const path = project?.checkout?.cwd || a.cwd || "";
        const id = a.workspaceId || (path && "path:" + path);
        const name =
          project?.workspaceName?.trim() ||
          path.split(/[\\/]/).filter(Boolean).pop() ||
          id;
        return {
          id: a.id,
          title: a.title || a.id.slice(0, 12),
          provider: a.provider,
          status: a.activeTurn ? "running" : a.status,
          updatedAt: a.updatedAt || a.lastUserMessageAt || undefined,
          attention: a.requiresAttention
            ? (a.attentionReason ?? undefined)
            : undefined,
          attentionAt: a.requiresAttention
            ? (a.attentionTimestamp ?? undefined)
            : undefined,
          workspace: id
            ? { id, name, path, project: project?.projectName }
            : undefined,
        };
      }),
      next: page.pageInfo.nextCursor,
    };
  });
  return () => {
    disposed = true;
    for (const start of starts) start.cancel();
    starts.clear();
    unsubscribe();
    router.dispose();
    ssh.dispose();
  };
}
