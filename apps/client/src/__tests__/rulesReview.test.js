// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createEmptyLibrary, replaceLibraryFiles } from '@forge-cb/engine';
import { checkContentFile } from '../../../../packages/engine/src/content/pack-check';
import ContentImportReview from '../components/ContentImportReview';
import { summariseRulesImport } from '../contentImport';

const file = (relativePath, xml) => ({ relativePath, bytes: new TextEncoder().encode(xml) });

const rule = (id, value) => `<element id="${id}" type="Feat" name="Ripple"><description>${value}</description></element>`;
const rules = (...elements) => `<elements>${elements.join('')}</elements>`;
const render = (summary, files) => renderToStaticMarkup(createElement(ContentImportReview, {
  review: { summary, resolved: { files, source: { label: 'Pond' } } },
}));

describe('rules source preview', () => {
  it('matches the engine winner across folders, separating exact copies and unrelated names', async () => {
    const first = rules(rule('A', 1), rule('B', 2), rule('C', 3));
    const second = rules(rule('A', 7), rule('B', 2), rule('D', 3));
    const files = [file('a.xml', first), file('a/z.xml', second)];
    const summary = await summariseRulesImport(files);
    const library = createEmptyLibrary();
    replaceLibraryFiles(library, [['imports/pond/a.xml', first], ['imports/pond/a/z.xml', second]]);
    expect(summary.duplicates).toBe(1);
    expect(summary.conflicts).toEqual([{
      id: 'A', name: 'Ripple', type: 'Feat', files: ['a.xml', 'a/z.xml'], used: 'a.xml',
    }]);
    expect(library.byId.get('A').declaredBy).toBe('imports/pond/' + summary.conflicts[0].used);
    const markup = render(summary, files);
    expect(markup).toContain('<details><summary>Rule conflicts (1)');
    expect(markup).toContain('1 exact duplicate.');
    expect(markup).toContain('Uses a.xml');
  });

  it('counts each displaced library entry once and keeps a later installed source ahead', async () => {
    const library = createEmptyLibrary();
    replaceLibraryFiles(library, [
      ['core/base.xml', rules(rule('A', 0))],
      ['imports/pond/old.xml', rules(rule('B', 0))],
      ['imports/wood/leaf.xml', rules(rule('C', 0))],
    ]);
    const check = vi.fn((request) => checkContentFile(library, request));
    const files = [file('one.xml', rules(rule('A', 1), rule('B', 2), rule('C', 3))),
      file('two.xml', rules(rule('A', 2), rule('C', 4)))];
    const summary = await summariseRulesImport(files, undefined, 'pond', check);
    expect(check).toHaveBeenCalledOnce();
    expect(summary.replaced).toBe(2);
    expect(summary.conflicts.find(({ id }) => id === 'C').used).toBe('leaf.xml, already in your library');
    expect(render(summary, files)).toContain('Replaces 2 entries in your library.');
  });

  it('reads each file once and limits a long list to 100 conflicting entries', async () => {
    const read = vi.fn();
    const files = Array.from({ length: 800 }, (_, i) => {
      const xml = rules(...Array.from({ length: i < 600 ? 34 : 33 }, (_, j) => rule(`r${i < 8 ? i % 4 : i}-${j}`, i)));
      const candidate = file(`${i}.xml`, xml);
      return { relativePath: candidate.relativePath, get bytes() { read(i); return candidate.bytes; } };
    });
    const library = createEmptyLibrary();
    const check = vi.fn((request) => checkContentFile(library, request));
    const summary = await summariseRulesImport(files, undefined, 'pond', check);
    expect(check).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledTimes(800);
    expect(summary.total).toBe(27000);
    expect(summary.conflictCount).toBe(136);
    expect(summary.conflicts).toHaveLength(100);
    const markup = render(summary, files);
    expect(markup.match(/Uses /g)).toHaveLength(100);
    expect(markup).toContain('36 more not shown.');
  }, 15000);

  it('counts direct definitions across files, excluding manifests, comments and references', async () => {
    const summary = await summariseRulesImport([
      file('data.index', '<index><files/></index>'),
      file('one.xml', '<elements><element type="Spell" /><element type="Feat"><element type="Spell"/></element></elements>'),
      file('two.xml', '<elements><!-- <element type="Spell"/> --><element type="Feat"/></elements>'),
      file('unknown.xml', '<character/>'),
    ]);
    expect(summary.total).toBe(3);
    expect(render(summary, [])).not.toContain('Rule conflicts');
    expect(summary.counts).toEqual([['Feat', 2], ['Spell', 1]]);
    expect([...summary.unreadable]).toEqual(['unknown.xml']);
  });

  it('honours Cancel even if the resolver has already finished', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(summariseRulesImport([file('a.xml', '<elements/>')], controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
});
