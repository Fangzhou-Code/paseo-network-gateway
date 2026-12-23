import { useText, hostText, isSystemName, type Translate } from "./messages";
import { useState } from "react";
import {
  type Config,
  type Gateway,
  gateway,
  duplicate,
  gatewayKey,
  allowed,
  blank,
  profile,
  enabled,
  endpoint,
} from "../shared/routing";
import {
  configured,
  resourceKey,
  canAdd,
  type Report,
  type Resource,
} from "../shared/discovery";
import {
  Label,
  Box,
  Row,
  Grow,
  Action,
  Toggle,
  Stack,
  Pick,
  Field,
  uid,
  describe,
  Line,
  name,
  type Update,
} from "./ui";

type Props = { config: Config; update: Update; devices: string[] };
function GatewayForm({
  config,
  devices,
  update,
  initial,
  candidate,
  done,
}: Props & { initial?: Gateway; candidate?: Resource; done: () => void }) {
  const t = useText();
  const [title, setTitle] = useState(
    initial?.name ?? (candidate ? hostText(t, candidate.name) : ""),
  );
  const [kind, setKind] = useState(
    initial?.kind ??
      (candidate?.kind === "vpn" ? "adapter" : (candidate?.protocol ?? "http")),
  );
  const [address, setAddress] = useState(
    (initial && "port" in initial ? initial.address : undefined) ??
      (candidate && "port" in candidate ? candidate.address : "127.0.0.1"),
  );
  const [port, setPort] = useState(
    initial && "port" in initial
      ? String(initial.port)
      : candidate && "port" in candidate
        ? String(candidate.port)
        : "",
  );
  const [device, setDevice] = useState(
    initial?.kind === "adapter"
      ? initial.device
      : candidate?.kind === "vpn"
        ? candidate.device
        : (devices[0] ?? ""),
  );
  const [err, setErr] = useState("");
  async function save() {
    if (isSystemName(title)) {
      setErr(t("reservedName"));
      return;
    }
    const item = gateway.safeParse({
      id: initial?.id ?? uid(),
      kind,
      address: address === "127.0.0.1" ? undefined : address.trim(),
      name: title,
      port: /^\d+$/.test(port) ? Number(port) : 0,
      device,
    });
    if (
      !item.success ||
      config.gateways.some(
        (g) =>
          g.id !== initial?.id &&
          [g.name, name(t, config, g.id)].some(
            (v) => v.toLowerCase() === title.trim().toLowerCase(),
          ),
      )
    ) {
      setErr(t("formError"));
      return;
    }
    const existing = duplicate(config.gateways, item.data);
    if (existing) {
      setErr(t("exists") + name(t, config, existing.id));
      return;
    }
    if (
      await update((d) => {
        if (initial)
          d.gateways = d.gateways.map((g) =>
            g.id === initial.id ? item.data : g,
          );
        else d.gateways.push(item.data);
      })
    )
      done();
  }
  return (
    <Box>
      <Label kind="head">{initial ? t("editGateway") : t("addGateway")}</Label>
      <Field
        title={t("name")}
        value={title}
        change={setTitle}
        hint={t("api")}
      />
      <Row>
        {(["http", "socks5", "adapter"] as const).map((k) => (
          <Action
            key={k}
            text={k === "adapter" ? t("localAdapter") : k.toUpperCase()}
            active={kind === k}
            on={() => setKind(k)}
          />
        ))}
      </Row>
      {kind === "adapter" ? (
        <Stack>
          <Pick
            title={t("adapter")}
            options={devices.map((value) => ({ value, label: value }))}
            value={device}
            change={setDevice}
          />
          <Label kind="warn">{t("bindWarning")}</Label>
        </Stack>
      ) : (
        <Stack>
          <Field
            title={t("loopback")}
            value={address}
            change={setAddress}
            hint={t("example")}
          />
          <Field
            title={t("port") + address}
            value={port}
            change={setPort}
            hint="1–65535"
          />
        </Stack>
      )}
      {initial && <Label kind="warn">{t("disconnect")}</Label>}
      {!!err && <Label kind="error">{err}</Label>}
      <Row>
        <Action text={t("saveGateway")} active on={save} />
        <Action text={t("cancel")} on={done} />
      </Row>
    </Box>
  );
}
function describeResource(t: Translate, item: Resource) {
  if (item.kind === "vpn")
    return item.device + (item.virtual ? t("virtual") : "");
  const info =
    item.kind === "local"
      ? t("fixed")
      : item.kind === "unknown"
        ? t("unconfirmed")
        : (item.protocol?.toUpperCase() ?? t("unknown"));
  return endpoint(item.address, item.port) + " · " + info;
}
export function Gateways(
  props: Props & {
    report?: Report;
    busy: boolean;
    failed: boolean;
    refresh: () => void;
  },
) {
  const t = useText();
  const [editing, set] = useState<string | null>(null);
  const { config: c, update, devices } = props;
  const [message, say] = useState("");
  const { report, busy, failed, refresh } = props;
  const items = report?.items ?? [];
  function remove(id: string) {
    const use =
      c.fallback === id ||
      c.rules.some((r) => r.via === id) ||
      Object.values(c.agents).some(
        (a) =>
          a.fallback === id ||
          a.rules.some((r) => r.via === id) ||
          Object.values(a.overrides).includes(id),
      );
    if (use) {
      say(t("inUse"));
      return;
    }
    say("");
    void update((d) => {
      d.gateways = d.gateways.filter((g) => g.id !== id);
      for (const p of [d, ...Object.values(d.agents)])
        p.denied = p.denied.filter((x) => x !== id);
    });
  }
  return (
    <Stack>
      <Box>
        <Row>
          <Grow>
            <Label kind="head">{t("discovery")}</Label>
          </Grow>
          <Action
            text={busy ? t("discovering") : t("rescan")}
            disabled={busy}
            on={refresh}
          />
        </Row>
        <Label kind="hint">{t("discoveryNote")}</Label>
        {report?.at && (
          <Label kind="hint">
            {t("lastRead")}
            {new Date(report.at).toLocaleTimeString()}
          </Label>
        )}
        {failed && <Label kind="warn">{t("stale")}</Label>}
        {report?.warnings?.map((w) => (
          <Label key={w} kind="warn">
            {hostText(t, w)}
          </Label>
        ))}
        {!items.length && !busy && !failed && (
          <Label kind="hint">{t("nothing")}</Label>
        )}
        {items.map((item) => {
          const key = resourceKey(item),
            saved = configured(item, c.gateways);
          const offline = item.kind === "vpn" && !item.online;
          return (
            <Stack key={key} gap={7}>
              <Line />
              <Row>
                <Grow>
                  <Label kind="head">{hostText(t, item.name)}</Label>
                </Grow>
                <Label kind={offline ? "hint" : "ok"}>
                  {item.kind === "vpn"
                    ? offline
                      ? t("offline")
                      : t("online")
                    : t("listening")}
                </Label>
              </Row>
              <Label kind="hint">{describeResource(t, item)}</Label>
              {saved ? (
                <Label kind="hint">
                  {t("saved")}
                  {name(t, c, saved.id)}
                  {!allowed(c, "", saved.id) ? t("disabled") : ""}
                </Label>
              ) : (
                canAdd(item) &&
                !failed &&
                (editing === key ? (
                  <GatewayForm
                    {...props}
                    candidate={item}
                    done={() => set(null)}
                  />
                ) : (
                  <Row>
                    <Action
                      text={t("importGateway") + hostText(t, item.name)}
                      on={() => {
                        set(key);
                        say("");
                      }}
                    />
                  </Row>
                ))
              )}
            </Stack>
          );
        })}
      </Box>
      <Row>
        <Grow>
          <Label kind="head">{t("shared")}</Label>
        </Grow>
        <Action
          text={t("add")}
          on={() => {
            set("");
            say("");
          }}
        />
      </Row>
      <Label kind="hint">{t("listNote")}</Label>
      {editing !== null &&
        (editing === "" || c.gateways.some((g) => g.id === editing)) && (
          <GatewayForm
            key={editing}
            {...props}
            initial={c.gateways.find((g) => g.id === editing)}
            done={() => set(null)}
          />
        )}
      {!!message && <Label kind="warn">{message}</Label>}
      {c.gateways.map((g) => (
        <Box key={g.id}>
          <Row>
            <Grow>
              <Label kind="head">{name(t, c, g.id)}</Label>
              <Label kind="hint">{describe(t, g)}</Label>
            </Grow>
            {g.kind !== "system" && (
              <Action
                text={t("edit")}
                on={() => {
                  set(g.id);
                  say("");
                }}
              />
            )}
          </Row>
          {duplicate(c.gateways, g) && (
            <Label kind="warn">{t("duplicate")}</Label>
          )}
          {g.kind === "adapter" && !devices.includes(g.device) && (
            <Label kind="warn">{t("noIp")}</Label>
          )}
          {g.kind !== "system" && (
            <Row>
              <Grow>
                <Label kind={!allowed(c, "", g.id) ? "warn" : "hint"}>
                  {!allowed(c, "", g.id) ? t("globalBlock") : t("configured")}
                </Label>
              </Grow>
              {editing === "remove:" + g.id ? (
                <>
                  <Action
                    text={t("confirmDelete")}
                    danger
                    on={() => {
                      set(null);
                      remove(g.id);
                    }}
                  />
                  <Action text={t("cancel")} on={() => set(null)} />
                </>
              ) : (
                <Action
                  text={t("delete")}
                  danger
                  on={() => set("remove:" + g.id)}
                />
              )}
            </Row>
          )}
        </Box>
      ))}
    </Stack>
  );
}
export function Permissions({
  config: c,
  update,
  id,
}: {
  config: Config;
  update: Update;
  id: string;
}) {
  const t = useText();
  function set(gid: string, allow: boolean) {
    void update((d) => {
      const p = id ? (d.agents[id] ??= blank()) : d;
      const target = d.gateways.find((g) => g.id === gid)!;
      const ids = d.gateways
        .filter((g) => gatewayKey(g) === gatewayKey(target))
        .map((g) => g.id);
      p.denied = allow
        ? p.denied.filter((x) => !ids.includes(x))
        : [...new Set([...p.denied, ...ids])];
    });
  }
  return (
    <Stack>
      <Box>
        <Row>
          <Grow>
            <Label kind="head">
              {id ? t("agentAccess") : t("globalAccess")}
            </Label>
          </Grow>
          <Action
            text={t("allowAll")}
            on={() =>
              void update((d) => {
                (id ? (d.agents[id] ??= blank()) : d).denied = [];
              })
            }
          />
        </Row>
        <Label kind="hint">{t("accessNote")}</Label>
        {c.gateways.map((g) => (
          <Toggle
            key={g.id}
            title={name(t, c, g.id)}
            value={allowed(c, id, g.id)}
            disabled={!!id && !allowed(c, "", g.id)}
            change={(v) => set(g.id, v)}
            detail={
              !allowed(c, "", g.id)
                ? t("globalDeny")
                : allowed(c, id, g.id)
                  ? t("allowed")
                  : t("denied")
            }
          />
        ))}
      </Box>
      <Label kind="warn">{t("limits")}</Label>
      {!enabled(c, id) && <Label kind="hint">{t("inactive")}</Label>}
      {id && (
        <Label kind="hint">
          {t("agentDeny")}
          {profile(c, id).denied.length}
          {t(
            profile(c, id).denied.length === 1
              ? "singleDenied"
              : "gatewaysCount",
          )}
        </Label>
      )}
    </Stack>
  );
}
