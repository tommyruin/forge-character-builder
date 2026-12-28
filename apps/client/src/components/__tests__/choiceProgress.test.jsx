// @vitest-environment happy-dom
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import SelectionRuleCard from '../SelectionRuleCard';
import { requiredChoices } from '../selectionRulePresentation';
import { WorkspaceContext } from '../WorkspaceContext';
import { $, $$, click, mount, settle } from '../custom/__tests__/harness';

vi.mock('../../api', () => ({ api: { characters: { selectionOptions: vi.fn() } } }));

const group = {
  name: 'Choose languages', type: 'Language', identifier: 'pair',
  hasSelection: true, selectionCount: 2,
  selectedElementIds: [null, 'second'], selectedElementNames: [null, 'Sun tongue'],
};

describe('grouped Build choices', () => {
  it('counts slots and keeps the section open until the last required pick', () => {
    const ignored = [{ isOptional: true }, { hasAvailableOptions: false }];
    expect(requiredChoices([group, ...ignored])).toEqual({ total: 2, done: 1, firstMissing: group });
    expect(requiredChoices([{ ...group, selectedElementIds: ['first', 'second'] }])).toEqual({
      total: 2, done: 2, firstMissing: null,
    });
    expect(requiredChoices([group], { sectionKey: 'other' }).total).toBe(0);
  });

  it('does not count a pick whose content is missing', () => {
    const missing = { ...group, selectedElementIds: ['first', 'second'], wasInvalidated: true };
    expect(requiredChoices([missing])).toEqual({ total: 2, done: 1, firstMissing: missing });
    const single = { hasSelection: true, selectedElementIds: ['only'], selectedElementNames: [null], wasInvalidated: true };
    expect(requiredChoices([single])).toEqual({ total: 1, done: 0, firstMissing: single });
  });

  it('discards late replies, retries failed slots and reloads choices after an edit', async () => {
    let late;
    api.characters.selectionOptions.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }))
      .mockResolvedValueOnce([{ id: 'two', name: 'Second only' }])
      .mockRejectedValueOnce(new Error('test failure'))
      .mockResolvedValueOnce([{ id: 'one', name: 'First only' }])
      .mockResolvedValueOnce([{ id: 'new', name: 'Updated result' }]);
    const card = (mutationTick) => (
      <WorkspaceContext.Provider value={{ mutationTick }}>
        <SelectionRuleCard rule={group} characterId="test" initiallyOpen onSelect={vi.fn()} />
      </WorkspaceContext.Provider>
    );
    const { root } = await mount(card(0));
    const [first, second] = $$('.fcb-rule-slot-trigger');
    expect(second.textContent).toContain('Sun tongue');
    await click(first);
    await click(second);
    await act(async () => late([{ id: 'old', name: 'Stale' }]));
    expect($('.fcb-option-main').textContent).toBe('Second only');
    await click(first);
    expect($('.fcb-option-main')).toBeNull();
    await click($('[role="alert"] button'));
    expect($('.fcb-option-main').textContent).toBe('First only');
    await act(async () => root.render(card(1)));
    await settle();
    expect($('.fcb-option-main').textContent).toBe('Updated result');
    expect(api.characters.selectionOptions.mock.calls.map(([, , slot]) => slot)).toEqual([1, 2, 1, 1, 1]);
  });
});
