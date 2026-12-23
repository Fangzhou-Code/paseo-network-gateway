import { useText, isSystemName, type Translate } from "./messages";
import { createContext, useContext, useState, type ReactNode } from "react";
import { View, Text, Pressable, TextInput, Switch } from "react-native";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { endpoint, type Config, type Gateway } from "../shared/routing";
type Colors = PluginScreenProps["theme"]["colors"];
export const Theme = createContext<Colors>(null!);
export const useColors = () => useContext(Theme);
type Content = { children: ReactNode };
export function Stack({ children, gap = 10 }: Content & { gap?: number }) {
  return <View style={{ gap, minWidth: 0 }}>{children}</View>;
}
export function Row({ children }: Content) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 7,
      }}
    >
      {children}
    </View>
  );
}
export function Grow({ children }: Content) {
  return <View style={{ flex: 1, minWidth: 94, gap: 3 }}>{children}</View>;
}
export function Box({ children }: Content) {
  const c = useColors();
  return (
    <View
      style={{
        padding: 13,
        borderRadius: 13,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: c.surface1,
        gap: 11,
      }}
    >
      {children}
    </View>
  );
}
export function Line() {
  return <View style={{ height: 1, backgroundColor: useColors().border }} />;
}
export function Label({
  children,
  kind = "body",
}: Content & {
  kind?: "title" | "head" | "body" | "hint" | "ok" | "warn" | "error";
}) {
  const c = useColors(),
    size =
      kind === "title" ? 21 : kind === "head" ? 15 : kind === "body" ? 14 : 12;
  const color =
    kind === "hint"
      ? c.foregroundMuted
      : kind === "ok"
        ? c.statusSuccess
        : kind === "warn"
          ? c.statusWarning
          : kind === "error"
            ? c.statusDanger
            : c.foreground;
  return (
    <Text
      selectable
      style={{
        color,
        fontSize: size,
        lineHeight: size + 6,
        fontWeight: kind === "title" || kind === "head" ? "600" : "400",
        flexShrink: 1,
      }}
    >
      {children}
    </Text>
  );
}
export function Action({
  text,
  on,
  active = false,
  disabled = false,
  danger = false,
  expanded,
  compactTab = false,
  accessibilityLabel = text,
}: {
  text: string;
  on: () => void;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  expanded?: boolean;
  compactTab?: boolean;
  accessibilityLabel?: string;
}) {
  const c = useColors();
  const dropdown = expanded !== undefined;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      aria-expanded={expanded}
      accessibilityState={
        dropdown ? { disabled, expanded } : { disabled, selected: active }
      }
      disabled={disabled}
      onPress={on}
      style={({ pressed }) => ({
        maxWidth: "100%",
        ...(dropdown && {
          flexDirection: "row" as const,
          alignItems: "center" as const,
          justifyContent: "space-between" as const,
          gap: 9,
        }),
        borderRadius: 9,
        borderWidth: 1,
        borderColor: active || expanded ? c.accent : c.border,
        backgroundColor: active ? c.accent : c.surface0,
        paddingVertical: 8,
        paddingHorizontal: compactTab ? 2 : 11,
        ...(compactTab && {
          flexGrow: 1,
          flexBasis: text.length <= 2 ? ("13%" as const) : ("28%" as const),
          alignItems: "center" as const,
        }),
        ...(dropdown && { paddingRight: 9 }),
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      <Text
        style={{
          color: active
            ? c.accentForeground
            : danger
              ? c.statusDanger
              : c.foreground,
          fontSize: 13,
          fontWeight: "500",
          flexShrink: 1,
        }}
      >
        {text}
      </Text>
      {dropdown && (
        <Icon
          name={expanded ? "ChevronUp" : "ChevronDown"}
          size={16}
          color={expanded ? c.accent : c.foregroundMuted}
        />
      )}
    </Pressable>
  );
}
export function Toggle({
  title,
  detail,
  value,
  change,
  disabled = false,
}: {
  title: string;
  detail: string;
  value: boolean;
  change: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Row>
      <Grow>
        <Label>{title}</Label>
        <Label kind="hint">{detail}</Label>
      </Grow>
      <Switch
        accessibilityLabel={title}
        disabled={disabled}
        value={value}
        onValueChange={change}
      />
    </Row>
  );
}
export function Field({
  title,
  value,
  change,
  hint,
}: {
  title: string;
  value: string;
  change: (v: string) => void;
  hint: string;
}) {
  const c = useColors();
  return (
    <Stack gap={4}>
      <Label kind="hint">{title}</Label>
      <TextInput
        accessibilityLabel={title}
        placeholderTextColor={c.foregroundMuted}
        autoCorrect={false}
        autoCapitalize="none"
        style={{
          padding: 10,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: c.border,
          color: c.foreground,
          backgroundColor: c.surface0,
          fontSize: 14,
        }}
        value={value}
        onChangeText={change}
        placeholder={hint}
      />
    </Stack>
  );
}
export type Choice = { value: string; label: string; searchText?: string };
export function normalizeSearch(value: string) {
  return value.trim().replace(/\\/g, "/").toLowerCase();
}
export function Pick({
  title,
  options,
  value,
  selectionLabel,
  onExpand,
  searchable,
  change,
}: {
  title: string;
  options: Choice[];
  value: string;
  selectionLabel?: string;
  onExpand?: () => void;
  searchable?: boolean;
  change: (v: string) => void;
}) {
  const t = useText();
  const [open, set] = useState(false);
  const [filter, setFilter] = useState("");
  const query = normalizeSearch(filter);
  const visible = query
    ? options.filter(
        (o) =>
          !o.value || normalizeSearch(o.searchText ?? o.label).includes(query),
      )
    : options;
  const label =
    selectionLabel ??
    options.find((o) => o.value === value)?.label ??
    t("none");
  return (
    <Stack gap={6}>
      <Row>
        <Grow>
          <Label>{title}</Label>
        </Grow>
        <Action
          text={label}
          accessibilityLabel={title + " · " + label}
          expanded={open}
          on={() => {
            if (!open) onExpand?.();
            setFilter("");
            set(!open);
          }}
        />
      </Row>
      {open && searchable && (
        <Field
          title={t("find")}
          hint={t("search")}
          value={filter}
          change={setFilter}
        />
      )}
      {open && (
        <Row>
          {visible.map((o) => (
            <Action
              key={o.value}
              text={o.label}
              active={o.value === value}
              on={() => {
                set(false);
                change(o.value);
              }}
            />
          ))}
          {!options.length && <Label kind="warn">{t("allowFirst")}</Label>}
        </Row>
      )}
    </Stack>
  );
}
export function describe(t: Translate, g: Gateway) {
  if (g.kind === "system") return t("systemHint");
  if (g.kind === "adapter") return t("bind") + g.device;
  return g.kind.toUpperCase() + " · " + endpoint(g.address, g.port);
}
export function name(t: Translate, c: Config, g: string) {
  const gateway = c.gateways.find((x) => x.id === g);
  if (!gateway) return t("missing");
  if (gateway.kind === "system") return t("system");
  // Preserve legacy names and rule IDs. Disambiguate them in either locale.
  return isSystemName(gateway.name)
    ? gateway.name + " · " + describe(t, gateway)
    : gateway.name;
}
export function activityName(
  t: Translate,
  c: Config,
  entry: { gatewayId?: string; gateway: string; system?: boolean },
) {
  if (entry.system) return t("system");
  const label = isSystemName(entry.gateway)
    ? entry.gateway + " · " + t("customGateway")
    : entry.gateway;
  if (!entry.gatewayId) return label;
  const current = c.gateways.find((g) => g.id === entry.gatewayId);
  if (!current)
    return label + " · " + t("removedGateway") + " · " + entry.gatewayId;
  if (current.name !== entry.gateway)
    return label + " · " + t("renamedGateway") + " " + name(t, c, current.id);
  return label;
}
export function uid() {
  return "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}
export function size(n: number) {
  return n >= 1048576
    ? (n / 1048576).toFixed(1) + " MB"
    : n >= 1024
      ? (n / 1024).toFixed(1) + " KB"
      : n + " B";
}
export type Update = (fn: (draft: Config) => void) => Promise<boolean>;
