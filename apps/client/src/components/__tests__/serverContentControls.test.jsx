// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ContentImportControls from '../ContentImportControls.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const folder = 'http://192.168.1.20:8080/tools/character-builder/server-content/';
const catalogUrl = `${folder}catalog.json`;
const entries = [
  {
    id: 'core',
    label: 'Core rules',
    description: 'Synthetic test pack',
    location: `${catalogUrl}#core`,
    files: [{ relativePath: 'core/feats.xml', url: `${folder}core/feats.xml` }],
  },
  { id: 'extras', label: 'Extras', location: `${catalogUrl}#extras`, url: `${folder}extras.zip` },
];
const installed = {
  id: 'source-1',
  kind: 'url',
  label: 'Core rules',
  location: `${catalogUrl}#core`,
  importedAt: 0,
  fileCount: 3,
};

let container;
let root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(props = {}) {
  const handlers = {
    installServerEntry: vi.fn(),
    refreshSource: vi.fn(),
  };
  act(() => {
    root.render(
      createElement(ContentImportControls, {
        fileInput: { current: null },
        folderInput: { current: null },
        webUrl: '',
        setWebUrl: () => {},
        uploading: false,
        sources: [],
        removeSource: () => {},
        removingSourceId: null,
        ...handlers,
        ...props,
      }),
    );
  });
  return handlers;
}

const buttonNamed = (name) =>
  Array.from(container.querySelectorAll('button')).filter((button) => button.textContent.trim() === name);

describe('From this server', () => {
  it('stays hidden when the server offers no catalogue', () => {
    render();
    expect(buttonNamed('From this server')).toHaveLength(0);
    expect(container.querySelector('[data-testid="cm-server-content"]')).toBeNull();
    expect(buttonNamed('From device')).toHaveLength(1);
    expect(buttonNamed('From web')).toHaveLength(1);
  });

  it('lists catalogue entries with Install, or Installed and Update', () => {
    const { installServerEntry, refreshSource } = render({
      serverEntries: entries,
      sources: [installed],
    });
    const tab = buttonNamed('From this server');
    expect(tab).toHaveLength(1);
    act(() => tab[0].click());

    const group = container.querySelector('[data-testid="cm-server-content"]');
    expect(group).not.toBeNull();
    expect(group.textContent).toContain('Core rules');
    expect(group.textContent).toContain('Synthetic test pack');
    expect(group.textContent).toContain('Extras');
    expect(group.textContent).toContain('Installed');

    const [update] = Array.from(group.querySelectorAll('button')).filter(
      (button) => button.textContent === 'Update',
    );
    const [install] = Array.from(group.querySelectorAll('button')).filter(
      (button) => button.textContent === 'Install',
    );
    act(() => update.click());
    expect(refreshSource).toHaveBeenCalledWith(installed);
    act(() => install.click());
    expect(installServerEntry).toHaveBeenCalledWith(entries[1]);
  });

  it('disables installing while an import runs', () => {
    render({ serverEntries: entries, uploading: true });
    act(() => buttonNamed('From this server')[0].click());
    for (const button of buttonNamed('Install')) expect(button.disabled).toBe(true);
  });
});
