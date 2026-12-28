import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import SelectionRuleCard from '../SelectionRuleCard';

const baseRule = {
  identifier: 'test-rule',
  name: 'Test choice',
  type: 'Background',
  requiredLevel: 1,
  isOptional: false,
  selectionCount: 1,
  hasSelection: false,
  selectedElementIds: [null],
  selectedElementNames: [null],
  wasInvalidated: false,
};

function renderRule(
  overrides = {},
  componentProps = {},
) {
  return renderToStaticMarkup(
    <SelectionRuleCard
      characterId="test-character"
      rule={{ ...baseRule, ...overrides }}
      disabled={false}
      onSelect={vi.fn()}
      onInspect={vi.fn()}
      sectionLabel="Background"
      {...componentProps}
    />,
  );
}

describe('SelectionRuleCard incomplete notifications', () => {
  it('does not show an incomplete badge for a blank optional choice', () => {
    const markup = renderRule({ isOptional: true });

    expect(markup).toContain('Optional');
    expect(markup).not.toContain('fcb-status-needed');
    expect(markup).not.toContain('>Choose<');
  });

  it('keeps a required no-options card visible without an incomplete badge', () => {
    const markup = renderRule({ hasAvailableOptions: false });

    expect(markup).toContain('Test choice');
    expect(markup).not.toContain('fcb-status-needed');
    expect(markup).not.toContain('>Choose<');
  });

  it('does not show incomplete progress for a partially filled optional multi-choice', () => {
    const markup = renderRule({
      isOptional: true,
      selectionCount: 2,
      hasSelection: true,
      selectedElementIds: ['ID_OPTION_ONE', null],
      selectedElementNames: ['Option one', null],
    });

    expect(markup).toContain('Optional');
    expect(markup).not.toContain('fcb-status-needed');
    expect(markup).not.toContain('1/2 selected');
  });

  it.each(['Personality Trait', 'Ideal', 'Bond', 'Flaw'])(
    'does not show an incomplete reminder for blank Other choice: %s',
    (name) => {
      const markup = renderRule(
        { name, type: name }, { sectionKey: 'other', sectionLabel: 'Other' },
      );

      expect(markup).not.toContain('Optional');
      expect(markup).not.toContain('fcb-status-needed');
      expect(markup).not.toContain('>Choose<');
    },
  );

  it('keeps required incomplete reminders visible', () => {
    const markup = renderRule();

    expect(markup).toContain('fcb-status-needed');
    expect(markup).toContain('>Choose<');
  });

  it('keeps a required reminder outside the Other section', () => {
    const markup = renderRule(
      { name: 'Personality Trait', type: 'Personality Trait' }, { sectionKey: 'background', sectionLabel: 'Background' },
    );

    expect(markup).toContain('fcb-status-needed');
    expect(markup).toContain('>Choose<');
  });

  it('keeps completion feedback for a fully filled optional choice', () => {
    const markup = renderRule({
      isOptional: true,
      hasSelection: true,
      selectedElementIds: ['ID_OPTION_ONE'],
      selectedElementNames: ['Option one'],
    });

    expect(markup).toContain('fcb-status-complete');
    expect(markup).toContain('aria-label="Selected"');
  });

  it('exposes a clear action for a filled single-pick rule', () => {
    const markup = renderRule(
      {
        hasSelection: true,
        selectedElementIds: ['ID_OPTION_ONE'],
        selectedElementNames: ['Option one'],
      }, { onClear: vi.fn() },
    );

    // Icon-only: the label lives on title/aria-label, not in the button text.
    expect(markup).toContain('title="Clear Test choice"');
    expect(markup).toContain('aria-label="Clear Test choice"');
    expect(markup).toContain('class="fcb-icon fcb-icon-sm"');
  });

  it('drops the Choose one placeholder once the choice is made', () => {
    // The rail already names this section, so the card's title is the
    // instruction "Choose one". Answering it makes the instruction stale —
    // the picked name is the label from then on.
    const placeholder = { name: 'Race', type: 'Race' };
    const unanswered = renderRule(placeholder, {
      sectionLabel: 'Species',
      showRuleType: false,
    });
    expect(unanswered).toContain('>Choose one<');

    const answered = renderRule(
      {
        ...placeholder,
        hasSelection: true,
        selectedElementIds: ['bard'],
        selectedElementNames: ['Bard'],
      }, { sectionLabel: 'Species', showRuleType: false, onClear: vi.fn() },
    );
    expect(answered).not.toContain('>Choose one<');
    expect(answered).toContain('Bard');
    // The clear control is icon-only, so its accessible name is the only text
    // naming what it clears: it has to name the pick, not the instruction.
    expect(answered).toContain('aria-label="Clear Bard"');
  });

  it('keeps a real rule name after the choice is made', () => {
    const markup = renderRule({
      hasSelection: true,
      selectedElementIds: ['acolyte'],
      selectedElementNames: ['Acolyte'],
    });

    expect(markup).toContain('Test choice');
    expect(markup).toContain('Acolyte');
  });

  // The engine keeps a pick whose content is missing: it has an id and no name.
  it('names a pick whose content is missing and asks for another, optional or not', () => {
    const markup = renderRule({
      isOptional: true,
      hasSelection: true,
      selectedElementIds: ['ID_X_BACKGROUND_OLD_OPTION'],
      wasInvalidated: true,
    }, { onClear: vi.fn() });

    expect(markup).toContain('Re-pick needed');
    expect(markup).toContain('Previously: Old Option');
    expect(markup).toContain('aria-label="Clear Test choice"');
    expect(markup).not.toContain('aria-label="Selected"');
    expect(markup).not.toContain('Read description');
  });

  it('marks the missing pick among several', () => {
    const markup = renderRule({
      selectionCount: 2,
      hasSelection: true,
      selectedElementIds: ['ID_X_FEAT_HERE', 'ID_X_FEAT_NOT_HERE'],
      selectedElementNames: ['Here', null],
      wasInvalidated: true,
    }, { initiallyOpen: true });

    expect(markup).toContain('Re-pick needed');
    expect(markup).toContain('Previously: Not Here');
    expect(markup).not.toContain('Previously: Here');
    expect(markup.match(/title="Read description"/g)).toHaveLength(1);
  });

  it('leaves a pick alone that is in the library but not allowed any more', () => {
    const markup = renderRule({
      hasSelection: true,
      selectedElementIds: ['sturdy'],
      selectedElementNames: ['Sturdy'],
      wasInvalidated: true,
    });

    expect(markup).toContain('aria-label="Selected"');
    expect(markup).not.toContain('Re-pick needed');
  });
});
