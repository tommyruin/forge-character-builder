import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { THEMES_PLACEHOLDER, hostShellThemesPlugin, injectThemeList, loadHostShellTheme } from "./hostShellThemes.mjs";

const DEFAULT_SHELL = fileURLToPath(new URL("../src/shell/default/", import.meta.url));
const INDEX_HTML = readFileSync(fileURLToPath(new URL("../index.html", import.meta.url)), "utf8");

/** The pre-boot script's array literal, as the transformed page carries it. */
function preBootThemeList(html) {
  const match = html.match(/dataset\.theme = (\[[^\]]*\])\.includes\(theme\)/);
  return match ? JSON.parse(match[1]) : null;
}

describe("host shell theme list", () => {
  const dirs = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function shellDir(themeSource) {
    const dir = await mkdtemp(join(tmpdir(), "fcb-shell-"));
    dirs.push(dir);
    if (themeSource !== undefined) await writeFile(join(dir, "theme.js"), themeSource);
    return dir;
  }

  it("index.html keeps no literal theme list, only the placeholder", () => {
    expect(INDEX_HTML).toContain(THEMES_PLACEHOLDER);
    expect(INDEX_HTML).not.toMatch(/\[\s*['"]dark['"]/);
  });

  it("writes the default shell's list into the pre-boot script", async () => {
    const theme = await loadHostShellTheme(DEFAULT_SHELL);
    const { AVAILABLE_THEMES } = await import("../src/shell/default/theme.js");
    expect(theme.AVAILABLE_THEMES).toEqual(AVAILABLE_THEMES);
    const html = hostShellThemesPlugin(theme.AVAILABLE_THEMES).transformIndexHtml.handler(INDEX_HTML);
    expect(html).not.toContain(THEMES_PLACEHOLDER);
    expect(preBootThemeList(html)).toEqual(AVAILABLE_THEMES);
  });

  it("writes a host shell's own list", async () => {
    const dir = await shellDir('export const AVAILABLE_THEMES = ["dusk", "dawn"];\nexport const DEFAULT_THEME = "dawn";\n');
    const theme = await loadHostShellTheme(dir);
    expect(theme).toEqual({ AVAILABLE_THEMES: ["dusk", "dawn"], DEFAULT_THEME: "dawn" });
    expect(preBootThemeList(injectThemeList(INDEX_HTML, theme.AVAILABLE_THEMES))).toEqual(["dusk", "dawn"]);
  });

  it("fails the build when the shell has no theme.js", async () => {
    const dir = await shellDir();
    await expect(loadHostShellTheme(dir)).rejects.toThrow(/must contain a theme\.js/);
  });

  it("rejects a malformed theme.js", async () => {
    const empty = await shellDir("export const AVAILABLE_THEMES = [];\nexport const DEFAULT_THEME = 'dark';\n");
    await expect(loadHostShellTheme(empty)).rejects.toThrow(/non-empty array/);
    const unlisted = await shellDir("export const AVAILABLE_THEMES = ['dark'];\nexport const DEFAULT_THEME = 'retro';\n");
    await expect(loadHostShellTheme(unlisted)).rejects.toThrow(/DEFAULT_THEME listed/);
  });

  it("refuses a page without the placeholder", () => {
    expect(() => injectThemeList("<html></html>", ["dark"])).toThrow(/placeholder/);
  });
});
