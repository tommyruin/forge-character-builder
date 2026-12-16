import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../../index.css", import.meta.url), "utf8");
const defaultShellCss = readFileSync(new URL("../default/styles.css", import.meta.url), "utf8");

function rule(selector) {
  // The last match: a selector can also head a grouped rule earlier on.
  const start = css.lastIndexOf(`\n${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("}", start));
}

// Optional host tokens the menus read, and the builder token each falls back to.
const MENU_TOKENS = {
  "--fcb-menu-border": ["--dmf-surface-border", "--fcb-border"],
  "--fcb-menu-radius": ["--dmf-panel-radius", "--fcb-radius"],
  "--fcb-menu-item-height": ["--dmf-control-height-compact", "32px"],
  "--fcb-menu-font": ["--dmf-font-ui", "--dmf-font-body"],
  "--fcb-menu-focus-ring": ["--dmf-focus-ring", "--fcb-primary"],
  "--fcb-menu-selected-text": ["--dmf-primary-text", "--fcb-selected-text"],
  "--fcb-menu-divider": ["--dmf-surface-border", "--fcb-border-soft"],
  "--fcb-menu-switch-border": ["--dmf-border-strong", "--fcb-border"],
};

describe("top-bar menu tokens", () => {
  it("reads each optional host token with a fallback to the builder's own", () => {
    for (const [token, [host, fallback]] of Object.entries(MENU_TOKENS)) {
      const escaped = (value) => value.replace(/[-]/g, "\\-");
      expect(css, token).toMatch(new RegExp(`${token}:\\s*var\\(${escaped(host)},\\s*(var\\()?${escaped(fallback)}`));
    }
  });

  it("leaves the optional tokens out of the default shell, so it keeps the builder's look", () => {
    for (const [host] of Object.values(MENU_TOKENS)) {
      if (host === "--dmf-font-ui") continue;
      expect(defaultShellCss, host).not.toContain(`${host}:`);
    }
  });

  it("styles the menu, its items and divider from those tokens", () => {
    expect(rule(".fcb-topbar-menu")).toMatch(/border: 1px solid var\(--fcb-menu-border\)/);
    expect(rule(".fcb-topbar-menu")).toMatch(/border-radius: var\(--fcb-menu-radius\)/);
    expect(rule(".fcb-topbar-menu-item")).toMatch(/min-height: var\(--fcb-menu-item-height\)/);
    expect(rule(".fcb-topbar-menu-item")).toMatch(/font-family: var\(--fcb-menu-font\)/);
    expect(rule(".fcb-topbar-menu-item:focus-visible")).toMatch(/var\(--fcb-menu-focus-ring\)/);
    expect(rule('.fcb-topbar-menu-item[aria-checked="true"]')).toMatch(/var\(--fcb-menu-selected-text\)/);
    expect(rule(".fcb-topbar-menu-divider")).toMatch(/var\(--fcb-menu-divider\)/);
    expect(rule(".fcb-switch.fcb-menu-switch")).toMatch(/var\(--fcb-menu-switch-border\)/);
  });
});
