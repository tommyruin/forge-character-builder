import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
const sharedCss = readFileSync(
  new URL('../../shell/default/styles.css', import.meta.url),
  'utf8',
);

/** The classes of every native menu in the client, with the file it is in. */
function nativeMenus() {
  const source = new URL('../../', import.meta.url);
  return readdirSync(source, { recursive: true })
    .filter((file) => file.endsWith('.jsx') && !file.includes('__tests__'))
    .flatMap((file) =>
      readFileSync(new URL(file, source), 'utf8').split(/<select\s/).slice(1).map((rest) => {
        const [opening] = rest.split(/<option|<\/select>/);
        const [, plain, template] = /className=(?:"([^"]*)"|\{`([^`]*)`)/.exec(opening) ?? [];
        return { file, classes: (plain ?? template ?? '').split(/\s+/) };
      }),
    );
}

describe('visual defect layout contracts', () => {
  // The browser's own arrow ignores the padding, so it ends up on the border.
  it('draws the arrow of every native menu inside its box', () => {
    const rule = /:root select:is\(([^)]*)\)\s*\{[^}]*padding-right:[^}]*appearance:\s*none;[^}]*background-image:/s.exec(css);
    const covered = rule?.[1].split(',').map((name) => name.trim().slice(1)) ?? [];
    const menus = nativeMenus();
    expect(menus.length).toBeGreaterThan(25);
    expect(menus.filter(({ classes }) => !classes.some((name) => covered.includes(name)))).toEqual([]);
  });

  it('keeps mobile choice text flexible and completion controls fully visible', () => {
    expect(css).toMatch(
      /\.fcb-rule-trigger-main\s*\{[^}]*min-width:\s*0;[^}]*flex:\s*1 1 auto;/s
    );
    expect(css).toMatch(
      /\.fcb-rule-trigger-actions\s*\{[^}]*flex:\s*0 0 auto;/s
    );
    expect(css).toMatch(/\.fcb-status-badge\s*\{[^}]*flex:\s*0 0 auto;/s);
    expect(css).toMatch(
      /@media \(max-width:\s*820px\)[\s\S]*?\.fcb-rule-selected\s*\{[^}]*overflow-wrap:\s*anywhere;[^}]*white-space:\s*normal;/s
    );
    expect(css).toMatch(
      /\.fcb-rule-slot-label\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere;/s
    );
  });

  it('wraps information metadata instead of clipping it', () => {
    expect(css).toMatch(/\.fcb-meta-pill\s*\{[^}]*max-width:\s*100%;/s);
    expect(css).toMatch(
      /\.fcb-meta-pill strong\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere;/s
    );
  });

  it('uses the larger shared cap and centres the desktop footer', () => {
    // The cap is the shell's page column, so the builder and its host agree.
    expect(css).toContain('--fcb-content-width: min(var(--dmf-page-max-width), 100%);');
    expect(sharedCss).toContain('--dmf-page-max-width: 3200px;');
    expect(css).toMatch(
      /@media \(min-width:\s*821px\)[\s\S]*?\.fcb-app-shell--library \.fcb-public-footer\s*\{[^}]*margin-inline:\s*auto;/s
    );
  });
});
