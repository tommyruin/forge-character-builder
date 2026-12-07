import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  IMPORT_LIMITS,
  buildServerCatalog,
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
  });
});
