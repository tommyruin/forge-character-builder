import { readFileSync, readdirSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PEN } from '../../icons/pen';
import Icon, { ICON_NAMES } from '../Icon';

describe('Icon registry', () => {
  it('covers every action the UI performs', () => {
    for (const name of [
      'add',
      'remove',
      'delete',
      'edit',
      'close',
      'info',
      'export',
      'import',
      'refresh',
      'randomize',
      'learn',
      'clear',
      'save',
      'chevron-down',
      'move-up',
      'move-down',
      'show',
      'hide',
      'check',
      'tick',
    ]) {
      expect(ICON_NAMES).toContain(name);
    }
  });

  it('draws every icon on one normalized grid', () => {
    for (const name of ICON_NAMES) {
      const markup = renderToStaticMarkup(<Icon name={name} />);
      expect(markup, name).toContain('viewBox="0 0 24 24"');
      // An inked outline: filled, then lined, both in the text colour.
      expect(markup, name).toContain('fill="currentColor"');
      expect(markup, name).toContain('stroke="currentColor"');
      expect(markup, name).toContain(`stroke-width="${PEN.line}"`);
      expect(markup, name).toMatch(/ d="M[-0-9.\sMLCZ]+"/);
      expect(markup, name).toContain('aria-hidden="true"');
      expect(markup, name).toContain('class="fcb-icon"');
    }
  });

  it('sizes through the class, not per-call width attributes', () => {
    const markup = renderToStaticMarkup(<Icon name="delete" />);
    expect(markup).not.toMatch(/\swidth=/);
    expect(markup).not.toMatch(/\sheight=/);
  });

  it('accepts extra classes for size variants', () => {
    const markup = renderToStaticMarkup(
      <Icon name="close" className="fcb-icon-sm" />,
    );
    expect(markup).toContain('class="fcb-icon fcb-icon-sm"');
  });

  it('is styled once in the stylesheet', () => {
    const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.fcb-icon\s*\{[^}]*width:/s);
  });
});

describe('icon duplication', () => {
  // The badge over a top-bar utility is the one drawing that isn't an icon:
  // at 10 px it needs plain lines.
  const DRAWS_ITS_OWN = ['UtilityBadge.jsx'];

  it('draws every icon through the registry', () => {
    const folder = new URL('../', import.meta.url);
    const holders = readdirSync(folder, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('.jsx') && !file.includes('__tests__'))
      .filter((file) => readFileSync(new URL(file, folder), 'utf8').includes('<svg'))
      .sort();
    expect(holders).toEqual(['Icon.jsx', ...DRAWS_ITS_OWN]);
  });

  it('leaves the pen to weight the strokes, with no stylesheet overrides', () => {
    for (const sheet of ['../../index.css', '../../workspace.css']) {
      const css = readFileSync(new URL(sheet, import.meta.url), 'utf8');
      expect(css, sheet).not.toMatch(/^\s*(?:fill|stroke[a-z-]*):/m);
    }
  });
});
