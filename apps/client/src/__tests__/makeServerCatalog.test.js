import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  IMPORT_LIMITS,
  buildServerCatalog,
  formatCatalogSummary,
  labelFromFileName,
  labelFromFolderName,
} from '../../../../scripts/make-server-catalog.mjs';
import { CONTENT_IMPORT_LIMITS } from '../contentImport.js';
import { parseServerCatalog } from '../serverContent.js';

const script = fileURLToPath(new URL('../../../../scripts/make-server-catalog.mjs', import.meta.url));

let folder;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'server-catalog-'));
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

const touch = (...names) => {
  for (const name of names) {
    const path = join(folder, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '<synthetic/>');
  }
};

describe('make-server-catalog', () => {
  it('labels entries from their names', () => {
    expect(labelFromFileName('house-rules_2024.index')).toBe('House rules 2024');
    expect(labelFromFileName('extras.zip')).toBe('Extras');
    expect(labelFromFolderName('house-rules_v1.2')).toBe('House rules v1 2');
  });

  it('lists each content folder with every file under it, plus its top-level index', () => {
    touch(
      'core.index',
      'core/b/z.xml',
      'core/a.xml',
      'core/b/nested.index',
      'core/readme.md',
      'core/.git/config.xml',
      'core/a.xml:Zone.Identifier',
      'house-rules/feats.xml',
    );
    expect(buildServerCatalog(folder)).toEqual({
      version: 1,
      sources: [
        {
          id: 'core',
          label: 'Core',
          files: ['core.index', 'core/a.xml', 'core/b/nested.index', 'core/b/z.xml'],
        },
        { id: 'house-rules', label: 'House rules', files: ['house-rules/feats.xml'] },
      ],
    });
  });

  it('lists ZIP files and loose XML, and ignores everything else', () => {
    touch(
      'b-pack.zip',
      'loose one.xml',
      'notes.txt',
      'README.md',
      '.hidden.xml',
      '.github/workflow.xml',
      'loose one.xml:Zone.Identifier',
      'only-indexes/x.index',
      'catalog.json',
    );
    const notes = [];
    expect(buildServerCatalog(folder, { warn: (note) => notes.push(note) }).sources).toEqual([
      { id: 'b-pack.zip', label: 'B pack', url: 'b-pack.zip' },
      { id: 'loose one.xml', label: 'Loose one', files: ['loose one.xml'] },
    ]);
    expect(notes).toEqual([]);
  });

  it('skips a top-level index without a matching folder, with a note', () => {
    touch('lonely.index', 'core.index', 'core/a.xml');
    const notes = [];
    const catalog = buildServerCatalog(folder, { warn: (note) => notes.push(note) });
    expect(catalog.sources.map((entry) => entry.id)).toEqual(['core']);
    expect(notes).toEqual([expect.stringContaining('lonely.index')]);
  });

  it('warns when an entry is beyond the builder import limits', () => {
    for (let n = 0; n <= IMPORT_LIMITS.maxFiles; n += 1) touch(`many/f${n}.xml`);
    const notes = [];
    buildServerCatalog(folder, { warn: (note) => notes.push(note) });
    expect(notes).toEqual([expect.stringMatching(/^many: 2001 files/)]);
  });

  it('keeps its limits in step with the import', () => {
    expect(IMPORT_LIMITS).toEqual({
      maxFiles: CONTENT_IMPORT_LIMITS.maxFiles,
      maxFileBytes: CONTENT_IMPORT_LIMITS.maxFileBytes,
      maxTotalBytes: CONTENT_IMPORT_LIMITS.maxTotalBytes,
    });
  });

  it('writes catalog.json that the builder accepts', () => {
    touch('core.index', 'core/a.xml', 'extras.zip', 'stray.index');
    const result = spawnSync(process.execPath, [script, folder], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('2 entries');
    expect(result.stderr).toContain('stray.index');

    const text = readFileSync(join(folder, 'catalog.json'), 'utf8');
    const origin = 'http://192.168.1.20:8080';
    const base = `${origin}/tools/character-builder/server-content/`;
    const catalog = parseServerCatalog(text, { catalogUrl: `${base}catalog.json`, pageOrigin: origin });
    expect(catalog.sources).toEqual([
      {
        id: 'core',
        label: 'Core',
        location: `${base}catalog.json#core`,
        files: [
          { relativePath: 'core.index', url: `${base}core.index` },
          { relativePath: 'core/a.xml', url: `${base}core/a.xml` },
        ],
      },
      { id: 'extras.zip', label: 'Extras', location: `${base}catalog.json#extras.zip`, url: `${base}extras.zip` },
    ]);

    // Running it again replaces the file rather than listing it.
    execFileSync(process.execPath, [script, folder], { encoding: 'utf8', stdio: 'pipe' });
    expect(JSON.parse(readFileSync(join(folder, 'catalog.json'), 'utf8')).sources).toHaveLength(2);
  });

  it('writes nothing for a folder without content', () => {
    touch('readme.txt', 'lonely.index', 'indexes-only/a.index');
    const result = spawnSync(process.execPath, [script, folder], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(() => readFileSync(join(folder, 'catalog.json'))).toThrow();
    expect(result.stderr).toContain(
      [
        'Left out:',
        '  indexes-only: no .xml files inside',
        '  lonely.index: no folder of the same name holds its files',
        '  readme.txt: not a .xml, .index or .zip file',
      ].join('\n'),
    );
  });

  it('reports each top-level item left out, with its reason', () => {
    touch(
      '.hidden.xml',
      '.github/workflow.xml',
      'pack.xml:Zone.Identifier',
      'lonely.index',
      'indexes-only/a.index',
      'README.md',
      'catalog.json',
      'core.index',
      'core/a.xml',
      'extras.zip',
      'pack.xml',
    );
    const skipped = [];
    buildServerCatalog(folder, { skipped: (name, reason) => skipped.push({ name, reason }) });
    expect(skipped).toHaveLength(6);
    expect(skipped).toEqual(
      expect.arrayContaining([
        { name: '.hidden.xml', reason: 'hidden file or folder' },
        { name: '.github', reason: 'hidden file or folder' },
        { name: 'pack.xml:Zone.Identifier', reason: 'name contains ":" (a Windows side file)' },
        { name: 'lonely.index', reason: 'no folder of the same name holds its files' },
        { name: 'indexes-only', reason: 'no .xml files inside' },
        { name: 'README.md', reason: 'not a .xml, .index or .zip file' },
      ]),
    );
  });

  it('returns the same catalogue whether or not skipped items are collected', () => {
    touch('core.index', 'core/a.xml', 'extras.zip', 'pack.xml', 'notes.txt', 'stray.index', '.hidden/x.xml');
    const plain = JSON.stringify(buildServerCatalog(folder));
    const notes = [];
    const withSkipped = buildServerCatalog(folder, { warn: (note) => notes.push(note), skipped: () => {} });
    expect(JSON.stringify(withSkipped)).toBe(plain);
    expect(notes).toEqual([expect.stringContaining('stray.index')]);
  });

  it('formats a plain summary of what was listed and left out', () => {
    const catalog = {
      version: 1,
      sources: [
        { id: 'players', label: 'Players guide', files: Array.from({ length: 42 }, (_, n) => `players/${n}.xml`) },
        { id: 'extras pack.zip', label: 'Extras', url: 'extras%20pack.zip' },
        { id: 'loose.xml', label: 'Loose', files: ['loose.xml'] },
      ],
    };
    const skipped = [
      { name: 'stray.index', reason: 'no folder of the same name holds its files' },
      { name: 'README.md', reason: 'not a .xml, .index or .zip file' },
    ];
    expect(formatCatalogSummary({ catalogPath: '/srv/content/catalog.json', catalog, skipped })).toBe(
      [
        'Wrote /srv/content/catalog.json with 3 entries:',
        '  Players guide: 42 files',
        '  Extras: archive extras pack.zip',
        '  Loose: 1 file',
        'Left out:',
        '  stray.index: no folder of the same name holds its files',
        '  README.md: not a .xml, .index or .zip file',
        'Reload the builder to see the entries under Manage files, From this server.',
        'Run this script again after adding or removing files.',
      ].join('\n'),
    );
  });

  it('omits the left-out block when nothing was skipped, and uses the singular for one entry', () => {
    const catalog = { version: 1, sources: [{ id: 'a.xml', label: 'A', files: ['a.xml'] }] };
    expect(formatCatalogSummary({ catalogPath: 'catalog.json', catalog, skipped: [] })).toBe(
      [
        'Wrote catalog.json with 1 entry:',
        '  A: 1 file',
        'Reload the builder to see the entries under Manage files, From this server.',
        'Run this script again after adding or removing files.',
      ].join('\n'),
    );
  });

  it('lists at most 20 left-out items', () => {
    const catalog = { version: 1, sources: [{ id: 'a.xml', label: 'A', files: ['a.xml'] }] };
    const skipped = Array.from({ length: 23 }, (_, n) => ({ name: `note${n}.txt`, reason: 'not a .xml, .index or .zip file' }));
    const lines = formatCatalogSummary({ catalogPath: 'catalog.json', catalog, skipped }).split('\n');
    const block = lines.slice(lines.indexOf('Left out:') + 1, -2);
    expect(block).toHaveLength(21);
    expect(block[19]).toBe('  note19.txt: not a .xml, .index or .zip file');
    expect(block[20]).toBe('  …and 3 more');
  });

  it('prints the summary when run from the command line', () => {
    touch('core/a.xml', 'core/b.xml', 'notes.txt');
    const result = spawnSync(process.execPath, [script, folder], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      [
        `Wrote ${join(folder, 'catalog.json')} with 1 entry:`,
        '  Core: 2 files',
        'Left out:',
        '  notes.txt: not a .xml, .index or .zip file',
        'Reload the builder to see the entries under Manage files, From this server.',
        'Run this script again after adding or removing files.',
        '',
      ].join('\n'),
    );
  });
});
