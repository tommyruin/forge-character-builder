// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { $, buttonByText, click, mount, settle } from '../custom/__tests__/harness';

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
});
