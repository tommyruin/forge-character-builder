// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { $, buttonByText, click, mount } from '../custom/__tests__/harness';
import CharacterImportPreview from '../CharacterImportPreview';
import { previewCharacterFile } from '../../transport/engineTransport';
import { CHARACTER_PACKAGE_TOKEN } from '../../storageNames';

const xml = `<character><display-properties>
  <name>Finn &amp; Fox</name><level>3</level><class>Scout</class><race>Riverfolk</race>
</display-properties><ruleset mode="2014" /></character>`;
const file = (text) => new File([text], 'test.dnd5e');

describe('character import preview', () => {
  it('previews a copy with the next free suffix and preserves the original name', async () => {
    const existing = [{ id: 'Finn & Fox' }, { id: 'Finn & Fox (2)' }];
    expect(await previewCharacterFile(file(xml), existing)).toMatchObject({
      id: 'Finn & Fox (3)', requestedName: 'Finn & Fox', level: '3',
      class: 'Scout', race: 'Riverfolk', rulesetMode: '2014', files: [], packs: [],
    });
    expect(existing).toHaveLength(2);
  });

  it('lists the additional content before installing a package', async () => {
    const pkg = JSON.stringify({
      format: CHARACTER_PACKAGE_TOKEN, version: 1, character: { xml },
      content: [{ path: 'test.xml', base64: 'YWJj' }], packs: [
        { id: 'invalid' },
        ...['new', 'older', 'newer'].map((id) => ({ pack: { id, name: id, version: 5, elements: [] } })),
      ],
    });
    const store = { getHomebrew: async (id) => id === 'new' ? null : { version: id === 'older' ? 8 : 2 } };
    expect(await previewCharacterFile(file(pkg), [], store)).toMatchObject({
      files: ['test.xml'], id: 'Finn & Fox',
      packs: [
        { name: 'new', action: 'add' },
        { name: 'older', action: 'keep' },
        { name: 'newer', action: 'replace' },
      ],
    });
  });

  it('requires explicit approval to replace a local pack and its drafts', async () => {
    const preview = { ...await previewCharacterFile(file(xml), []), file: file(xml),
      packs: [{ name: 'My local pack', action: 'replace' }] };
    const onConfirm = vi.fn();
    await mount(createElement(CharacterImportPreview, { preview, onConfirm, onCancel: vi.fn() }));
    expect(buttonByText('Import & open').disabled).toBe(true);
    await click($('input[type="checkbox"]'));
    expect(buttonByText('Import & open').disabled).toBe(false);
    await click(buttonByText('Import & open'));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it.each(['<elements/>', '{}', ''])('rejects an unrelated document %s', async (text) => {
    await expect(previewCharacterFile(file(text), [])).rejects.toThrow();
  });
});
