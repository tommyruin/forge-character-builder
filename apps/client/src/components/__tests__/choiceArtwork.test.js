import { expect, it } from 'vitest';
import { choiceEmblem } from '../choiceArtwork';

const imported = (type, name) => choiceEmblem(type, { id: 'CUSTOM_ENTRY', name });

it.each([
  ['Race', 'Astral Elf', 'Elf'],
  ['Race', 'Sea Elf', 'Elf'],
  ['Race', 'ELF (Sea)', 'Elf'],
  ['Race', 'Moon–Elf', 'Elf'],
  ['Race', 'High Half-Elf', 'Half-Elf'],
  ['Race', 'Deep_Gnome', 'Gnome'],
  ['Race', 'Dragonborn (Gem)', 'Dragonborn'],
  ['Class', '  Bladesinger    WIZARD ', 'Wizard'],
  ['Background', 'Guild Artisan', 'Artisan'],
])('matches %s variant %s to %s', (type, variant, base) => {
  const expected = imported(type, base);
  expect(expected).toBeTruthy();
  expect(imported(type, variant)).toBe(expected);
});

it('prefers the exact rule ID, then the longest phrase within a category', () => {
  expect(choiceEmblem('Race', { id: 'ID_RACE_HALFELF', name: 'Elf' })).toBe('elf-ear');
  expect(imported('Race', 'Half Elf')).toBe('elf-ear');
  expect(imported('Race', 'Half Elf')).not.toBe(imported('Race', 'Elf'));
  expect(imported('Race', 'Fire Genasi')).not.toBe(imported('Race', 'Genasi'));
});

it.each([
  ['Race', 'Shelf'],
  ['Race', 'Orchid'],
  ['Race', 'Inhuman'],
  ['Race', 'Elf / Dwarf'],
  ['Race', '★'],
  ['Race', 'Moonborn'],
  ['Class', 'Sea Elf'],
  ['Background', 'Wizard'],
  ['Language', 'Elf'],
])('leaves unrelated or ambiguous %s names such as %s unmatched', (type, name) => {
  expect(imported(type, name)).toBeUndefined();
});

it('does not infer a family from unrelated rule IDs, book names or description text', () => {
  expect(choiceEmblem('Background', {
    id: 'ID_RACE_ELF', name: 'Wayfinder', detail: 'Sage', source: 'Soldier',
  })).toBeUndefined();
});
