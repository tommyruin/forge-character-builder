import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SelectionRuleCard from '../SelectionRuleCard';

const source = readFileSync(
  new URL('../SelectionRuleCard.jsx', import.meta.url),
  'utf8',
);

const collapsedCard = (picked) =>
  renderToStaticMarkup(createElement(SelectionRuleCard, {
    characterId: 'test-character',
    rule: {
      identifier: 'test-rule',
      name: 'Test choice',
      type: 'Background',
      requiredLevel: 1,
      selectionCount: 1,
      hasSelection: true,
      selectedElementIds: ['ID_OPTION_ONE'],
      ...picked,
    },
    onSelect: () => {},
    onInspect: () => {},
  }));

// A completed pick must be inspectable from the collapsed card itself — without
// re-opening the option grid and re-finding the element in the selector.
describe('SelectionRuleCard selected-element info buttons', () => {
  it('offers an inspect control beside the collapsed single-pick summary', () => {
    expect(collapsedCard({ selectedElementNames: ['Option one'] })).toContain('aria-label="About Option one"');
  });

  it('offers none for a pick whose content is missing', () => {
    expect(collapsedCard({ selectedElementNames: [null], wasInvalidated: true })).not.toContain('Read description');
  });

  it('offers an inspect control on each filled multi-pick slot', () => {
    expect(source).toMatch(
      /filledId &&[\s\S]{0,400}SelectedElementInfoButton[\s\S]{0,200}elementId=\{filledId\}/,
    );
  });

  it('uses a nested-button-safe control that does not toggle the card', () => {
    // The card trigger is a real <button>; the info control must be a
    // role="button" span and swallow the click so the card does not toggle.
    expect(source).toMatch(
      /SelectedElementInfoButton\(\{[\s\S]{0,900}role="button"/,
    );
    expect(source).toMatch(
      /SelectedElementInfoButton\(\{[\s\S]{0,1200}stopPropagation/,
    );
  });
});
