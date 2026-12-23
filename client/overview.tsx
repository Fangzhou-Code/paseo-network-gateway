import { useEffect, useState } from "react";
import { View, Text, Pressable } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { AgentItem, RuntimeSnapshot } from "../shared/contracts";
import type { Config } from "../shared/routing";
import { useText } from "./messages";
import {
  Action,
  Box,
  Grow,
  Label,
  Line,
  Row,
  Stack,
  name,
  size,
  useColors,
} from "./ui";
import {
  agentLabel,
  buildGraph,
  duplicateAgentTags,
  orderedAgents,
  orderedGateways,
  pageSize,
  shortIds,
  type GraphRow,
  type Mode,
} from "./graph";

type Focus = { type: "agent" | "gateway"; id: string };
type Props = {
  agents: AgentItem[];
  workspaceLabel?: (agent: AgentItem) => string | undefined;
  agentTags?: ReadonlyMap<string, string>;
  config: Config;
  data?: RuntimeSnapshot;
  go: (tab: number, id?: string) => void;
};
type Point = { x: number; y: number };
type Edge = {
  from: Point;
  to: Point;
  ink: string;
  dim: boolean;
  bold: boolean;
  dash: boolean;
};
const blue = "#2874ED",
  green = "#15A26D",
  gray = "#8995A5",
  neutral = "#7388A6";
const wire = (r: GraphRow) =>
  r.state === "graphRunning"
    ? blue
    : r.state === "graphUnread"
      ? green
      : r.state === "graphDormant"
        ? gray
        : neutral;

// The host accepts self-contained vector icons. Only numeric geometry and
// fixed palette colors enter the drawing. Labels are native text controls.
function Wires({
  width,
  height,
  edges,
}: {
  width: number;
  height: number;
  edges: Edge[];
}) {
  const side = Math.ceil(Math.max(width, height));
  if (!edges.length || side < 1) return null;
  const paths = edges
    .sort((a, b) => Number(b.dim) - Number(a.dim))
    .map(({ from: a, to: b, ink, dim, bold, dash }) => {
      const dx = Math.round((b.x - a.x) * 0.5);
      const path = [
        "M",
        a.x,
        a.y,
        "C",
        a.x + dx,
        a.y,
        b.x - dx,
        b.y,
        b.x,
        b.y,
      ].join(" ");
      return (
        '<path d="' +
        path +
        '" fill="none" stroke="' +
        ink +
        '" stroke-width="' +
        (bold ? 2.7 : 1.7) +
        '" stroke-linecap="round" stroke-opacity="' +
        (dim ? 0.1 : bold ? 0.98 : 0.62) +
        '"' +
        (dash ? ' stroke-dasharray="4 5"' : "") +
        "/>"
      );
    })
    .join("");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' +
    side +
    " " +
    side +
    '">' +
    paths +
    "</svg>";
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        width,
        height,
        overflow: "hidden",
      }}
    >
      <View style={{ width: side, height: side }}>
        <Icon icon={{ svg }} size={side} />
      </View>
    </View>
  );
}
function Pager({
  label,
  index,
  count,
  set,
}: {
  label: string;
  index: number;
  count: number;
  set: (n: number) => void;
}) {
  const t = useText();
  if (count <= pageSize) return null;
  return (
    <Row>
      <Grow>
        <Label kind="hint">
          {label} · {index * pageSize + 1}–
          {Math.min(count, (index + 1) * pageSize)} / {count}
        </Label>
      </Grow>
      <Action
        text={t("graphPrev")}
        accessibilityLabel={label + " · " + t("graphPrev")}
        disabled={!index}
        on={() => set(index - 1)}
      />
      <Action
        text={t("graphNext")}
        accessibilityLabel={label + " · " + t("graphNext")}
        disabled={(index + 1) * pageSize >= count}
        on={() => set(index + 1)}
      />
    </Row>
  );
}
function Node({
  title,
  meta,
  agent,
  large,
  muted,
  active,
  dim,
  ink,
  icon,
  narrow,
  width,
  top,
  on,
  access,
}: {
  title: string;
  meta: string;
  agent: boolean;
  large: boolean;
  muted: boolean;
  active: boolean;
  dim: boolean;
  ink: string;
  icon: string;
  narrow: boolean;
  width: number;
  top: number;
  on: () => void;
  access: string;
}) {
  const c = useColors();
  const diameter = large ? (narrow ? 25 : 34) : narrow ? 19 : 26;
  const height = large ? 58 : 48;
  const small = narrow && width < 130;
  const stripe = large || active;
  const dark = /^#[0-6]/i.test(c.surface1);
  const statusColor =
    ink === blue
      ? dark
        ? "#8ABEFF"
        : "#175BBC"
      : dark
        ? "#67E1AF"
        : "#08744F";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={access}
      accessibilityState={{ selected: active }}
      onPress={on}
      style={({ pressed }) => ({
        position: "absolute",
        top: top - height / 2,
        ...(agent ? { left: 0 } : { right: 0 }),
        height,
        width,
        borderRadius: 12,
        borderWidth: active ? 2 : 1,
        borderColor: active ? ink : stripe ? ink + "85" : c.border,
        backgroundColor: stripe ? ink + "12" : muted ? gray + "12" : c.surface0,
        opacity: dim ? 0.4 : pressed ? 0.7 : 1,
        flexDirection: "row",
        alignItems: "center",
        gap: narrow ? 5 : 10,
        paddingHorizontal: narrow ? 7 : 11,
      })}
    >
      {(!small || large) && (
        <View
          style={{
            width: diameter,
            height: diameter,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: agent ? diameter / 2 : 8,
            backgroundColor: large ? ink : ink + "1F",
          }}
        >
          <Icon
            name={icon}
            size={Math.round(diameter * 0.61)}
            color={large ? "#FFFFFF" : ink}
          />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{
            fontWeight: large ? "700" : "600",
            fontSize: (narrow ? 12 : 13) + (large ? 2 : 0),
            color: muted ? c.foregroundMuted : c.foreground,
          }}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={{
            fontSize: narrow ? 10 : 11,
            fontWeight: large ? "600" : "400",
            color: large ? statusColor : c.foregroundMuted,
          }}
        >
          {meta}
        </Text>
      </View>
      <View
        style={{
          position: "absolute",
          ...(agent ? { right: -5 } : { left: -5 }),
          width: 9,
          height: 9,
          borderRadius: 5,
          borderWidth: 1.5,
          borderColor: c.surface1,
          backgroundColor: ink,
        }}
      />
    </Pressable>
  );
}
export function Overview({
  agents,
  config: c,
  data,
  go,
  workspaceLabel = (a) => a.workspace?.name,
  agentTags = duplicateAgentTags(agents),
}: Props) {
  const t = useText(),
    colors = useColors();
  const [choice, setChoice] = useState<Mode | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [left, setLeft] = useState(0),
    [right, setRight] = useState(0);
  const [width, setWidth] = useState(0);
  const {
    rows: byActivity,
    previousNames,
    hasUsage,
  } = buildGraph(agents, c, data, Date.now());
  const mode = choice ?? (hasUsage ? "recorded" : "planned");
  const planned = mode === "planned";
  const rows = orderedAgents(byActivity, mode);
  useEffect(() => {
    setLeft(0);
    setRight(0);
    setFocus(null);
  }, [mode]);
  const agentPage = Math.min(
    left,
    Math.max(0, Math.ceil(rows.length / pageSize) - 1),
  );
  const visible = rows.slice(agentPage * pageSize, (agentPage + 1) * pageSize);
  const current = c.gateways.map((g) => g.id);
  const deletedIds = shortIds(
    [...previousNames.keys()].filter((id) => !current.includes(id)),
  );
  const ordered = orderedGateways(visible, mode, current);
  const gatewayPage = Math.min(
    right,
    Math.max(0, Math.ceil(ordered.length / pageSize) - 1),
  );
  const gateways = ordered.slice(
    gatewayPage * pageSize,
    (gatewayPage + 1) * pageSize,
  );
  const selected =
    focus?.type === "agent"
      ? visible.find((r) => r.agent.id === focus.id)
      : undefined;
  const gateway =
    focus?.type === "gateway" && gateways.includes(focus.id)
      ? focus.id
      : undefined;
  const focused = !!(selected || gateway);
  function toggle(type: Focus["type"], id: string) {
    setFocus((f) => (f?.type === type && f.id === id ? null : { type, id }));
  }
  function title(key: string) {
    if (current.includes(key)) return name(t, c, key);
    return [
      previousNames.get(key) ?? key,
      t("removedGateway"),
      deletedIds.get(key),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  const narrow = width < 550;
  const leftWidth = Math.round(width * (narrow ? 0.44 : 0.38));
  const rightWidth = Math.round(width * (narrow ? 0.36 : 0.29));
  const height = Math.max(2, visible.length, gateways.length) * 68;
  const y = (i: number, n: number) => Math.round(((i + 0.5) * height) / n);
  const edges: Edge[] = [];
  visible.forEach((r, i) => {
    gateways.forEach((key, j) => {
      const kind = r[mode].get(key);
      if (!kind) return;
      const hit = r === selected || key === gateway;
      edges.push({
        from: { x: leftWidth, y: y(i, visible.length) },
        to: { x: width - rightWidth, y: y(j, gateways.length) },
        ink: wire(r),
        dim: focused && !hit,
        bold: hit || (!focused && r.priority <= 1 && kind !== "rule"),
        dash: planned && (!r.enabled || kind === "rule"),
      });
    });
  });
  const tip = planned
    ? rows.some((r) => r.enabled) || c.enabled
      ? t("graphPlan")
      : t("graphOff")
    : !c.history
      ? t("noLogging")
      : hasUsage
        ? t("graphUsage")
        : t("graphNoUsage");
  return (
    <Stack gap={12}>
      <Box>
        <Row>
          <Grow>
            <Label kind="head">{t("mapTitle")}</Label>
          </Grow>
          <View
            style={{
              flexDirection: "row",
              padding: 3,
              borderRadius: 10,
              backgroundColor: colors.surface0,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            {(["recorded", "planned"] as const).map((m) => (
              <Pressable
                key={m}
                accessibilityRole="button"
                accessibilityState={{ selected: mode === m }}
                accessibilityLabel={t(m)}
                onPress={() => setChoice(m)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  borderRadius: 7,
                  backgroundColor: m === mode ? colors.accent : "transparent",
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color:
                      m === mode
                        ? colors.accentForeground
                        : colors.foregroundMuted,
                  }}
                >
                  {t(m)}
                </Text>
              </Pressable>
            ))}
          </View>
        </Row>
        <Label kind="hint">{tip}</Label>
        <Row>
          {(["graphRunning", "graphUnread", "graphDormant"] as const).map(
            (s, i) => (
              <View
                key={s}
                style={{
                  flexDirection: "row",
                  gap: 5,
                  alignItems: "center",
                  marginRight: 5,
                }}
              >
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: [blue, green, gray][i],
                  }}
                />
                <Text style={{ fontSize: 12, color: colors.foreground }}>
                  {t(s)} · {rows.filter((r) => r.state === s).length}
                </Text>
              </View>
            ),
          )}
        </Row>
        <Line />
        <Row>
          <Grow>
            <Label kind="hint">
              {t("graphAgents")} · {rows.length}
            </Label>
          </Grow>
          <Label kind="hint">
            {t("graphGateways")} · {ordered.length}
          </Label>
        </Row>
        {!rows.length ? (
          <Label kind="hint">{t("graphNoAgents")}</Label>
        ) : (
          <View
            style={{ height }}
            onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}
          >
            {width > 0 && (
              <>
                <Wires width={width} height={height} edges={edges} />
                {visible.map((r, i) => {
                  const a = r.agent;
                  const status = a.historyOnly
                    ? t("historyOnly")
                    : r.state === "graphDormant"
                      ? r.days + t("graphDay")
                      : t(r.state);
                  const meta = [
                    agentTags.get(a.id),
                    status,
                    planned && !r.enabled ? t("graphModeOff") : "",
                    a.workspace?.name || a.provider,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  const linked = [...r[mode].keys()].map(title).join(", ");
                  return (
                    <Node
                      key={"a:" + a.id}
                      agent
                      large={r.priority <= 1}
                      muted={r.state === "graphDormant"}
                      width={leftWidth}
                      narrow={narrow}
                      active={selected === r}
                      ink={wire(r)}
                      title={a.title}
                      meta={meta}
                      top={y(i, visible.length)}
                      icon={r.state === "graphUnread" ? "Check" : "Bot"}
                      dim={
                        !!(
                          (selected && r !== selected) ||
                          (gateway && !r[mode].has(gateway))
                        )
                      }
                      access={[a.title, meta, linked || t("graphNone")].join(
                        " · ",
                      )}
                      on={() => toggle("agent", a.id)}
                    />
                  );
                })}
                {gateways.map((key, i) => {
                  const g = c.gateways.find((v) => v.id === key);
                  const count = rows.filter((r) => r[mode].has(key)).length;
                  const kind = !g
                    ? [deletedIds.get(key), t("removedGateway")]
                        .filter(Boolean)
                        .join(" · ")
                    : g.kind === "system"
                      ? t("graphSystem")
                      : g.kind === "adapter"
                        ? t("graphAdapter")
                        : g.kind.toUpperCase();
                  const active = gateway === key;
                  return (
                    <Node
                      key={"g:" + key}
                      title={g ? title(key) : (previousNames.get(key) ?? key)}
                      meta={
                        kind +
                        " · " +
                        count +
                        t(count === 1 ? "graphUnit" : "graphUnits")
                      }
                      agent={false}
                      large={false}
                      muted={!count}
                      active={active}
                      ink={!count ? gray : "#6772CC"}
                      icon={g?.kind === "system" ? "Globe" : "Network"}
                      width={rightWidth}
                      narrow={narrow}
                      top={y(i, gateways.length)}
                      dim={
                        !!(
                          (gateway && !active) ||
                          (selected && !selected[mode].has(key))
                        )
                      }
                      access={t("graphGateways") + " · " + title(key)}
                      on={() => toggle("gateway", key)}
                    />
                  );
                })}
              </>
            )}
          </View>
        )}
        <Pager
          label={t("graphAgents")}
          count={rows.length}
          index={agentPage}
          set={(v) => {
            setLeft(v);
            setRight(0);
            setFocus(null);
          }}
        />
        <Pager
          label={t("graphGateways")}
          count={ordered.length}
          index={gatewayPage}
          set={(v) => {
            setRight(v);
            setFocus(null);
          }}
        />
        <Line />
        {focused ? (
          <Stack gap={8}>
            <Row>
              <Grow>
                <Label kind="head">
                  {selected?.agent.title ?? title(gateway!)}
                </Label>
              </Grow>
              <Action text={t("graphClear")} on={() => setFocus(null)} />
            </Row>
            {selected ? (
              <>
                <Label kind="hint">
                  {selected.agent.historyOnly
                    ? t("historyOnly")
                    : [
                        workspaceLabel(selected.agent),
                        selected.agent.provider,
                        agentTags.get(selected.agent.id) ??
                          selected.agent.id.slice(0, 8),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </Label>
                {!selected[mode].size && (
                  <Label kind="hint">{t("graphNone")}</Label>
                )}
                {[...selected[mode]].map(([id, kind]) => (
                  <Label key={id}>
                    {title(id)} ·{" "}
                    {kind === "used"
                      ? size(selected.bytes.get(id) ?? 0)
                      : kind === "default"
                        ? t("graphDefault")
                        : t("graphRule")}
                  </Label>
                ))}
                {planned && !!selected.blocked.size && (
                  <Label kind="warn">
                    {t("graphBlocked")} ·{" "}
                    {[...selected.blocked].map(title).join("、")}
                  </Label>
                )}
                <Row>
                  {!selected.agent.historyOnly && (
                    <Action
                      text={t("editAgent")}
                      active
                      on={() => go(2, selected.agent.id)}
                    />
                  )}
                  <Action
                    text={t("connections")}
                    on={() => go(4, selected.agent.id)}
                  />
                </Row>
              </>
            ) : (
              <>
                <Label>
                  {t("graphMatched")} ·{" "}
                  {rows.filter((r) => r[mode].has(gateway!)).length}
                </Label>
                <Row>
                  {rows
                    .filter((r) => r[mode].has(gateway!))
                    .map((r) => (
                      <Action
                        key={r.agent.id}
                        text={
                          r.agent.historyOnly
                            ? r.agent.title + " · " + t("historyOnly")
                            : agentLabel(
                                r.agent,
                                workspaceLabel(r.agent),
                                agentTags.get(r.agent.id),
                              )
                        }
                        on={() => go(r.agent.historyOnly ? 4 : 2, r.agent.id)}
                      />
                    ))}
                </Row>
                <Row>
                  <Action text={t("show")} on={() => go(1)} />
                </Row>
              </>
            )}
          </Stack>
        ) : (
          <Label kind="hint">{t("graphHelp")}</Label>
        )}
      </Box>
    </Stack>
  );
}
