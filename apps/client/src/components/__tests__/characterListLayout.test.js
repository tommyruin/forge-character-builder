// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { URL as NodeURL } from 'node:url';
import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { $, buttonByText, click, mount, settle } from '../custom/__tests__/harness';
import { CHARACTER_PACKAGE_TOKEN } from '../../storageNames';

const h = vi.hoisted(() => ({
  stored: [],
  api: { characters: {} },
}));
h.api.characters.list = vi.fn(async () => h.stored.map((c) => ({ ...c })));

vi.mock('../../api', () => ({ api: h.api }));
vi.mock('../PortraitControls', () => ({ default: () => null }));
vi.mock('../ExportMenu', () => ({ default: () => null }));

const { default: CharacterList } = await import('../CharacterList.jsx');

const characterListSource = readFileSync(
  new NodeURL('../CharacterList.jsx', import.meta.url),
  'utf8',
);
const css = readFileSync(new NodeURL('../../index.css', import.meta.url), 'utf8');

describe('character collection card actions', () => {
  it('keeps desktop card actions on one compact row', () => {
    expect(characterListSource).toContain('fcb-character-card');
    expect(characterListSource).toContain('fcb-button-danger ml-auto');
    expect(css).toMatch(
      /@media \(min-width: 461px\)\s*\{[^}]*\.fcb-character-card \.fcb-toolbar\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*gap:\s*8px;[^}]*\}[^}]*\.fcb-character-card \.fcb-toolbar \.fcb-button\s*\{[^}]*padding-inline:\s*8px;/s,
    );
  });

  it('keeps the existing three-column mobile action layout', () => {
    const mobileCss = css.slice(css.indexOf('@media (max-width: 460px)'));
    expect(mobileCss).toMatch(
      /\.fcb-character-card \.fcb-toolbar\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/s,
    );
    expect(mobileCss).toMatch(
      /\.fcb-character-card \.fcb-toolbar > \*,\s*\.fcb-character-card \.fcb-toolbar \.fcb-button\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*margin-left:\s*0;/s,
    );
  });
});

describe('character collection refresh', () => {
  it('refreshes the library and shows the package failure without opening the character', async () => {
    const onOpen = vi.fn();
    const onContentImported = vi.fn();
    const message = 'Storage is full. Nothing was changed.';
    h.api.characters.export = vi.fn();
    h.api.characters.import = vi.fn().mockRejectedValue(new Error(message));
    try {
      await mount(createElement(CharacterList, { onOpen, onContentImported }));
      const file = new File([JSON.stringify({
        format: CHARACTER_PACKAGE_TOKEN, version: 1, character: { xml: '<character/>' },
        content: [{ path: 'pool.xml', base64: 'YWJj' }],
      })], 'Pool.dnd5e-pkg');
      const input = $('input[type="file"]');
      Object.defineProperty(input, 'files', { value: [file] });
      await act(async () => input.dispatchEvent(new window.Event('change', { bubbles: true })));
      await settle();
      expect(document.body.textContent).toContain('Bundled content is saved with this character');
      await click(buttonByText('Import & open'));
      expect(onOpen).not.toHaveBeenCalled();
      expect(onContentImported).toHaveBeenCalledOnce();
      expect($('[role="dialog"] [role="alert"]').textContent).toBe(message);
    } finally {
      delete h.api.characters.export;
      delete h.api.characters.import;
    }
  });

  it.each([true, false])('reads a stored summary after pending autosaves only when autosave is %s', async (autosave) => {
    const record = { id: 'example', name: 'Fern', level: 1, race: 'Elf' };
    h.stored = [record];
    h.api.characters.getAutosaveEnabled = () => autosave;
    h.api.characters.flushPendingSaves = vi.fn(async () => {
      await Promise.resolve();
      record.race = 'Dwarf';
    });
    try {
      await mount(createElement(CharacterList, { active: true, onOpen: () => {} }));
      await settle();
      expect(h.api.characters.flushPendingSaves).toHaveBeenCalledTimes(autosave ? 1 : 0);
      expect(document.body.textContent).toContain(autosave ? 'Dwarf' : 'Elf');
    } finally {
      h.stored = [];
      delete h.api.characters.getAutosaveEnabled;
      delete h.api.characters.flushPendingSaves;
    }
  });

  it('re-reads the characters when the hidden list is shown again', async () => {
    const list = (active) => createElement(CharacterList, { active, onOpen: () => {} });
    const { root } = await mount(list(true));
    await settle();
    expect(document.body.textContent).toContain('No characters yet');

    // Hidden while the workspace creates a character.
    await act(async () => root.render(list(false)));
    h.stored.push({ id: 'synthetic-1', name: 'Wren Ashdown', level: 2, race: 'Elf', class: 'Ranger' });
    await settle();
    const callsWhileHidden = h.api.characters.list.mock.calls.length;

    await act(async () => root.render(list(true)));
    await settle();

    expect(h.api.characters.list.mock.calls.length).toBe(callsWhileHidden + 1);
    expect(document.body.textContent).toContain('Wren Ashdown');
    expect(document.body.textContent).not.toContain('No characters yet');
  });
});
