const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const pkg = require("../package.json");
const manifest = require("../paseo-plugin.json");
const lock = require("../package-lock.json");
const offline = !process.argv.includes("--source");
const dir = path.join(root, "release");
fs.mkdirSync(dir, { recursive: true });
const out = path.join(
  fs.mkdtempSync(path.join(dir, offline ? "offline-" : "source-")),
  pkg.name,
);
fs.mkdirSync(out);
function copy(relative) {
  fs.cpSync(path.join(root, relative), path.join(out, relative), {
    recursive: true,
    errorOnExist: true,
    force: false,
    filter: (p) => {
      if (fs.lstatSync(p).isSymbolicLink())
        throw Error("Unexpected link: " + p);
      return true;
    },
  });
}
if (pkg.name !== manifest.id || pkg.version !== lock.packages[""].version)
  throw Error("Inconsistent package identity");
const files = [
  "index.client.tsx",
  "index.server.ts",
  "client/gateways.tsx",
  "client/graph.ts",
  "client/overview.tsx",
  "client/messages.ts",
  "client/rules.tsx",
  "client/ui.tsx",
  "server/connect.ts",
  "server/discovery.ts",
  "server/proxy.ts",
  "server/ssh.ts",
  "server/udp.ts",
  "shared/contracts.ts",
  "shared/discovery.ts",
  "shared/routing.ts",
  "OVERVIEW.md",
  "OVERVIEW.zh-CN.md",
  "README.md",
  "package-lock.json",
  "package.json",
  ...manifest.media,
  ...manifest.translations["zh-CN"].media,
];
if (!offline)
  files.push(
    ".gitignore",
    "tsconfig.json",
    "scripts/package.cjs",
    "scripts/screenshots.cjs",
    "scripts/preview.jsx",
    "tests/client.test.ts",
    "tests/graph.test.ts",
    "tests/router.test.ts",
    "tests/transports.test.ts",
    "tests/discovery.test.ts",
    "tests/release.test.ts",
    "paseo-plugin.json",
  );
files.forEach(copy);
if (offline) {
  const { build, ...local } = manifest;
  fs.writeFileSync(
    path.join(out, "paseo-plugin.json"),
    JSON.stringify(local, null, 2) + "\n",
  );
  for (const [dir, meta] of Object.entries(lock.packages)) {
    if (!dir || meta.dev) continue;
    if (!/^node_modules\/(socks|smart-buffer|ip-address)$/.test(dir))
      throw Error("Review unexpected runtime dependency: " + dir);
    const actual = require(path.join(root, dir, "package.json"));
    if (
      actual.version !== meta.version ||
      actual.name !== path.basename(dir) ||
      !meta.integrity
    )
      throw Error("Unverified package: " + dir);
    copy(dir);
  }
}
console.log(out);
