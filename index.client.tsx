import {
  useText,
  hostText,
  registeredTitle,
  type Language,
  languageSettings,
  type Translate,
} from "./client/messages";
import type {
  PluginClientContext,
  PluginSidebarItemProps,
  PluginScreenProps,
  PluginComposerPillItemProps,
  PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import { useSettings, useRpc } from "@getpaseo/plugin/client";
import { ComposerPill, SidebarRow } from "@getpaseo/plugin/client/ui";
import { useQuery, useInfiniteQuery } from "@tanstack/react-query";
import { ScrollView, View } from "react-native";
import { useRef, useState, useLayoutEffect, useEffect } from "react";
import { discovery } from "./shared/discovery";
import {
  settings,
  snapshot,
  agents,
  clear,
  type AgentItem,
} from "./shared/contracts";
import {
  allowed,
  profile,
  enabled,
  schema,
  editableConfig,
} from "./shared/routing";
import {
  Stack,
  Row,
  Label,
  Box,
  Grow,
  Action,
  Toggle,
  Pick,
  normalizeSearch,
  Theme,
  activityName,
  name,
  size,
  Field,
  type Update,
} from "./client/ui";
import { Overview } from "./client/overview";
import { agentLabel, duplicateAgentTags, withHistory } from "./client/graph";
import { Routes } from "./client/rules";
import { Gateways, Permissions } from "./client/gateways";

const getTabs = (t: Translate) => [
  t("overview"),
  t("gateways"),
  t("routes"),
  t("permissions"),
  t("activity"),
  t("lookup"),
];
const screenId = "gateways";
function DashboardHeader({
  host,
  count,
  refresh,
}: {
  host: string;
  count: number;
  refresh: () => void;
}) {
  const t = useText();
  const [open, setOpen] = useState(false);
  const pref = useSettings(languageSettings);
  const choices = { system: t("follow"), "zh-CN": "简体中文", en: "English" };
  const value =
    pref.status === "ready" ? (pref.values.language ?? "system") : "system";
  return (
    <Stack gap={6}>
      <Row>
        <Grow>
          <Label kind="title">{t("title")}</Label>
          <Label kind="hint">
            {host} · {count}
            {t(count === 1 ? "oneGateway" : "countGateways")}
          </Label>
        </Grow>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            flexWrap: "wrap",
            maxWidth: "100%",
            marginLeft: "auto",
            gap: 7,
          }}
        >
          <Action
            text={t("language") + " · " + choices[value]}
            expanded={open}
            on={() => setOpen(!open)}
          />
          <Action text={t("refresh")} on={refresh} />
        </View>
      </Row>
      {open && (
        <View
          style={{
            flexDirection: "row",
            justifyContent: "flex-end",
            flexWrap: "wrap",
            gap: 7,
          }}
        >
          {(["system", "zh-CN", "en"] as const).map((language) => (
            <Action
              key={language}
              active={language === value}
              disabled={pref.saving || pref.status !== "ready"}
              text={choices[language]}
              on={async () => {
                if (
                  pref.status === "ready" &&
                  (value === language ||
                    (await pref.save({ language }, pref.revision)))
                )
                  setOpen(false);
              }}
            />
          ))}
        </View>
      )}
      {(pref.saveError ||
        pref.status === "invalid" ||
        pref.status === "error") && (
        <Row>
          <Label kind="error">{t("langError")}</Label>
          <Action text={t("retry")} on={() => void pref.reload()} />
        </Row>
      )}
    </Stack>
  );
}
function searchableText(a: AgentItem, tag?: string) {
  const w = a.workspace;
  return [a.title, a.provider, a.id, tag, w?.name, w?.project, w?.path, w?.id]
    .filter(Boolean)
    .join(" ");
}
function workspaceLabels(items: AgentItem[]) {
  const unique = new Map<string, NonNullable<AgentItem["workspace"]>>();
  for (const { workspace } of items)
    if (workspace) unique.set(workspace.id, workspace);
  const workspaces = [...unique.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const counts = new Map<string, number>();
  const paths = new Set<string>(),
    repeatedPaths = new Set<string>();
  for (const w of workspaces) {
    counts.set(w.name, (counts.get(w.name) ?? 0) + 1);
    if (paths.has(w.path)) repeatedPaths.add(w.path);
    paths.add(w.path);
  }
  const labels = new Map<string, string>();
  for (const w of workspaces) {
    const detail = w.path && !repeatedPaths.has(w.path) ? w.path : w.id;
    labels.set(
      w.id,
      counts.get(w.name) === 1 ? w.name : w.name + " · " + detail,
    );
  }
  return labels;
}
function Dashboard({
  surface,
  popup,
}: {
  surface: PluginScreenProps | PluginComposerPillPopoverProps;
  popup: boolean;
}) {
  const t = useText();
  const params = "params" in surface ? surface.params : {};
  const initial = "agentId" in surface ? surface.agentId : (params.agent ?? "");
  const [id, select] = useState(initial);
  const [tab, setTab] = useState(
    popup ? 2 : params.view === "permissions" ? 3 : 0,
  );
  const tabs = getTabs(t);
  const [search, find] = useState(""),
    [workspace, selectWorkspace] = useState(""),
    [browseAll, setBrowseAll] = useState(false),
    [message, say] = useState(""),
    [clearing, confirm] = useState(false);
  const doc = useSettings(settings),
    read = useRpc(snapshot),
    list = useRpc(agents),
    erase = useRpc(clear);
  const info = useQuery({
    queryKey: ["gateway.runtime", surface.host.id],
    queryFn: () => read({}),
    refetchInterval: 4000,
    retry: 1,
  });
  const pages = useInfiniteQuery({
    queryKey: ["gateway.agents", surface.host.id],
    initialPageParam: "",
    queryFn: ({ pageParam }) => list(pageParam ? { cursor: pageParam } : {}),
    getNextPageParam: (p, _pages, _last, cursors) =>
      p.next && !cursors.includes(p.next) ? p.next : undefined,
    enabled: !popup,
    staleTime: 15000,
    refetchInterval: !popup && tab === 0 ? 10000 : false,
    retry: 1,
  });
  const query = normalizeSearch(search);
  const fetchingMatches =
    !popup &&
    (tab === 0 || browseAll || !!query || !!workspace) &&
    !!pages.hasNextPage &&
    !pages.isError;
  useEffect(() => {
    if (fetchingMatches && !pages.isFetching) void pages.fetchNextPage();
  }, [fetchingMatches, pages.isFetching, pages.fetchNextPage, pages.data]);
  const data = info.data;
  const getResources = useRpc(discovery);
  const force = useRef(false);
  const resources = useQuery({
    queryKey: ["gateway.discovery", surface.host.id],
    queryFn: () => {
      const refresh = force.current;
      force.current = false;
      return getResources({ refresh });
    },
    enabled: !popup && tab === 1,
    staleTime: 20000,
    refetchInterval: 30000,
    retry: false,
  });
  function refreshResources() {
    if (!resources.isFetching) {
      force.current = true;
      void resources.refetch();
    }
  }
  if (doc.status !== "ready")
    return (
      <Box>
        <Label>{doc.status === "loading" ? t("loading") : doc.error}</Label>
        {doc.status !== "loading" && (
          <Action text={t("retry")} on={() => void doc.reload()} />
        )}
      </Box>
    );
  const c = doc.values;
  const update: Update = async (fn) => {
    if (doc.saving) return false;
    const draft = editableConfig(c);
    fn(draft);
    const next = schema.safeParse(draft);
    if (!next.success) {
      say(t("invalid"));
      return false;
    }
    const ok = await doc.save(next.data, doc.revision);
    say(ok ? "" : t("saveFailed"));
    if (ok) void info.refetch();
    return ok;
  };
  function go(index: number, agent = id) {
    // A history filter must never become the target of a configuration edit.
    select(index !== 4 && tab === 4 && !seen.has(agent) ? "" : agent);
    setTab(index);
    confirm(false);
    say("");
  }
  const seen = new Map(
    (pages.data?.pages.flatMap((p) => p.items) ?? []).map((a) => [a.id, a]),
  );
  for (const key of [
    ...Object.keys(data?.ports ?? {}),
    ...Object.keys(c.agents),
    tab === 4 ? initial : id,
  ]) {
    if (key && !seen.has(key))
      seen.set(key, {
        id: key,
        title: key.slice(0, 12),
        provider: t("configured"),
      });
  }
  const all = [...seen.values()];
  const usage = c.history ? (data?.usage ?? []) : [];
  const activity = c.history ? (data?.events ?? []) : [];
  const listed = withHistory(
    all,
    tab === 4 || tab === 5
      ? [
          ...usage.map((x) => x.agent),
          ...activity.map((e) => e.agent),
          ...(tab === 4 && id ? [id] : []),
        ]
      : [],
  );
  const agentTags = duplicateAgentTags(all);
  const workspaces = workspaceLabels(all);
  const workspaceLabel = (a: AgentItem) =>
    a.workspace && workspaces.get(a.workspace.id);
  function eventSource(agentId: string) {
    const agent = seen.get(agentId);
    return agent
      ? agentLabel(agent, workspaceLabel(agent), agentTags.get(agentId))
      : agentId;
  }
  const selected = listed.filter(
    (a) =>
      (!workspace || a.workspace?.id === workspace) &&
      (!query ||
        normalizeSearch(searchableText(a, agentTags.get(a.id))).includes(
          query,
        )),
  );
  const events = activity.filter((e) => !id || e.agent === id);
  const hasTotals = usage.some((x) => (!id || x.agent === id) && x.bytes > 0);
  const more = pages.hasNextPage ? (
    <Action
      text={pages.isFetchingNextPage ? t("wait") : t("more")}
      disabled={pages.isFetchingNextPage}
      on={() => void pages.fetchNextPage()}
    />
  ) : null;
  const port = data?.ports[id];
  return (
    <Stack gap={14}>
      {popup ? (
        <Row>
          <Grow>
            <Label kind="head">{t("routing")}</Label>
          </Grow>
          <Action
            text={t("global")}
            on={() => {
              surface.openScreen({ screenId });
              if ("close" in surface) surface.close();
            }}
          />
        </Row>
      ) : (
        <DashboardHeader
          host={surface.host.label}
          count={c.gateways.length}
          refresh={() => {
            void pages.refetch();
            void info.refetch();
            if (tab === 1) refreshResources();
            void doc.reload();
          }}
        />
      )}
      <Row>
        {(popup ? [2, 3, 4] : [0, 5, 1, 2, 3, 4]).map((i) => (
          <Action
            key={i}
            text={tabs[i]}
            compactTab={!popup && surface.layout.compact}
            active={tab === i}
            on={() => go(i)}
          />
        ))}
      </Row>
      {!!(message || doc.saveError) && (
        <Box>
          <Label kind="error">{message || doc.saveError}</Label>
          <Action
            text={t("reload")}
            on={() => {
              say("");
              void doc.reload();
            }}
          />
        </Box>
      )}
      {doc.saving && <Label kind="hint">{t("saving")}</Label>}
      {(info.isError || pages.isError) && (
        <Label kind="warn">{t("unavailable")}</Label>
      )}
      {!popup && tab >= 2 && tab <= 4 && (
        <Box>
          <Pick
            title={t("scope")}
            searchable
            onExpand={() => setBrowseAll(true)}
            options={[
              { value: "", label: tab === 4 ? t("allAgents") : t("settings") },
              ...listed.map((a) => ({
                value: a.id,
                label: a.historyOnly
                  ? a.title + " · " + t("historyOnly")
                  : [
                      a.title,
                      workspaceLabel(a),
                      agentTags.get(a.id) ?? a.id.slice(0, 6),
                    ]
                      .filter(Boolean)
                      .join(" · "),
                searchText: searchableText(a, agentTags.get(a.id)),
              })),
            ]}
            value={id}
            change={select}
          />
          {more}
        </Box>
      )}
      {tab === 0 && (
        <>
          {(pages.isLoading || fetchingMatches) && (
            <Label kind="hint">{t("loadingAgents")}</Label>
          )}
          {(!pages.isLoading || all.length > 0) && (
            <Overview
              agents={all}
              data={data}
              config={c}
              go={go}
              workspaceLabel={workspaceLabel}
              agentTags={agentTags}
            />
          )}
          {pages.isError && more}
          <Box>
            <Row>
              <Grow>
                <Label kind="head">
                  {c.enabled ? t("enabledDefault") : t("originalDefault")}
                </Label>
                <Label kind="hint">
                  {t("whenOn")}
                  {name(t, c, c.fallback)}
                </Label>
              </Grow>
              <Action text={t("settings")} on={() => go(2, "")} />
            </Row>
            <Label kind="hint">
              {t("allocated")}
              {Object.keys(data?.ports ?? {}).length} {t("listenerNote")}
            </Label>
          </Box>
        </>
      )}
      {tab === 5 && (
        <>
          <Pick
            title={t("workspace")}
            value={workspace}
            selectionLabel={
              workspace && !workspaces.has(workspace)
                ? t("missingWorkspace")
                : undefined
            }
            options={[
              { value: "", label: t("allWorkspaces") },
              ...Array.from(workspaces, ([value, label]) => ({ value, label })),
            ]}
            change={selectWorkspace}
            onExpand={() => setBrowseAll(true)}
          />
          <Field
            title={t("find")}
            value={search}
            change={find}
            hint={t("search")}
          />
          {(pages.isLoading || fetchingMatches) && (
            <Label kind="hint">{t("loadingAgents")}</Label>
          )}
          {!pages.isLoading &&
            !fetchingMatches &&
            !pages.isError &&
            !selected.length && <Label kind="hint">{t("noMatch")}</Label>}
          {selected.map((a) => {
            const latest = activity.find((e) => e.agent === a.id);
            const traffic = usage.filter((x) => x.agent === a.id);
            const summary = !c.history
              ? t("noLogging")
              : latest
                ? t("latest") +
                  activityName(t, c, latest) +
                  " · " +
                  hostText(t, latest.state)
                : traffic.some((x) => x.bytes > 0)
                  ? t("totalsOnly")
                  : t("noTraffic");
            const totals = traffic.map((x) => (
              <Row key={x.gatewayId ?? x.gateway}>
                <Grow>
                  <Label>{activityName(t, c, x)}</Label>
                </Grow>
                <Label>{size(x.bytes)}</Label>
              </Row>
            ));
            if (a.historyOnly)
              return (
                <Box key={a.id}>
                  <Label kind="head">{a.title}</Label>
                  <Label kind="hint">
                    {t("historyOnly")} · {summary}
                  </Label>
                  {totals}
                  <Row>
                    <Action text={t("connections")} on={() => go(4, a.id)} />
                  </Row>
                </Box>
              );
            const v = profile(c, a.id),
              active = enabled(c, a.id),
              listener = data?.ports[a.id];
            const gateway = v.fallback ?? c.fallback;
            const count = [
              gateway,
              ...v.rules.map((r) => r.via),
              ...c.rules.map((r) => v.overrides[r.id] ?? r.via),
            ].filter((g) => !allowed(c, a.id, g)).length;
            return (
              <Box key={a.id}>
                <Row>
                  <Grow>
                    <Label kind="head">{a.title}</Label>
                    <Label kind="hint">
                      {a.provider} · {agentTags.get(a.id) ?? a.id.slice(0, 8)}
                    </Label>
                    {a.workspace && (
                      <Label kind="hint">
                        {t("workspace")} · {workspaceLabel(a)}
                      </Label>
                    )}
                  </Grow>
                  <Action text={t("editAgent")} on={() => go(2, a.id)} />
                </Row>
                <Label
                  kind={
                    active && listener
                      ? "ok"
                      : active || listener
                        ? "warn"
                        : "hint"
                  }
                >
                  {active
                    ? listener
                      ? t("listener") + listener
                      : t("pending")
                    : listener
                      ? t("restart")
                      : t("unchanged")}
                </Label>
                <Label>
                  {active ? t("defaultRoute") : t("preset")} ·{" "}
                  {name(t, c, gateway)}
                  {" · "}
                  {v.fallback ? t("custom") : t("inherited")}
                </Label>
                {count > 0 && (
                  <Label kind="warn">
                    {count}
                    {t(count === 1 ? "oneBlocked" : "blockedCount")}
                  </Label>
                )}
                <Label kind="hint">
                  {v.rules.length + c.rules.length}
                  {t(
                    v.rules.length + c.rules.length === 1
                      ? "oneRule"
                      : "rulesCount",
                  )}
                  {summary}
                </Label>
                {totals}
                <Row>
                  <Action text={t("access")} on={() => go(3, a.id)} />
                  <Action text={t("connections")} on={() => go(4, a.id)} />
                </Row>
              </Box>
            );
          })}
          {more}
        </>
      )}
      {tab === 1 && (
        <Gateways
          config={c}
          update={update}
          devices={data?.devices ?? []}
          report={resources.data}
          busy={resources.isFetching}
          failed={resources.isError}
          refresh={refreshResources}
        />
      )}
      {tab === 2 && (
        <Routes
          key={id}
          id={id}
          port={port}
          config={c}
          update={update}
          udp={data?.udp?.filter((x) => x.agent === id)}
          ssh={data?.ssh?.[id]}
        />
      )}
      {tab === 3 && <Permissions id={id} config={c} update={update} />}
      {tab === 4 && (
        <>
          {!popup && (
            <Box>
              <Toggle
                title={t("logging")}
                detail={t("logHint")}
                value={c.history}
                change={(v) =>
                  void update((d) => {
                    d.history = v;
                  })
                }
              />
              {clearing ? (
                <Row>
                  <Action
                    text={t("erase")}
                    danger
                    on={async () => {
                      try {
                        await erase({});
                        await info.refetch();
                        confirm(false);
                      } catch {
                        say(t("clearError"));
                      }
                    }}
                  />
                  <Action text={t("cancel")} on={() => confirm(false)} />
                </Row>
              ) : (
                <Action text={t("clear")} on={() => confirm(true)} />
              )}
            </Box>
          )}
          <Label kind="hint">
            {c.history ? t("logDetails") : t("noLogging")}
          </Label>
          {c.history && !events.length && (
            <Label kind="hint">
              {hasTotals ? t("totalsOnly") : t("noEvents")}
            </Label>
          )}
          {events.map((e, i) => (
            <Box key={e.at + "-" + i}>
              <Label kind="head">
                {e.protocol ? e.protocol + " · " : ""}
                {e.host}:{e.port}
              </Label>
              <Label>
                {e.fallback ? t("defaultRoute") : e.rule} →{" "}
                {activityName(t, c, e)}
              </Label>
              <Label
                kind={
                  e.state === "已连接"
                    ? "ok"
                    : e.state === "已结束"
                      ? "hint"
                      : "warn"
                }
              >
                {hostText(t, e.state)} · {size(e.bytes)}
              </Label>
              <Label kind="hint">
                {new Date(e.at).toLocaleTimeString()} · {eventSource(e.agent)}
              </Label>
            </Box>
          ))}
        </>
      )}
    </Stack>
  );
}
function Screen(p: PluginScreenProps) {
  return (
    <Theme.Provider value={p.theme.colors}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1, backgroundColor: p.theme.colors.surface0 }}
      >
        <View
          style={{
            padding: p.layout.compact ? 14 : 24,
            maxWidth: 820,
            width: "100%",
            alignSelf: "center",
          }}
        >
          <Dashboard key={JSON.stringify(p.params)} surface={p} popup={false} />
        </View>
      </ScrollView>
    </Theme.Provider>
  );
}
function Pop(p: PluginComposerPillPopoverProps) {
  const t = useText();
  return (
    <Theme.Provider value={p.theme.colors}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={{
          maxHeight: p.layout.compact ? 460 : 540,
          width: p.layout.compact ? "100%" : 360,
          maxWidth: "100%",
        }}
        contentContainerStyle={{ padding: 12, gap: 12 }}
      >
        <Dashboard key={p.agentId} surface={p} popup />
        <Action text={t("done")} active on={p.close} />
      </ScrollView>
    </Theme.Provider>
  );
}
function Pill(p: PluginComposerPillItemProps) {
  const t = useText();
  const doc = useSettings(settings);
  if (!p.agentId || !p.workspaceId) return null;
  const c = doc.status === "ready" ? doc.values : null;
  const label =
    c && enabled(c, p.agentId)
      ? t("pill") + name(t, c, profile(c, p.agentId).fallback ?? c.fallback)
      : t("routing");
  return (
    <ComposerPill
      icon="Network"
      label={label}
      title={t("configure")}
      onPress={() => p.openPopover(Pop)}
    />
  );
}
function Sidebar(p: PluginSidebarItemProps) {
  const t = useText();
  return (
    <SidebarRow
      icon="Network"
      label={t("title")}
      active={p.currentScreen?.screenId === screenId}
      onPress={() => p.openScreen({ screenId })}
    />
  );
}
export default function contribute(client: PluginClientContext) {
  // Paseo 0.22.1 reads these titles on registration. Device settings are
  // available inside mounted surfaces, not during the client entry call.
  let current: Language = "system";
  let disposed = false;
  let remove: Array<() => void> = [];
  function useTitles() {
    const pref = useSettings(languageSettings);
    const lang =
      pref.status === "ready" ? (pref.values.language ?? "system") : null;
    useLayoutEffect(() => {
      if (!disposed && lang && lang !== current) {
        current = lang;
        unregister();
        register();
      }
    }, [lang]);
  }
  // Stable component identities preserve form state across a language change.
  function LocalScreen(p: PluginScreenProps) {
    useTitles();
    return <Screen {...p} />;
  }
  function LocalSidebar(p: PluginSidebarItemProps) {
    useTitles();
    return <Sidebar {...p} />;
  }
  function LocalPill(p: PluginComposerPillItemProps) {
    useTitles();
    return <Pill {...p} />;
  }
  function unregister() {
    for (const cleanup of remove.splice(0).reverse()) cleanup();
  }
  function register() {
    remove.push(
      client.addScreen({
        id: screenId,
        title: registeredTitle(current, "title"),
        Component: LocalScreen,
      }),
      client.addSidebarHeaderItem({
        id: "gateway",
        title: registeredTitle(current, "title"),
        Component: LocalSidebar,
      }),
      client.addComposerPillItem({
        id: "routes",
        title: registeredTitle(current, "routing"),
        Component: LocalPill,
      }),
    );
  }
  register();
  return () => {
    disposed = true;
    unregister();
  };
}
