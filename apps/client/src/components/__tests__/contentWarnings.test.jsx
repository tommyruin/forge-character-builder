import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createEmptyLibrary, replaceLibraryFiles } from '@forge-cb/engine';
import { UploadDiagnostics } from '../ContentManager.jsx';

const missingGrant = {
  kind: 'missing-grant',
  file: 'imports/homebrew-1/collection.xml',
  message: 'Moonwell Pact (ID_HB_MC_FEAT_MOONWELL_PACT) grants ID_HB_MC_SPELL_FROST_LANCE, which no loaded content defines',
  detail: 'the reference is skipped until a pack that defines it is loaded',
};

const render = (diagnostics, props = {}) => renderToStaticMarkup(createElement(UploadDiagnostics, { diagnostics, ...props }));

describe('Content warnings', () => {
  it('lists a missing grant with the referencing element and the missing id, under what is wrong with it', () => {
    const markup = render([missingGrant]);
    expect(markup).toContain('Grants something that is not in your library · 1');
    expect(markup).toContain('Moonwell Pact');
    expect(markup).toContain('ID_HB_MC_SPELL_FROST_LANCE');
    expect(markup).not.toContain('missing-grant');
  });

  it('caps a long group, says how many were left out and still shows the groups after it', () => {
    const many = Array.from({ length: 1130 }, (_, index) => ({ ...missingGrant, message: `finding ${index}.` }));
    const markup = render([{ kind: 'empty-file', file: 'imports/upload-7/blank.xml', message: 'nothing here' }, ...many]);
    expect(markup).toContain('finding 99.');
    expect(markup).not.toContain('finding 100.');
    expect(markup).toContain('1,030 more are not listed');
    expect(markup.indexOf('Has nothing to load')).toBeGreaterThan(markup.indexOf('finding 99.'));
  });

  it('counts the built-in entries an import replaced in one line, however many there are', async () => {
    const entry = (name, id = name) => `<element name="${name}" type="Feat" source="Moon" id="ID_SYNTH_FEAT_${id.toUpperCase()}"></element>`;
    const file = (...entries) => `<elements>${entries.join('')}</elements>`;
    const library = createEmptyLibrary();
    replaceLibraryFiles(library, new Map([
      ['core/moon.xml', file(entry('Tide'), entry('Ebb'))],
      ['imports/one/moon.xml', file(entry('Tide'), entry('Ebb'), entry('Glow'), entry('Shine', 'glow'))],
      ['imports/two/stars.xml', file(entry('Tide'))],
    ]));
    const markup = render(library.diagnostics);
    expect(markup).toContain('2 built-in entries were replaced by the imported ones.');
    expect(markup).toContain('Defined twice · 2');
    expect(markup).toContain('Shine (ID_SYNTH_FEAT_GLOW) replaces Glow, which has the same id in this file');
    // Both files are called what their sources call them.
    expect(markup).toContain('Tide (ID_SYNTH_FEAT_TIDE) replaces the definition from moon.xml');
    expect(markup).toContain('>stars.xml<');
  });

  it('has no warnings to show when replacing built-in entries is all an import did', () => {
    const replaced = { kind: 'duplicate-id', file: 'imports/one/moon.xml', message: 'x', otherFile: 'core/moon.xml' };
    const markup = render([replaced]);
    expect(markup).toContain('1 built-in entry was replaced by the imported one.');
    expect(markup).not.toContain('Content warnings');
    expect(render([])).toBe('');
  });
});

describe('Content warnings: fixing a missing spell', () => {
  it('hands the drawer a Create spell action that opens the spell form for the pack that wrote the grant', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../ContentManager.jsx', import.meta.url), 'utf8');
    expect(source).toContain('onCreateSpell={startSpellFix}');
    expect(source).toContain('collectionStoragePath(record) === diag.file');
    expect(source).toContain('<CustomSpellModal');
  });
});

describe('Content warnings: a Background Feature nothing attaches', () => {
  const unattachable = (file) => ({
    kind: 'unattachable',
    file,
    message: "Ferry Rights (ID_HB_MC_BACKGROUND_FEATURE_FERRY_RIGHTS) is a Background Feature with no Background that grants it",
    detail: 'it cannot be added to anyone; add it as a custom feature instead',
    elementId: 'ID_HB_MC_BACKGROUND_FEATURE_FERRY_RIGHTS',
    elementName: 'Ferry Rights',
  });
  const renderOne = (diag, props = {}) => render([diag], { onConvertFeature: () => {}, ...props });

  it('offers Convert to feature when a pack wrote the file', () => {
    const markup = renderOne(unattachable('imports/homebrew-1/collection.xml'));
    expect(markup).toContain('Cannot be added to anyone');
    expect(markup).toContain('Convert to feature');
  });

  it('keeps to the advice for an uploaded file that is not a pack', () => {
    const markup = renderOne(unattachable('imports/upload-7/ferry.xml'));
    expect(markup).toContain('add it as a custom feature instead');
    expect(markup).not.toContain('Convert to feature');
  });

  it('holds the button while a conversion runs', () => {
    const markup = renderOne(unattachable('imports/homebrew-1/collection.xml'), { convertingKey: 'busy' });
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>Convert to feature<\/button>/);
  });

  it('is wired to the pack conversion in the content manager', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../ContentManager.jsx', import.meta.url), 'utf8');
    expect(source).toContain('onConvertFeature={convertFeature}');
    expect(source).toContain('convertFindingInPack({ api, store: localStore, finding: diag })');
  });
});

describe('Content warnings: a magic weapon with no base', () => {
  it('says what the item lacks and how to fix it', () => {
    const diag = {
      kind: 'missing-base',
      file: 'imports/upload-7/blades.xml',
      message: 'Cinder Edge (ID_HB_MC_MAGIC_ITEM_CINDER_EDGE) says it is a weapon but has no base weapon, so it cannot be wielded',
      detail: 'give it a base weapon, or make it with New element › Magic weapon or armor',
      elementId: 'ID_HB_MC_MAGIC_ITEM_CINDER_EDGE',
      elementName: 'Cinder Edge',
      missingType: 'Weapon',
    };
    const markup = render([diag], { onCreateSpell: () => {}, onConvertFeature: () => {} });
    expect(markup).toContain('Has no base weapon · 1');
    expect(markup).toContain('Cinder Edge');
    expect(markup).toContain('>blades.xml<');
    expect(markup).toContain('so it cannot be wielded');
    expect(markup).toContain('give it a base weapon');
    // Neither the spell nor the feature fix applies to it.
    expect(markup).not.toContain('<button');
  });
});
