// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../../api';
import { createPlayStore } from '../../../play/playStore';
import PlayTab from '../PlayTab';
import { WorkspaceContext } from '../../WorkspaceContext';
import { $, buttonByText, byLabel, click, mount, press, submit, type } from '../../custom/__tests__/harness';

vi.mock('../../../api', () => ({ api: { characters: { playSheet: vi.fn() } } }));

async function showPlay(max) {
  const playStore = createPlayStore('test', { get: async () => null, put: vi.fn() });
  await playStore.hydrate();
  api.characters.playSheet.mockResolvedValue({
    rules: { conditions: [], exhaustionD20Penalty: 0 },
    hp: { max }, hitDice: [], slots: [], actions: [], skills: [], saves: [], abilities: [],
    initiative: { toHit: { modifier: 0 }, advantageSources: [] },
  });
  const workspace = { id: 'test', playStore, notify: vi.fn() };
  await mount(<WorkspaceContext.Provider value={workspace}><PlayTab /></WorkspaceContext.Provider>);
  return playStore;
}

describe('Play vitals', () => {
  it('does not ask an unfinished character to roll death saves', async () => {
    await showPlay(0);
    expect(buttonByText('Roll death save')).toBeUndefined();
    expect($('.fcb-play-status').textContent).toContain('Choose a class');
  });

  it('stops death saves when stable and restores the previous count with Undo', async () => {
    const store = await showPlay(10);
    await type(byLabel('Amount'), '10');
    await submit($('.fcb-play-hp-entry'));
    expect(buttonByText('Roll death save')).toBeDefined();
    await click($('.fcb-play-save-counts'));
    await click(byLabel('Successes: 3'));
    await press(byLabel('Successes: 3'), 'Escape');
    expect(buttonByText('Roll death save')).toBeUndefined();
    expect($('.fcb-play-status').textContent).toContain('Stable');
    await click(byLabel('Undo death saves'));
    expect(buttonByText('Roll death save')).toBeDefined();
    expect(store.getSnapshot().state.hp).toBe(0);
    await store.flush();
  });
});
