import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { z } from "zod";
import { interfaces } from "./connect";
import { endpoint, isLoopback } from "../shared/routing";
import { report, type Report, type Resource } from "../shared/discovery";

// Only serialise local names, forwarding modes and listener endpoints.
// Never pass client-supplied parameters to the shell or return SSH command lines.
const windowsQuery = String.raw`
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$partial=@()
$adapters=@()
try {
 $adapters=@([Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | ForEach-Object {
  if ($_.NetworkInterfaceType -in 'Ppp','Tunnel' -or ($_.Name+' '+$_.Description) -match 'VPN|WireGuard|Tailscale|ZeroTier|Wintun|MotionPro|Array Networks|Sangfor|EasyConnect|Clash|Meta Tunnel|OpenConnect|Fortinet|AnyConnect') {
   [pscustomobject]@{name=$_.Name;description=$_.Description;up=($_.OperationalStatus -eq 'Up')}
  }
 })
} catch {$partial+='vpn'}
$proxy=@()
try {
 $reg=Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
 if($reg.ProxyEnable -eq 1) {
  $proxy=@($reg.ProxyServer -split ';' | Where-Object {$_ -match '^(?:(?:http|https|socks)=)?(?:127\.[0-9.]+|localhost|\[::1\]):\d{1,5}$'})
 }
} catch {$partial+='proxy'}
$listeners=@()
try {
 $apps=@{}
 Get-Process -Name ssh,verge-mihomo,mihomo,clash,clash-meta,clash-win64,privoxy,ss-local,sslocal,sing-box,xray,v2ray -ErrorAction SilentlyContinue | ForEach-Object {$apps[$_.Id]=$_.ProcessName}
 $ssh=@{}
 if($apps.Values -contains 'ssh'){
  try {
   Get-CimInstance -ClassName Win32_Process -Filter "Name='ssh.exe'" -Property ProcessId,CommandLine | ForEach-Object {
    $ssh[[int]$_.ProcessId]=$_.CommandLine
   }
  } catch {$partial+='ssh'}
 }
 $listeners=@(Get-NetTCPConnection -State Listen | ForEach-Object {
  $app=$apps[[int]$_.OwningProcess]
  $addr=$_.LocalAddress
  $p=$_.LocalPort
  if($addr -eq '0.0.0.0'){$addr='127.0.0.1'}
  if($addr -eq '::'){$addr='::1'}
  if($addr -notmatch '^(127\.|::1$)'){return}
  if(!$app -and !($proxy -match (':'+$p+'$'))){return}
  $mode='unknown'
  if($app -eq 'ssh'){
   $cmd=$ssh[[int]$_.OwningProcess]
   $bind='(?:(?:\*|localhost|127\.[0-9.]+|\[::1\])?:)?'
   $local='(?:^|\s)(?:-[46AaCfGgKkMNnqsTtVvXxYy]*L\s*|-o\s*"?LocalForward[= ]+)"?'+$bind+$p+'(?::|\s+)'
   $dynamic='(?:^|\s)(?:-[46AaCfGgKkMNnqsTtVvXxYy]*D\s*|-o\s*"?DynamicForward[= ]+)"?'+$bind+$p+'"?(?=\s|$)'
   if($cmd -cmatch $local){$mode='local'}
   elseif($cmd -cmatch $dynamic){$mode='dynamic'}
  }
  [pscustomobject]@{app=[string]$app;address=$addr;port=[int]$p;mode=$mode}
 })
} catch {$partial+='listeners'}
[pscustomobject]@{adapters=$adapters;proxy=$proxy;listeners=$listeners;partial=$partial} | ConvertTo-Json -Compress -Depth 4
`;
const inventory = z.object({
  adapters: z.array(
    z.object({ name: z.string(), description: z.string(), up: z.boolean() }),
  ),
  proxy: z.array(z.string()),
  listeners: z.array(
    z.object({
      app: z.string(),
      address: z.string(),
      port: z.number().int().positive().max(65535),
      mode: z.enum(["dynamic", "local", "unknown"]),
    }),
  ),
  partial: z.array(z.string()),
});
export type Inventory = z.infer<typeof inventory>;
const issues: Record<string, string> = {
  vpn: "VPN 网卡信息不完整",
  proxy: "无法读取系统代理设置",
  ssh: "无法确认部分 SSH 转发类型",
  listeners: "未取得本机监听状态",
  platform: "当前平台仅支持按网卡名称发现 VPN",
  windows: "Windows 本机查询失败，暂时只显示可识别的网卡",
};
const knownVPN =
  /vpn|wireguard|tailscale|zerotier|easyconnect|wintun|^tun\d*$|^meta$|clash/i;
const motionPro = /Array Networks|MotionPro/i;
function isMotionPro({ name, description }: Inventory["adapters"][number]) {
  return motionPro.test(name) || motionPro.test(description);
}

export function collect(
  raw: Inventory,
  devices: string[],
  ignored: number[] = [],
): Report {
  const items: Resource[] = [],
    seen = new Set<string>();
  const adapters = [...raw.adapters];
  for (const name of devices) {
    if (
      (knownVPN.test(name) || motionPro.test(name)) &&
      !adapters.some((a) => a.name === name)
    )
      adapters.push({ name, description: "", up: true });
  }
  // Windows allows renaming a connection without changing its driver description.
  const hasActiveMotionPro = adapters.some((a) => a.up && isMotionPro(a));
  for (const adapter of adapters) {
    const { name: device, description, up } = adapter;
    const isArrayAdapter = isMotionPro(adapter);
    if (!up && isArrayAdapter && hasActiveMotionPro) continue;
    const label = device + " " + description;
    const virtual =
      /^Meta$|^Clash$/i.test(device) || /Meta Tunnel|Clash/i.test(description);
    items.push({
      kind: "vpn",
      device,
      online: up && devices.includes(device),
      virtual,
      name: isArrayAdapter
        ? "MotionPro"
        : virtual
          ? "Clash 虚拟网卡"
          : /sangfor|easyconnect/i.test(label)
            ? "深信服 VPN"
            : device,
    });
  }
  const systemProxies = new Map<string, "http" | "socks5">();
  for (const proxy of raw.proxy) {
    const m =
      /^(?:(http|https|socks)=)?(localhost|127\.[\d.]+|\[::1\]):(\d{1,5})$/i.exec(
        proxy,
      );
    if (!m) continue;
    const address =
      m[2].toLowerCase() === "localhost"
        ? "127.0.0.1"
        : m[2].replace(/[\[\]]/g, "");
    if (isLoopback(address))
      systemProxies.set(
        endpoint(address, +m[3]),
        m[1]?.toLowerCase() === "socks" ? "socks5" : "http",
      );
  }
  for (const { app, address, port, mode } of raw.listeners) {
    const key = endpoint(address, port);
    if (!isLoopback(address) || ignored.includes(port) || seen.has(key))
      continue;
    seen.add(key);
    if (/^ssh$/i.test(app)) {
      items.push({
        kind: mode,
        name:
          mode === "dynamic"
            ? "SSH 动态代理"
            : mode === "local"
              ? "SSH 固定转发"
              : "SSH 转发",
        address,
        port,
        ...(mode === "dynamic" ? { protocol: "socks5" as const } : {}),
      });
      continue;
    }
    const clash = /^(verge-mihomo|mihomo|clash|clash-meta|clash-win64)$/i.test(
      app,
    );
    const protocol =
      systemProxies.get(key) ??
      (/^privoxy$/i.test(app)
        ? "http"
        : /^ss-?local$/i.test(app)
          ? "socks5"
          : undefined);
    // Without an explicit system proxy, a core can also be listening for management.
    // Never infer a proxy protocol solely from a port number.
    if (!protocol && !clash && !/^(sing-box|xray|v2ray)$/i.test(app)) continue;
    items.push({
      kind: "proxy",
      name: clash ? "Clash" : app || "系统代理",
      address,
      port,
      protocol,
    });
  }
  const rank = (x: Resource) =>
    x.kind === "vpn"
      ? x.virtual
        ? 4
        : x.online
          ? 0
          : 5
      : x.kind === "proxy"
        ? 1
        : 2;
  items.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  return report.parse({
    at: Date.now(),
    items,
    warnings: raw.partial.map((k) => issues[k] ?? "部分资源未能读取"),
  });
}

export async function discover(ignored: number[]): Promise<Report> {
  const devices = [...interfaces().keys()];
  if (process.platform === "win32") {
    try {
      const exe = join(
        process.env.SystemRoot ?? "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      );
      const { stdout } = await promisify(execFile)(
        exe,
        ["-NoProfile", "-NonInteractive", "-Command", windowsQuery],
        {
          windowsHide: true,
          timeout: 10000,
          maxBuffer: 256 * 1024,
          encoding: "utf8",
        },
      );
      return collect(
        inventory.parse(JSON.parse(stdout.trim())),
        devices,
        ignored,
      );
    } catch {
      /* Do not log command lines, PowerShell output or machine details. */
    }
  }
  return collect(
    {
      adapters: [],
      listeners: [],
      proxy: [],
      partial: [process.platform === "win32" ? "windows" : "platform"],
    },
    devices,
  );
}

export function discoveryCache(load: () => Promise<Report>) {
  let last: Report | undefined, pending: Promise<Report> | undefined;
  return (refresh = false) => {
    if (pending) return pending;
    if (last && Date.now() - last.at < (refresh ? 2000 : 20000))
      return Promise.resolve(last);
    pending = load()
      .then((data) => (last = data))
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
}
