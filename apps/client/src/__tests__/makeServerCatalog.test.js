import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildServerCatalog,
  labelFromFileName,
} from '../../../../scripts/make-server-catalog.mjs';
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
  it('labels entries from their file names', () => {
    expect(labelFromFileName('house-rules_2024.index')).toBe('House rules 2024');
    expect(labelFromFileName('extras.zip')).toBe('Extras');
  });

  it('lists top-level index and ZIP files, leaving XML to the indexes', () => {
    touch('b-pack.zip', 'a book.index', 'loose.xml', 'notes.txt', '.hidden.index', 'a book/feats.xml');
    expect(buildServerCatalog(folder)).toEqual({
      version: 1,
      sources: [
        { id: 'a book.index', label: 'A book', url: 'a%20book.index' },
        { id: 'b-pack.zip', label: 'B pack', url: 'b-pack.zip' },
      ],
    });
  });

  it('lists top-level XML only when there are no index files', () => {
    touch('feats.xml', 'spells.XML', 'feats.zip');
    expect(buildServerCatalog(folder).sources).toEqual([
      { id: 'feats.zip', label: 'Feats (zip)', url: 'feats.zip' },
      { id: 'feats.xml', label: 'Feats (xml)', url: 'feats.xml' },
      { id: 'spells.XML', label: 'Spells', url: 'spells.XML' },
    ]);
  });

  it('writes catalog.json that the builder accepts', () => {
    touch('core.index', 'extras.zip');
    const output = execFileSync(process.execPath, [script, folder], { encoding: 'utf8' });
    expect(output).toContain('2 entries');

    const text = readFileSync(join(folder, 'catalog.json'), 'utf8');
    const origin = 'http://192.168.1.20:8080';
    const catalog = parseServerCatalog(text, {
      catalogUrl: `${origin}/tools/character-builder/server-content/catalog.json`,
      pageOrigin: origin,
    });
    expect(catalog.sources.map((entry) => entry.url)).toEqual([
      `${origin}/tools/character-builder/server-content/core.index`,
      `${origin}/tools/character-builder/server-content/extras.zip`,
    ]);

    // Running it again replaces the file rather than listing it.
    execFileSync(process.execPath, [script, folder], { encoding: 'utf8' });
    expect(JSON.parse(readFileSync(join(folder, 'catalog.json'), 'utf8')).sources).toHaveLength(2);
  });

  it('writes nothing for a folder without content files', () => {
    touch('readme.txt');
    expect(() => execFileSync(process.execPath, [script, folder], { stdio: 'pipe' })).toThrow();
    expect(() => readFileSync(join(folder, 'catalog.json'))).toThrow();
  });
});
