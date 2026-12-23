import { useText, hostText, type Translate } from "./messages";
import { useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { applyAgent } from "../shared/contracts";
import {
  type Config,
  type Rule,
  rule,
  allowed,
  profile,
  blank,
  enabled,
  decide,
  norm,
  ipv4,
  validTarget,
} from "../shared/routing";
import {
  Label,
  Stack,
  Box,
  Action,
  Row,
  Grow,
  Pick,
  Field,
  Toggle,
  Line,
  name,
  uid,
  type Update,
  type Choice,
} from "./ui";

type Props = {
  config: Config;
  update: Update;
  id: string;
  port?: number;
  udp?: { host: string; port: number; local: number; dropped?: number }[];
  ssh?: "active" | "custom";
};
const getTypes = (t: Translate) => ({
  host: t("host"),
  suffix: t("suffix"),
  ip: "IPv4",
  cidr: t("cidr"),
});
function RuleForm({
  initial,
  opts,
  selection,
  done,
  save,
}: {
  initial?: Rule;
  opts: Choice[];
  selection: (value: string) => string | undefined;
  done: () => void;
  save: (item: Rule) => Promise<boolean>;
}) {
  const t = useText();
  const [title, setTitle] = useState(initial?.name ?? "");
  const [target, setTarget] = useState(initial?.target ?? "");
  const [kind, setKind] = useState<Rule["kind"]>(initial?.kind ?? "host");
  const [via, setVia] = useState(initial?.via ?? opts[0]?.value ?? "");
  const [error, say] = useState("");
  async function submit() {
    const next = rule.safeParse({
      id: initial?.id ?? uid(),
      kind,
      target: norm(target),
      name: title,
      via,
    });
    if (!next.success || !opts.some((o) => o.value === via)) {
      say(t("ruleError"));
      return;
    }
    if (await save(next.data)) done();
  }
  return (
    <Box>
      <Label kind="head">{initial ? t("editRule") : t("createRule")}</Label>
      <Field
        title={t("name")}
        hint={t("exampleHost")}
        value={title}
        change={setTitle}
      />
      <Row>
        {(Object.keys(getTypes(t)) as Rule["kind"][]).map((k) => (
          <Action
            key={k}
            text={getTypes(t)[k]}
            on={() => setKind(k)}
            active={k === kind}
          />
        ))}
      </Row>
      <Field
        title={t("target")}
        hint={
          kind === "cidr"
            ? "10.0.0.0/8"
            : kind === "ip"
              ? "10.0.0.1"
              : "example.com"
        }
        value={target}
        change={setTarget}
      />
      <Pick
        title={t("via")}
        value={via}
        selectionLabel={selection(via)}
        change={setVia}
        options={opts}
      />
      {!!error && <Label kind="error">{error}</Label>}
      <Row>
        <Action text={t("saveRule")} active on={submit} />
        <Action text={t("cancel")} on={done} />
      </Row>
    </Box>
  );
}
export function Routes({ config: c, update, id, port, udp, ssh }: Props) {
  const t = useText();
  const apply = useRpc(applyAgent);
  const [busy, setBusy] = useState(false),
    [status, report] = useState("");
  async function reload() {
    setConfirm("");
    setBusy(true);
    try {
      report(hostText(t, await apply({ agentId: id })));
    } catch {
      report(t("agentError"));
    } finally {
      setBusy(false);
    }
  }
  const [editing, edit] = useState<string | null>(null),
    [confirm, setConfirm] = useState("");
  const [target, setTarget] = useState("");
  const p = profile(c, id),
    on = enabled(c, id),
    fallback = p.fallback ?? c.fallback;
  const opts = c.gateways
    .filter((g) => allowed(c, id, g.id))
    .map((g) => ({ label: name(t, c, g.id), value: g.id }));
  function selection(value: string) {
    if (!opts.length) return t("none");
    if (value && !allowed(c, id, value))
      return name(t, c, value) + t("blocked");
    return undefined;
  }
  const inherit = (g: string): Choice[] => [
    {
      value: "",
      label:
        t("inherit") + name(t, c, g) + (!allowed(c, id, g) ? t("blocked") : ""),
    },
    ...opts,
  ];
  const rows = id ? p.rules : c.rules;
  const mine = (d: Config) => (d.agents[id] ??= blank());
  function change(fn: (list: Rule[]) => void) {
    return update((d) => fn(id ? mine(d).rules : d.rules));
  }
  function move(i: number, n: number) {
    void change((list) => {
      const [r] = list.splice(i, 1);
      list.splice(i + n, 0, r);
    });
  }
  function blocked(v: string) {
    return (
      !allowed(c, id, v) && (
        <Label kind="warn">
          {name(t, c, v)}
          {t("willDeny")}
        </Label>
      )
    );
  }
  const input = norm(target),
    valid = validTarget("host", input) || ipv4(input),
    result = decide(c, id, input);
  return (
    <Stack>
      <Box>
        {id ? (
          <Pick
            title={t("agentRouting")}
            options={[
              {
                label: c.enabled ? t("inheritOn") : t("inheritOff"),
                value: "",
              },
              { label: t("on"), value: "on" },
              { label: t("off"), value: "off" },
            ]}
            value={p.enabled === undefined ? "" : p.enabled ? "on" : "off"}
            change={(v) =>
              void update((d) => {
                if (v) mine(d).enabled = v === "on";
                else delete mine(d).enabled;
              })
            }
          />
        ) : (
          <Toggle
            title={t("enabledDefault")}
            detail={t("scopeNote")}
            value={c.enabled}
            change={(v) =>
              void update((d) => {
                d.enabled = v;
              })
            }
          />
        )}
        {id && (
          <Label kind={on && port ? "ok" : on || port ? "warn" : "hint"}>
            {on
              ? port
                ? t("allocatedPort") + port
                : t("waiting")
              : port
                ? t("stopped")
                : t("original")}
          </Label>
        )}
        <Label kind="hint">{t("routingNote")}</Label>
        {!!id &&
          (confirm === "apply" ? (
            <Stack>
              <Label kind="warn">{t("warning")}</Label>
              <Row>
                <Action text={t("confirmReload")} active on={reload} />
                <Action text={t("cancel")} on={() => setConfirm("")} />
              </Row>
            </Stack>
          ) : (
            <Action
              text={busy ? t("reloading") : t("reloadIdle")}
              disabled={busy}
              on={() => setConfirm("apply")}
            />
          ))}
        {!!status && <Label kind="hint">{status}</Label>}
        <Line />
        <Pick
          title={t("defaultRoute")}
          value={id ? (p.fallback ?? "") : fallback}
          selectionLabel={selection(id ? (p.fallback ?? "") : fallback)}
          options={id ? inherit(c.fallback) : opts}
          change={(v) =>
            void update((d) => {
              if (!id) d.fallback = v;
              else if (v) mine(d).fallback = v;
              else delete mine(d).fallback;
            })
          }
        />
        {blocked(fallback)}
      </Box>
      <Transports
        config={c}
        id={id}
        update={update}
        udp={udp}
        ssh={ssh}
        port={port}
      />
      <Row>
        <Grow>
          <Label kind="head">{id ? t("agentRules") : t("globalRules")}</Label>
        </Grow>
        <Action text={t("addRule")} on={() => edit("")} />
      </Row>
      <Label kind="hint">{t("order")}</Label>
      {editing !== null && (
        <RuleForm
          key={editing}
          initial={rows.find((r) => r.id === editing)}
          opts={opts}
          selection={selection}
          done={() => edit(null)}
          save={(item) =>
            change((list) => {
              if (!editing) list.push(item);
              else list[list.findIndex((r) => r.id === editing)] = item;
            })
          }
        />
      )}
      {!rows.length && editing === null && (
        <Label kind="hint">{id ? t("noAgentRules") : t("noRules")}</Label>
      )}
      {rows.map((r, i) => (
        <Box key={r.id}>
          <Row>
            <Grow>
              <Label kind="head">
                {i + 1}　{r.name}
              </Label>
              <Label kind="hint">
                {getTypes(t)[r.kind]} · {r.target}
              </Label>
            </Grow>
            <Action text={t("edit")} on={() => edit(r.id)} />
          </Row>
          <Pick
            title={t("via")}
            value={r.via}
            selectionLabel={selection(r.via)}
            options={opts}
            change={(v) =>
              void change((list) => {
                list[i].via = v;
              })
            }
          />
          {blocked(r.via)}
          <Row>
            {rows.length > 1 && (
              <>
                <Action text={t("up")} disabled={!i} on={() => move(i, -1)} />
                <Action
                  text={t("down")}
                  disabled={i === rows.length - 1}
                  on={() => move(i, 1)}
                />
              </>
            )}
            {confirm === r.id ? (
              <>
                <Action
                  danger
                  text={t("confirmDelete")}
                  on={() => {
                    void update((d) => {
                      if (id) mine(d).rules.splice(i, 1);
                      else {
                        d.rules.splice(i, 1);
                        for (const a of Object.values(d.agents))
                          delete a.overrides[r.id];
                      }
                    });
                    edit(null);
                    setConfirm("");
                  }}
                />
                <Action text={t("cancel")} on={() => setConfirm("")} />
              </>
            ) : (
              <Action text={t("delete")} danger on={() => setConfirm(r.id)} />
            )}
          </Row>
        </Box>
      ))}
      {!!id && c.rules.length > 0 && (
        <Box>
          <Label kind="head">{t("globalRules")}</Label>
          {c.rules.map((r) => (
            <Stack key={r.id} gap={4}>
              <Pick
                title={r.name}
                options={inherit(r.via)}
                selectionLabel={selection(p.overrides[r.id] ?? "")}
                value={p.overrides[r.id] ?? ""}
                change={(v) =>
                  void update((d) => {
                    if (v) mine(d).overrides[r.id] = v;
                    else delete mine(d).overrides[r.id];
                  })
                }
              />
              <Label kind="hint">
                {getTypes(t)[r.kind]} · {r.target}
              </Label>
              {blocked(p.overrides[r.id] ?? r.via)}
            </Stack>
          ))}
        </Box>
      )}
      <Box>
        <Label kind="head">{t("preview")}</Label>
        <Field
          title={t("input")}
          value={target}
          hint="api.example.com"
          change={setTarget}
        />
        {!!input &&
          (valid ? (
            <Stack gap={4}>
              <Label kind={result.blocked ? "warn" : "body"}>
                {result.fallback ? t("defaultRoute") : result.rule} →{" "}
                {name(t, c, result.via)}
                {result.blocked ? t("willBlock") : ""}
              </Label>
              {!on && <Label kind="hint">{t("previewOff")}</Label>}
            </Stack>
          ) : (
            <Label kind="warn">{t("invalidHost")}</Label>
          ))}
      </Box>
      {!!id &&
        (confirm === "reset" ? (
          <Box>
            <Label>{t("resetNote")}</Label>
            <Row>
              <Action
                text={t("confirmReset")}
                danger
                on={() => {
                  void update((d) => {
                    d.agents[id] = { ...blank(), denied: p.denied, udp: p.udp };
                  });
                  setConfirm("");
                  edit(null);
                }}
              />
              <Action text={t("cancel")} on={() => setConfirm("")} />
            </Row>
          </Box>
        ) : (
          <Action text={t("reset")} on={() => setConfirm("reset")} />
        ))}
    </Stack>
  );
}
function Transports({ config: c, id, update, udp, ssh, port }: Props) {
  const t = useText(),
    p = profile(c, id);
  const [editing, setEditing] = useState(false),
    [target, setTarget] = useState(""),
    [dest, setDest] = useState("");
  const rows = p.udp ?? [];
  const host = norm(target),
    number = Number(dest);
  const valid =
    (ipv4(host) || validTarget("host", host)) &&
    host.length <= 253 &&
    /^\d{1,5}$/.test(dest) &&
    number > 0 &&
    number <= 65535 &&
    !rows.some((x) => x.host === host && x.port === number);
  const mine = (d: Config) => (d.agents[id] ??= blank());
  const sshOn = p.ssh ?? c.ssh ?? false;
  return (
    <Box>
      {id ? (
        <Pick
          title={t("sshRoute")}
          value={p.ssh === undefined ? "" : p.ssh ? "on" : "off"}
          options={[
            { label: c.ssh ? t("inheritOn") : t("inheritOff"), value: "" },
            { label: t("on"), value: "on" },
            { label: t("off"), value: "off" },
          ]}
          change={(v) =>
            void update((d) => {
              if (v) mine(d).ssh = v === "on";
              else delete mine(d).ssh;
            })
          }
        />
      ) : (
        <Toggle
          title={t("sshRoute")}
          detail={t("scopeNote")}
          value={!!c.ssh}
          change={(v) =>
            void update((d) => {
              d.ssh = v;
            })
          }
        />
      )}
      <Label kind="hint">{t("sshHelp")}</Label>
      {id && ssh === "custom" && <Label kind="warn">{t("customGit")}</Label>}
      {id && (
        <Label kind={port && ssh && sshOn ? "ok" : "hint"}>
          {!enabled(c, id)
            ? t("sshPaused")
            : !!ssh !== sshOn
              ? t("waiting")
              : ssh
                ? t("sshReady")
                : t("off")}
        </Label>
      )}
      <Line />
      <Row>
        <Grow>
          <Label kind="head">{t("udpTitle")}</Label>
        </Grow>
        {!!id && !editing && (
          <Action
            text={t("addUdp")}
            disabled={rows.length >= 16}
            on={() => setEditing(true)}
          />
        )}
      </Row>
      <Label kind="hint">{id ? t("udpHelp") : t("udpScope")}</Label>
      {id &&
        rows.map(({ host, port }) => {
          const relay = udp?.find((x) => x.host === host && x.port === port);
          const local = relay?.local;
          const route = decide(c, id, host);
          const unavailable = route.blocked || route.g?.kind === "http";
          return (
            <Stack key={host + ":" + port} gap={4}>
              <Row>
                <Grow>
                  <Label>
                    {host}:{port} → {name(t, c, route.via)}
                  </Label>
                </Grow>
                <Action
                  text={t("delete")}
                  danger
                  on={() =>
                    void update((d) => {
                      mine(d).udp = rows.filter(
                        (x) => x.host !== host || x.port !== port,
                      );
                    })
                  }
                />
              </Row>
              <Label kind={unavailable ? "warn" : local ? "ok" : "hint"}>
                {unavailable
                  ? t("udpBlocked")
                  : local
                    ? t("udpLocal") + "127.0.0.1:" + local
                    : t("udpPending")}
              </Label>
              {!!relay?.dropped && (
                <Label kind="warn">
                  {t("udpDropped")}
                  {relay.dropped}
                </Label>
              )}
            </Stack>
          );
        })}
      {editing && (
        <Stack>
          <Field
            title={t("udpHost")}
            hint="service.example.test"
            value={target}
            change={setTarget}
          />
          <Field
            title={t("udpPort")}
            hint="1–65535"
            value={dest}
            change={setDest}
          />
          {target && dest && !valid ? (
            <Label kind="warn">{t("udpInvalid")}</Label>
          ) : null}
          <Row>
            <Action
              text={t("saveUdp")}
              active
              disabled={!valid}
              on={async () => {
                if (
                  valid &&
                  (await update((d) => {
                    mine(d).udp = [...rows, { host, port: number }];
                  }))
                ) {
                  setEditing(false);
                  setTarget("");
                  setDest("");
                }
              }}
            />
            <Action text={t("cancel")} on={() => setEditing(false)} />
          </Row>
        </Stack>
      )}
    </Box>
  );
}
