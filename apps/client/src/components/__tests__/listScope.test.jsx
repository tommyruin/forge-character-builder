import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ListScope from '../ListScope';

const items = [
  { key: 'one', label: 'Spellbook', detail: '3 of 6' },
  { key: 'two', label: 'Spellbook', detail: '0 of 2 · level 2' },
];

const render = (options, showSingle = false) => renderToStaticMarkup(
  <ListScope label="Spell choice" items={options} value="two" onChange={() => {}} showSingle={showSingle} />,
);

describe('ListScope', () => {
  it('omits the filter for an empty list or one option', () => {
    expect(render([])).toBe('');
    expect(render([], true)).toBe('');
    expect(render(items.slice(1))).toBe('');
  });

  it('can keep the only choice visible as text without an interactive control', () => {
    const markup = render(items.slice(1), true);
    expect(markup).toContain('Spellbook');
    expect(markup).not.toContain('<select');
    expect(markup).not.toContain('<button');
  });

  it('distinguishes choices with the same name and marks the active option', () => {
    const markup = render(items);
    expect(markup).toContain('aria-label="Spell choice"');
    expect(markup).toContain('Spellbook — 3 of 6');
    expect(markup).toMatch(/<option [^>]*selected[^>]*>Spellbook — 0 of 2 · level 2<\/option>/);
  });
});
