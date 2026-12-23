const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { buildSync } = require("esbuild");
const entry = path.resolve("scripts/preview.jsx");
const source = buildSync({
  entryPoints: [entry],
  bundle: true,
  platform: "browser",
  format: "iife",
  jsx: "automatic",
  write: false,
  define: { "process.env.NODE_ENV": '"production"' },
  alias: {
    "react-native": "react-native-web",
    "@getpaseo/plugin/client/ui": entry,
    "@getpaseo/plugin/client": entry,
    "@tanstack/react-query": entry,
  },
}).outputFiles[0].text;
async function capture() {
  const { findSvgIconProblem } =
    await import("../node_modules/@getpaseo/plugin/dist/icons.js");
  const executablePath = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch({ headless: true, executablePath });
  try {
    fs.mkdirSync("assets", { recursive: true });
    for (const locale of ["en", "zh-CN"]) {
      const page = await browser.newPage({
        viewport: { width: 780, height: 1024 },
        locale,
        colorScheme: "light",
        offline: true,
        deviceScaleFactor: 1.5,
      });
      page.setDefaultTimeout(4500);
      page.on("pageerror", (e) => console.error(e.message));
      await page.setContent(
        '<html lang="' +
          locale +
          '"><style>body{margin:0;background:#f6f8fb}</style><div id="app"></div></html>',
      );
      await page.addScriptTag({ content: source });
      const en = locale === "en";
      const press = (name) =>
        page.getByRole("button", { name, exact: true }).first().click();
      await page
        .getByText(en ? "Network Gateway" : "网络网关", { exact: true })
        .waitFor();
      async function save(name) {
        await page.evaluate(() => document.fonts.ready);
        if (en)
          assert.doesNotMatch(
            await page.locator("body").innerText(),
            /[\u4e00-\u9fff]/,
          );
        await page.locator("#app").screenshot({
          path: "assets/" + name + "-" + locale + ".png",
          animations: "disabled",
        });
      }
      await page.locator("img[data-map]").waitFor();
      const mapDrawing = async () =>
        decodeURIComponent(
          (await page.locator("img[data-map]").getAttribute("src")).split(
            ",",
          )[1],
        );
      const usageDrawing = await mapDrawing();
      assert.equal(findSvgIconProblem(usageDrawing), null);
      assert.equal(usageDrawing.match(/<path /g)?.length, 9);
      await save("overview");
      const first = page.getByRole("button", {
        name: en ? /^Check the API · / : /^检查服务接口 · /,
      });
      await first.click();
      assert.match(await mapDrawing(), /stroke-opacity="0.1"/);
      await page.getByText("Clash · 14.0 KB", { exact: true }).waitFor();
      await press(en ? "Clear selection" : "取消选择");
      await press(en ? "Gateways · API proxy" : "网关 · 接口代理");
      await page
        .getByText(en ? "Linked agents · 4" : "关联智能体 · 4", { exact: true })
        .waitFor();
      await press(en ? "Clear selection" : "取消选择");
      await press(en ? "Agents · Next" : "智能体 · 下一页");
      await page
        .getByText(en ? "Verify release" : "核对版本", { exact: true })
        .waitFor();
      await press(en ? "Agents · Previous" : "智能体 · 上一页");
      await press(en ? "Routes" : "分流配置");
      assert.match(await mapDrawing(), /stroke-dasharray/);
      await press(en ? "Usage" : "使用记录");
      await page.setViewportSize({ width: 360, height: 900 });
      await page.waitForFunction(
        () =>
          document.querySelector("img[data-map]")?.naturalWidth > 0 &&
          document.documentElement.scrollWidth <= innerWidth,
      );
      await page.setViewportSize({ width: 780, height: 1024 });
      await press(en ? "Search" : "查找");
      const workspace = en ? "Workspace · " : "工作区 · ";
      const docs = en ? "Docs site" : "文档站点";
      const all = en ? "All workspaces" : "全部工作区";
      await press(workspace + all);
      await press(docs);
      const cards = page.getByRole("button", {
        name: en ? "Configure" : "设置",
        exact: true,
      });
      assert.equal(await cards.count(), 1);
      await press(workspace + docs);
      await press(all);
      assert.equal(await cards.count(), 9);
      const input = page.getByRole("textbox", {
        name: en ? "Find an agent" : "查找 Agent",
      });
      await input.fill("sample/API");
      assert.equal(await cards.count(), 1);
      await input.fill("");
      await input.blur();
      await press(en ? "Language · Follow system" : "语言 · 跟随系统");
      await press(en ? "简体中文" : "English");
      await page
        .getByText(en ? "网络网关" : "Network Gateway", { exact: true })
        .waitFor();
      await press(en ? "语言 · 简体中文" : "Language · English");
      await press(en ? "跟随系统" : "Follow system");
      await page
        .getByText(en ? "Network Gateway" : "网络网关", { exact: true })
        .waitFor();
      await press(en ? "Configure" : "设置");
      await page
        .getByText(en ? "Agent routing" : "此 Agent 分流", { exact: true })
        .waitFor();
      await page.getByPlaceholder("api.example.com").fill("api.example.test");
      await page.getByText(/→/).waitFor();
      await page.getByPlaceholder("api.example.com").blur();
      await save("routing");
      await page.setViewportSize({ width: 360, height: 760 });
      const languageButton = page.getByRole("button", {
        name: en ? "Language · Follow system" : "语言 · 跟随系统",
        exact: true,
      });
      await languageButton.scrollIntoViewIfNeeded();
      const before = await languageButton.boundingBox();
      await languageButton.click();
      assert.deepEqual(await languageButton.boundingBox(), before);
      assert.equal(await languageButton.getAttribute("aria-expanded"), "true");
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await languageButton.click();
      assert.equal(await languageButton.getAttribute("aria-expanded"), "false");
      for (const tab of en
        ? ["Gateways", "Permissions", "Activity", "Overview"]
        : ["网关", "权限", "记录", "总览"]) {
        await press(tab);
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        if (en)
          assert.doesNotMatch(
            await page.locator("body").innerText(),
            /[\u4e00-\u9fff]/,
          );
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
capture().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
