import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
const shellCss = readFileSync(new URL('../../shell/default/styles.css', import.meta.url), 'utf8');

function ruleBody(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}[^{)]*\\{([^}]*)\\}`, 's'));
  return match ? match[1] : null;
}

// A button filled with --fcb-surface, the same colour as the panel behind it,
// reads as plain text with a hairline; controls need their own raised surface.
describe('button contrast', () => {
  it('defines a raised control surface distinct from the panel surface', () => {
    for (const token of [
      '--fcb-control',
      '--fcb-control-hover',
      '--fcb-control-border',
    ]) {
      expect(css, token).toMatch(new RegExp(`${token}:\\s*[^;]+;`));
    }
    // Controls take the theme's own raised surface, and every theme makes that
    // a different colour from the panel's.
    expect(css).toMatch(/--fcb-control:\s*var\(--dmf-surface-strong\);/);
    expect(css).toMatch(/--fcb-surface:\s*var\(--dmf-surface\);/);
    const themes = shellCss.split(':root').slice(1).filter((block) => block.includes('--dmf-surface:'));
    expect(themes).toHaveLength(3);
    for (const block of themes) {
      const value = (token) => block.match(new RegExp(`${token}: ([^;]+);`))[1];
      expect(value('--dmf-surface-strong')).not.toBe(value('--dmf-surface'));
    }
  });

  it('fills buttons with the control surface, not the panel surface', () => {
    const body = ruleBody('.fcb-button,\n.fcb-icon-button');
    expect(body).not.toBeNull();
    expect(body).toContain('background: var(--fcb-control)');
    expect(body).toContain('border: 1px solid var(--fcb-control-border)');
    expect(body).not.toContain('var(--fcb-surface) 94%');
  });

  it('gives the header utilities the same control surface', () => {
    // Sync, theme and support sat on transparent backgrounds beside three
    // filled buttons, so they read as bare glyphs rather than controls.
    const body = ruleBody('.fcb-topbar-utility');
    expect(body).not.toBeNull();
    expect(body).toContain('background: var(--fcb-control)');
    expect(body).toContain('border: 1px solid var(--fcb-control-border)');
    expect(body).not.toContain('background: transparent');
    // Same shape as every other icon button, not a pill.
    expect(body).toContain('border-radius: var(--fcb-radius)');
    expect(body).not.toContain('border-radius: 999px');
  });

  it('keeps a visible hover step', () => {
    const body = ruleBody('.fcb-button:hover,\n.fcb-icon-button:hover');
    expect(body).not.toBeNull();
    expect(body).toContain('var(--fcb-control-hover)');
  });
});
