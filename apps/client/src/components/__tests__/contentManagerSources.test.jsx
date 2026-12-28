// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { $, $$, buttonByText, click, mount, option, settle } from '../custom/__tests__/harness';

const h = vi.hoisted(() => {
  const store = {
    listHomebrew: vi.fn(async () => []),
    listContent: vi.fn(async () => []),
    listContentSources: vi.fn(async () => []),
  };
  const api = {
    content: {
      status: vi.fn(async () => ({ elementCount: 3, elementTypes: { Feat: 3 } })),
      sources: vi.fn(async () => []),
      elements: vi.fn(async () => ({ items: [], total: 0, typeCounts: { Feat: 3 } })),
      element: vi.fn(async () => null),
      resolveDuplicates: vi.fn(),
      upload: vi.fn(),
      clearCache: vi.fn(),
      getLoadState: vi.fn(() => ({ active: false, percentage: null, message: 'ready', error: null })),
      onLoadProgress: vi.fn(() => () => {}),
    },
    characters: {},
  };
  // One synthetic group of three exact copies; the review is what is under test.
  const group = {
    fingerprint: 'fingerprint-1',
    acknowledged: false,
    fileCount: 1,
    relativePaths: ['moon.xml'],
    sourceIds: ['source-a', 'source-b', 'source-c'],
    sources: ['a', 'b', 'c'].map((key) => ({
      id: `source-${key}`,
      label: `Copy ${key.toUpperCase()}`,
      kind: 'files',
      importedAt: 0,
    })),
  };
  // The Drive connection the review reads; a test may connect it.
  const drive = { snapshot: {}, sync: vi.fn() };
  return { store, api, group, drive };
});

vi.mock('../../api', () => ({ api: h.api }));
vi.mock('../../transport/localStore', () => ({ localStore: h.store }));
vi.mock('../../transport/contentDuplicates', () => ({
  findDuplicateContentGroups: vi.fn(async () => [h.group]),
}));
vi.mock('../../cloud/driveSyncService', () => ({
  driveSyncService: {
    subscribe: () => () => {},
    getSnapshot: () => h.drive.snapshot,
    sync: h.drive.sync,
  },
}));
vi.mock('../DescriptionPanel', () => ({ default: () => null }));
vi.mock('../LocalPerformanceCacheControl', () => ({ default: () => null }));

const {
  default: ContentManager,
  ContentSourceOption,
  contentSourceOption,
} = await import('../ContentManager.jsx');

beforeEach(() => {
  for (const fn of [...Object.values(h.store), ...Object.values(h.api.content)]) fn.mockClear?.();
  h.drive.snapshot = {};
  h.drive.sync.mockClear();
});

describe('edition and type filters', () => {
  const typeFilter = () => $('[data-testid="cm-type-filter"]');

  it('lists common types once, followed by the remaining library types in order', async () => {
    h.api.content.status.mockResolvedValueOnce({
      elementCount: 9,
      elementTypes: { Feat: 3, Class: 1, Spell: 2, Background: 2, Item: 1 },
    });
    h.api.content.elements.mockResolvedValueOnce({
      items: [], total: 4, typeCounts: { Spell: 2, Feat: 1, Class: 1 },
    });
    await mount(createElement(ContentManager));
    await settle();
    expect($('[aria-label="Quick filters"]')).toBeNull();
    await click(typeFilter());
    expect($$('[role="option"]').map((row) => row.textContent)).toEqual([
      'All types (4)', 'Spell (2)', 'Item (0)', 'Feat (1)', 'Background (0)', 'Class (1)',
    ]);
  });

  it('starts with every type, counts matches by edition and clears the filters together', async () => {
    const { elements } = h.api.content;
    await mount(createElement(ContentManager));
    await settle();
    expect(elements.mock.calls[0][0]).toEqual({ skip: 0, take: 25 });
    elements.mockResolvedValueOnce({ items: [], total: 1, typeCounts: { Feat: 1 } });
    await click($('input[name="library-edition"][value="2024"]'));
    await settle();
    expect(elements.mock.calls.at(-1)[0]).toMatchObject({ ruleset: '2024' });
    await click(typeFilter());
    expect(option('All types (1)').getAttribute('aria-selected')).toBe('true');
    await click(option('Feat (1)'));
    await settle();
    expect(elements.mock.calls.at(-1)[0]).toMatchObject({ type: 'Feat', ruleset: '2024' });
    expect(typeFilter().textContent).toContain('Feat');
    await click($('button[aria-label="Clear filters"]'));
    await settle();
    expect(elements.mock.calls.at(-1)[0]).toEqual({ skip: 0, take: 25 });
    expect(typeFilter().textContent).toContain('All types');
  });

  it('ignores a late response after the library is replaced', async () => {
    let finish;
    h.api.content.elements
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ items: [], total: 2, typeCounts: { Feat: 2 } });
    const { root } = await mount(createElement(ContentManager, { libraryRevision: 0 }));
    await settle();
    await act(async () => root.render(createElement(ContentManager, { libraryRevision: 1 })));
    await settle();
    await act(async () => finish({ items: [], total: 1, typeCounts: { Feat: 1 } }));
    await click(typeFilter());
    expect(option('Feat').textContent).toBe('Feat (2)');
  });
});

describe('ContentManager source options', () => {
  it('uses the stable source ID as the React key and publication name as value/display', () => {
    const source = {
      id: 'ID_WOTC_SOURCE_PLAYERS_HANDBOOK',
      name: 'Player’s Handbook',
      source: 'Core',
    };

    expect(contentSourceOption(source)).toEqual({
      key: 'ID_WOTC_SOURCE_PLAYERS_HANDBOOK',
      value: 'Player’s Handbook',
      label: 'Player’s Handbook',
    });

    const markup = renderToStaticMarkup(
      createElement(ContentSourceOption, { source }),
    );
    expect(markup).toContain('value="Player’s Handbook"');
    expect(markup).toContain('>Player’s Handbook</option>');
    expect(markup).not.toContain('[object Object]');
  });
});

// An untracked upload (this api has no replaceSource) that finished with a content warning, so
// its finished import job is what the panel shows as the latest result.
const warning = {
  kind: 'duplicate-id',
  file: 'imports/upload-1/moon.xml',
  message: 'ID_SYNTH_FEAT_MOON is defined again by the copy in Copy B',
};
const uploadWithWarning = async () => {
  h.api.content.upload.mockResolvedValue({
    status: 'succeeded',
    files: [{ accepted: true }],
    elementCountAfterReload: 3,
    diagnostics: [warning],
  });
  const input = $('input[type="file"][aria-label="Choose XML or index files"]');
  Object.defineProperty(input, 'files', {
    value: [new File(['<elements />'], 'moon.xml')],
    configurable: true,
  });
  await act(async () => {
    input.form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  });
  await settle();
};

describe('ContentManager duplicate review', () => {
  it('keeps the chosen source and reports the sources the transport removed', async () => {
    // The transport found only one of the other two still stored.
    h.api.content.resolveDuplicates.mockResolvedValue({
      status: 'succeeded',
      removedSourceIds: ['source-b'],
      diagnostics: [],
    });
    const onLibraryChanged = vi.fn(async () => {});
    await mount(createElement(ContentManager, { active: true, onLibraryChanged }));
    await settle();
    await click($('[data-testid="cm-manage-files"]'));
    await settle();

    await click(buttonByText('Keep selected source'));
    await settle();

    expect(h.api.content.resolveDuplicates).toHaveBeenCalledWith({
      keepSourceId: 'source-a',
      sourceIds: ['source-a', 'source-b', 'source-c'],
    });
    expect(onLibraryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Removed 1 duplicate source.' }),
    );
  });

  it('says the other copies were already removed when the transport removed none', async () => {
    // Another tab or a Drive sync removed the other copies after this review was listed.
    h.api.content.resolveDuplicates.mockResolvedValue({
      status: 'succeeded',
      removedSourceIds: [],
      diagnostics: [],
    });
    h.drive.snapshot = { connected: true };
    const onLibraryChanged = vi.fn(async () => {});
    await mount(createElement(ContentManager, { active: true, onLibraryChanged }));
    await settle();
    await click($('[data-testid="cm-manage-files"]'));
    await settle();
    h.api.content.sources.mockClear();

    await click(buttonByText('Keep selected source'));
    await settle();

    expect(onLibraryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'The other copies were already removed.' }),
    );
    expect(onLibraryChanged).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Removed') }),
    );
    expect(document.body.textContent).not.toContain('removed the redundant copies');
    expect(h.drive.sync).not.toHaveBeenCalled();
    expect(h.api.content.sources).toHaveBeenCalled();
  });

  it('clears the last import result, warnings included, when the copies were already removed', async () => {
    h.api.content.resolveDuplicates.mockResolvedValue({
      status: 'succeeded',
      removedSourceIds: [],
      diagnostics: [],
    });
    const onLibraryChanged = vi.fn(async () => {});
    await mount(createElement(ContentManager, { active: true, onLibraryChanged }));
    await settle();
    await click($('[data-testid="cm-manage-files"]'));
    await settle();
    await uploadWithWarning();
    expect(document.body.textContent).toContain(warning.message);

    await click(buttonByText('Keep selected source'));
    await settle();

    expect(document.body.textContent).not.toContain(warning.message);
    expect($('[aria-label="Latest import result"]')).toBeNull();
    expect(onLibraryChanged).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'The other copies were already removed.' }),
    );
  });

  it('shows the Keep note in place of an earlier upload\'s finished job', async () => {
    h.api.content.resolveDuplicates.mockResolvedValue({
      status: 'succeeded',
      removedSourceIds: ['source-b', 'source-c'],
      diagnostics: [],
      elementCountAfterReload: 3,
    });
    await mount(createElement(ContentManager, { active: true, onLibraryChanged: vi.fn(async () => {}) }));
    await settle();
    await click($('[data-testid="cm-manage-files"]'));
    await settle();
    await uploadWithWarning();
    expect(document.body.textContent).toContain('Import job succeeded');

    await click(buttonByText('Keep selected source'));
    await settle();

    const latest = $('[aria-label="Latest import result"]');
    expect(latest.textContent).toContain('Kept Copy A and removed the redundant copies from this device.');
    expect(latest.textContent).not.toContain('Import job succeeded');
    expect(latest.textContent).not.toContain(warning.message);
  });
});
