// @vitest-environment happy-dom
// The "Add a feat" dialog shows the answer to the newest search only.
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

const { characters, content } = vi.hoisted(() => ({
  characters: { addFeat: vi.fn(async () => ({})) },
  content: { elements: vi.fn() },
}));
vi.mock('../../../../api', () => ({ api: { characters, content } }));

import AddFeatModal from '../AddFeatModal';
import { WorkspaceContext } from '../../../WorkspaceContext';
import { mount, settle, type } from '../../../custom/__tests__/harness';

const ALERT = { id: 'ID_ALERT', name: 'Alert', source: 'Test Book' };
const LUCKY = { id: 'ID_LUCKY', name: 'Lucky', source: 'Test Book' };

async function pause() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await settle();
}

describe('a superseded feat search', () => {
  it('lets a late older answer change nothing', async () => {
    let resolveFirst;
    content.elements
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValue({ items: [ALERT] });
    await mount(
      <WorkspaceContext.Provider value={{ run: (task) => task(), busy: false, detail: { rulesetMode: '2014' } }}>
        <AddFeatModal id="ilyana" open onClose={vi.fn()} />
      </WorkspaceContext.Provider>,
    );
    await pause();
    expect(content.elements.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    await type(document.querySelector('input[placeholder="Search all feats…"]'), 'Alert');
    await pause();
    expect(document.body.textContent).toContain('Alert');

    resolveFirst({ items: [LUCKY] });
    await settle();
    expect(document.body.textContent).toContain('Alert');
    expect(document.body.textContent).not.toContain('Lucky');
  });
});
