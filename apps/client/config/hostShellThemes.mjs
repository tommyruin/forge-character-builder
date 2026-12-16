/**
 * The host shell's theme list, written into index.html.
 *
 * index.html applies the stored theme in an inline, synchronous script before
 * any module loads, so it cannot import the shell. Instead the build reads the
 * shell directory's JSX-free `theme.js` and replaces the `__FCB_THEMES__`
 * placeholder with its AVAILABLE_THEMES, so the pre-boot check always accepts
 * exactly the themes the shell offers.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const THEMES_PLACEHOLDER = "__FCB_THEMES__";

/** Imports `<shellDir>/theme.js`; fails with a clear message when it is missing or malformed. */
export async function loadHostShellTheme(shellDir) {
  const file = join(shellDir, "theme.js");
  if (!existsSync(file)) {
    throw new Error(`The host shell must contain a theme.js exporting AVAILABLE_THEMES and DEFAULT_THEME: ${file}`);
  }
  const { AVAILABLE_THEMES, DEFAULT_THEME } = await import(pathToFileURL(file).href);
  if (!Array.isArray(AVAILABLE_THEMES) || !AVAILABLE_THEMES.length || !AVAILABLE_THEMES.every((t) => typeof t === "string" && t)) {
    throw new Error(`${file} must export AVAILABLE_THEMES as a non-empty array of theme names`);
  }
  if (!AVAILABLE_THEMES.includes(DEFAULT_THEME)) {
    throw new Error(`${file} must export a DEFAULT_THEME listed in AVAILABLE_THEMES`);
  }
  return { AVAILABLE_THEMES: [...AVAILABLE_THEMES], DEFAULT_THEME };
}

/** Replaces every theme-list placeholder in the page; a page without one is an error. */
export function injectThemeList(html, themes) {
  if (!html.includes(THEMES_PLACEHOLDER)) {
    throw new Error(`index.html has no ${THEMES_PLACEHOLDER} placeholder for the host shell's theme list`);
  }
  return html.replaceAll(THEMES_PLACEHOLDER, JSON.stringify(themes));
}

export function hostShellThemesPlugin(themes) {
  return {
    name: "host-shell-themes",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => injectThemeList(html, themes),
    },
  };
}
