// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { summariseRulesImport } from '../contentImport';

const file = (relativePath, xml) => ({ relativePath, bytes: new TextEncoder().encode(xml) });

describe('rules source preview', () => {
  it('counts direct definitions across files, excluding manifests, comments and references', async () => {
    const summary = await summariseRulesImport([
      file('data.index', '<index><files/></index>'),
      file('one.xml', '<elements><element type="Spell" /><element type="Feat"><element type="Spell"/></element></elements>'),
      file('two.xml', '<elements><!-- <element type="Spell"/> --><element type="Feat"/></elements>'),
      file('unknown.xml', '<character/>'),
    ]);
    expect(summary.total).toBe(3);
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
