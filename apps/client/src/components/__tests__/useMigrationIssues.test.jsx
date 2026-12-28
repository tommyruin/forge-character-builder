// @vitest-environment happy-dom
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api';
import { choiceOf, missingContent, missingContentCount, useMigrationIssues } from '../../hooks/useMigrationIssues';
import MigrationDrawer from '../MigrationDrawer';
import { WorkspaceContext } from '../WorkspaceContext';
import { $, $$, buttonByText, click, mount, settle, unmountAll } from '../custom/__tests__/harness';

const { meta } = vi.hoisted(() => ({ meta: new Map() }));

vi.mock('../../api', () => ({ api: { characters: { selectionOptions: vi.fn(), setSelection: vi.fn() } } }));
vi.mock('../../transport/localStore', () => ({
  localStore: {
    getMeta: async (key) => meta.get(key),
    putMeta: async (key, value) => { meta.set(key, value); },
  },
}));

const pick = (previousElementId, over = {}) => ({
  kind: 'selectionInvalidated', ruleType: 'Class Feature', ruleName: 'Homeland',
  previousElementId, previousElementName: null, ...over,
});
const lantern = {
  kind: 'equipmentMissing', ruleType: 'Item', ruleName: 'Glass Lantern', previousElementId: 'ID_X_ITEM_LANTERN', previousElementName: null,
};
const homeland = (selectedElementIds, over = {}) => ({
  identifier: 'homeland', type: 'Class Feature', name: 'Homeland', selectionCount: selectedElementIds.length,
  hasSelection: true, selectedElementIds, selectedElementNames: selectedElementIds.map(() => null), ...over,
});
const FENS = 'ID_X_CLASS_FEATURE_HOMELAND_FENS';

beforeEach(() => {
  meta.clear();
  vi.clearAllMocks();
});

describe('what is missing', () => {
  it('is every pick and item the library does not have, each once', () => {
    const loadIssues = [
      pick(FENS), pick(FENS), lantern,
      // Still in the library, only not allowed any more.
      pick('ID_X_FEAT_STURDY', { ruleType: 'Feat', previousElementName: 'Sturdy' }),
      // Text that comes and goes with its background.
      pick('3', { ruleType: 'List', ruleName: 'Ideal' }),
      // Granted by something, never picked.
      { kind: 'elementMissing', ruleType: 'Proficiency', ruleName: 'Glassblowing', previousElementId: 'ID_X_GLASS', previousElementName: null },
    ];
    const missing = missingContent({ loadIssues });
    expect(missing).toEqual([pick(FENS), lantern]);
    expect(missingContentCount(missing)).toBe('1 choice and 1 item');
    expect(missingContentCount([pick('a'), pick('b')])).toBe('2 choices');
    expect(missingContent(null)).toEqual([]);
  });

  it('belongs to the very choice and slot that hold it', () => {
    const rules = [homeland(['ID_HILLS']), homeland(['ID_COAST', FENS], { identifier: 'later' })];
    expect(choiceOf(pick(FENS), rules)).toEqual({ rule: rules[1], slot: 2 });
    expect(choiceOf(pick('ID_GONE'), rules)).toBeNull();
    expect(choiceOf(lantern, rules)).toBeNull();
  });
});

describe('the notice', () => {
  const notify = vi.fn();
  const run = (work) => work();
  function Page({ detail }) {
    const notice = useMigrationIssues({ id: 'hero', detail, notify });
    return (
      <WorkspaceContext.Provider value={{ id: 'hero', detail, busy: false, run, pendingMigration: notice.pending, libraryRevision: 1 }}>
        <output>{missingContentCount(notice.pending)}</output>
        {notice.drawerOpen && <MigrationDrawer onClose={notice.closeDrawer} onDismissAll={notice.dismissAll} />}
      </WorkspaceContext.Provider>
    );
  }
  const open = async (detail) => {
    const page = await mount(<Page detail={detail} />);
    await settle();
    return page;
  };
  const lost = { loadIssues: [pick(FENS), lantern], selectionRules: [homeland(['ID_COAST', FENS])] };
  const drawer = () => $('[data-testid="migration-drawer"]');

  it('opens by itself, and goes when the content is back', async () => {
    // A record an earlier version stored names what was missing then. It is not what is missing now.
    meta.set('migration:hero', { issues: [lantern], warning: null, detectedAt: 1 });
    const { root } = await open(lost);
    expect($('output').textContent).toBe('1 choice and 1 item');
    expect($$('[data-testid="migration-item"]').map((item) => item.textContent)).toEqual([
      'HomelandPreviously: Homeland FensPick another', 'Glass Lantern',
    ]);
    await act(async () => root.render(<Page detail={{ loadIssues: [], selectionRules: [] }} />));
    expect(drawer()).toBeNull();
    expect($('output').textContent).toBe('');
    expect(notify).toHaveBeenCalledWith('Nothing is missing any more');
  });

  it('opens once, not again after every edit', async () => {
    const { root } = await open(lost);
    await click(buttonByText('Close'));
    await act(async () => root.render(<Page detail={{ ...lost, loadIssues: [...lost.loadIssues] }} />));
    expect(drawer()).toBeNull();
    expect($('output').textContent).toBe('1 choice and 1 item');
  });

  it('stays away once dismissed, except for what goes missing later', async () => {
    await open(lost);
    await click(buttonByText('Dismiss all'));
    expect(drawer()).toBeNull();
    expect(notify).not.toHaveBeenCalled();
    await unmountAll();
    const { root } = await open(lost);
    expect(drawer()).toBeNull();
    await act(async () => root.render(<Page detail={{ ...lost, loadIssues: [...lost.loadIssues, pick('ID_X_RIVER')] }} />));
    expect(drawer()).not.toBeNull();
    expect($('output').textContent).toBe('1 choice');
  });

  it('replaces the missing pick and leaves the others of the same choice', async () => {
    api.characters.selectionOptions.mockResolvedValue([{ id: 'ID_HILLS', name: 'Hills', source: 'Test Book' }]);
    await open(lost);
    await click($('[data-testid="migration-fix"]'));
    await settle();
    expect(api.characters.selectionOptions).toHaveBeenCalledWith('hero', 'homeland', 2);
    await click($('[data-testid="migration-option"]'));
    expect(api.characters.setSelection).toHaveBeenCalledWith('hero', 'homeland', 'ID_HILLS', 2);
  });

  it('says so when there is nothing else to pick', async () => {
    api.characters.selectionOptions.mockResolvedValue([]);
    await open(lost);
    await click($('[data-testid="migration-fix"]'));
    await settle();
    expect(drawer().textContent).toContain('No options available.');
  });
});
