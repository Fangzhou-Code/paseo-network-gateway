import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (path: string) => readFileSync(path, "utf8");
const json = (path: string) => JSON.parse(read(path));
const manifest = json("paseo-plugin.json");
const pkg = json("package.json");
const lock = json("package-lock.json");
test("目录默认英文、简体中文内容和截图完整，概览不含安装命令", () => {
  assert.equal(manifest.name, "Network Gateway");
  assert.equal(manifest.description, pkg.description);
  for (const [tag, entry] of [
    ["en", manifest],
    ["zh-CN", manifest.translations["zh-CN"]],
  ] as const) {
    const overview = read(tag === "en" ? "OVERVIEW.md" : "OVERVIEW.zh-CN.md");
    assert.doesNotMatch(overview, /paseo plugin add|npm (?:install|i)\b/i);
    assert.match(overview, /NO_PROXY/);
    assert.match(overview, /0\.22\.1/);
    assert.ok(entry.description && entry.media.length >= 1);
    for (const asset of entry.media) {
      assert.match(asset, /^assets\/[a-zA-Z-]+\.png$/);
      assert.ok(asset.endsWith("-" + tag + ".png"));
      const data = readFileSync(asset);
      assert.equal(data.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.ok(data.readUInt32BE(16) >= 600 && data.readUInt32BE(20) >= 400);
    }
  }
});
test("Git 安装只加载锁定的运行依赖，保留本地发布保护", () => {
  assert.equal(pkg.private, true);
  assert.equal(manifest.id, pkg.name);
  assert.equal(pkg.version, lock.packages[""].version);
  assert.deepEqual(manifest.build, [
    ["npm", "ci", "--omit=dev", "--ignore-scripts"],
  ]);
  for (const name of ["dependencies", "devDependencies"])
    assert.deepEqual(pkg[name], lock.packages[""][name]);
  const runtime = Object.keys(lock.packages).filter(
    (k) => k && !lock.packages[k].dev,
  );
  assert.deepEqual(runtime.sort(), [
    "node_modules/ip-address",
    "node_modules/smart-buffer",
    "node_modules/socks",
  ]);
  for (const key of runtime) {
    const p = lock.packages[key];
    assert.match(p.resolved, /^https:\/\/registry\.npmjs\.org\//);
    assert.match(p.integrity, /^sha512-/);
    assert.ok(!p.hasInstallScript);
  }
});
