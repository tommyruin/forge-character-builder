// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import useSelectionOptions from '../../hooks/useSelectionOptions';
import { $, $$, mount, type } from '../custom/__tests__/harness';
import SelectionRuleCard from '../SelectionRuleCard';

vi.mock('../../hooks/useSelectionOptions', () => ({ default: vi.fn() }));

const options = [
  { id: 'ID_RACE_ELF', name: 'Elf', source: 'Test book' },
  { id: 'custom', name: 'Moonborn', source: 'Test book' },
];

function cards(choiceType = 'Race') {
  return (
    <SelectionRuleCard
      characterId="example"
      rule={{ identifier: 'rule', name: 'Species', type: choiceType }}
      sectionLabel="Species"
      onSelect={vi.fn()}
      initiallyOpen
    />
  );
}

const renderCards = (choiceType) => renderToStaticMarkup(cards(choiceType));

beforeEach(() => {
  useSelectionOptions.mockReturnValue({ options });
});

it('keeps one book visible and a source in each option name, including a custom species', () => {
  const html = renderCards();
  expect(html).toContain('class="fcb-common-source">Test book');
  expect(html.match(/class="sr-only">Test book/g)).toHaveLength(2);
  expect(html).not.toContain('undefined');
  expect(html).toContain('>Moonborn<');
});

it('shows a separate book on each card when sources differ', () => {
  useSelectionOptions.mockReturnValue({
    options: [options[0], { ...options[1], source: 'Custom pack' }],
  });
  const html = renderCards();
  expect(html).not.toContain('fcb-common-source');
  expect(html).toContain('class="fcb-option-subtitle">Test book');
  expect(html).toContain('class="fcb-option-subtitle">Custom pack');
});

it('uses the same text layout for other choice types', () => {
  const html = renderCards('Language');
  expect(html.match(/class="fcb-option-title"/g)).toHaveLength(2);
  expect(html).not.toContain('fcb-choice-emblem');
  expect(html).toContain('class="fcb-common-source">Test book');
});

it('keeps custom options without a source readable alongside named books', () => {
  const name = 'Envoy of the River That Runs Between the Stars';
  useSelectionOptions.mockReturnValue({ options: [options[0], { id: 'envoy', name }] });
  const html = renderCards('Background');
  expect(html).toContain(name);
  expect(html).not.toContain('fcb-common-source');
  expect(html.match(/class="fcb-option-subtitle"/g)).toHaveLength(1);
  expect(html).not.toContain('undefined');
});

it('filters imported choices by source and detail and groups the visible book', async () => {
  useSelectionOptions.mockReturnValue({
    options: [
      ...options,
      ...Array.from({ length: 7 }, (_, i) => ({
        id: String(i), name: 'Clan ' + i, source: 'Custom pack', detail: i === 2 ? 'Forest' : '',
      })),
    ],
  });
  await mount(cards());
  const field = $('.fcb-option-search input');
  await type(field, '  PACK ');
  expect($$('.fcb-option-row')).toHaveLength(7);
  expect($$('.fcb-choice-emblem')).toHaveLength(1);
  expect($('.fcb-common-source').textContent).toBe('Custom pack');
  await type(field, 'forest');
  expect($$('.fcb-option-row')).toHaveLength(1);
  expect($('.fcb-option-title').textContent).toBe('Clan 2');
  await type(field, '');
  expect($$('.fcb-option-row')).toHaveLength(9);
  expect($('.fcb-rule-trigger .fcb-choice-emblem')).toBeNull();
  expect($('.fcb-common-source')).toBeNull();
});

it('shares matching artwork across sources without adding letters or changing names', async () => {
  useSelectionOptions.mockReturnValue({
    options: [
      options[0],
      { id: 'custom-elf', name: 'Elf' },
      { id: 'custom-label', name: '  (Émissaire)' },
      { id: 'custom-symbol', name: '★' },
    ],
  });
  await mount(cards());
  const marks = $$('.fcb-option-main .fcb-choice-emblem');
  expect(marks).toHaveLength(4);
  expect(marks.every((mark) => !mark.textContent && mark.getAttribute('aria-hidden') === 'true')).toBe(true);
  const motifs = marks.map((mark) => mark.style.maskImage);
  expect(motifs[1]).toBe(motifs[0]);
  expect(motifs[2]).not.toBe(motifs[0]);
  expect(motifs[3]).toBe(motifs[2]);
  expect(motifs.every((motif) => motif.startsWith('url(') && !motif.includes('undefined'))).toBe(true);
  expect($$('.fcb-option-title').map((title) => title.textContent)).toEqual(['Elf', 'Elf', '  (Émissaire)', '★']);
});

it.each(['Race', 'Class', 'Background'])('shows a single category emblem for unmatched %s choices', async (kind) => {
  useSelectionOptions.mockReturnValue({
    options: [options[1], { id: 'custom-2', name: 'Starborn' }],
  });
  await mount(cards(kind));
  expect($$('.fcb-rule-trigger .fcb-choice-emblem')).toHaveLength(1);
  expect($('.fcb-option-main .fcb-choice-emblem')).toBeNull();
  expect($('.fcb-option-grid').hasAttribute('data-gallery')).toBe(false);
});

it('keeps matching illustrations after filtering down to imported variants', async () => {
  useSelectionOptions.mockReturnValue({
    options: [
      ...options,
      { id: 'astral', name: 'Astral Elf', source: 'Atlas' },
      { id: 'sea', name: 'Sea Elf', source: 'Atlas' },
      ...Array.from({ length: 5 }, (_, i) => ({ id: String(i), name: 'Clan ' + i })),
    ],
  });
  await mount(cards());
  const elf = $('.fcb-option-main .fcb-choice-emblem').style.maskImage;
  await type($('.fcb-option-search input'), 'atlas');
  expect($('.fcb-rule-trigger .fcb-choice-emblem')).toBeNull();
  expect($$('.fcb-option-main .fcb-choice-emblem').map((el) => el.style.maskImage)).toEqual([elf, elf]);
  expect($('.fcb-common-source').textContent).toBe('Atlas');
});
