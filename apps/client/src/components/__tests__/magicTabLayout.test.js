import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
  new URL('../tabs/MagicTab.jsx', import.meta.url),
  'utf8',
);
const browserSource = readFileSync(
  new URL('../tabs/magic/SpellBrowser.jsx', import.meta.url),
  'utf8',
);
const detailSource = readFileSync(
  new URL('../tabs/magic/SpellDetails.jsx', import.meta.url),
  'utf8',
);
const resourceSource = readFileSync(
  new URL('../tabs/magic/spellResource.js', import.meta.url),
  'utf8',
);
const navigationSource = readFileSync(
  new URL('../tabs/magic/magicTabNavigation.js', import.meta.url),
  'utf8',
);
const descriptionSource = readFileSync(
  new URL('../DescriptionPanel.jsx', import.meta.url),
  'utf8',
);
const cssSource = readFileSync(
  new URL('../../index.css', import.meta.url),
  'utf8',
);

describe('MagicTab compact layout', () => {
  it('reflows narrow prepared-spell columns inside Split View', () => {
    expect(cssSource).toMatch(
      /\.fcb-magic-stack\s*\{[^}]*container:\s*fcb-magic-primary\s*\/\s*inline-size;/s,
    );
    expect(cssSource).toMatch(
      /@container fcb-magic-primary \(max-width:\s*700px\)[\s\S]*?\.fcb-mobile-list-table,\s*\.fcb-mobile-list-table tbody\s*\{[^}]*display:\s*block;/s,
    );
    expect(cssSource).toMatch(
      /@container fcb-magic-primary \(max-width:\s*700px\)[\s\S]*?\.fcb-mobile-list-table tr\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto;/s,
    );
    expect(cssSource).toMatch(
      /@container fcb-magic-primary \(max-width:\s*700px\)[\s\S]*?\.fcb-mobile-list-table \.fcb-mobile-list-actions\s*\{[^}]*grid-column:\s*2;/s,
    );
  });

  it('separates spell choices from each caster prepared or known panel', () => {
    const chooseStart = source.indexOf("{activeTab === 'choose' && (");
    const casterStart = source.indexOf('{activeCaster && (', chooseStart);
    const chooseView = source.slice(chooseStart, casterStart);
    const casterView = source.slice(casterStart);

    expect(navigationSource).toContain("key: 'choose'");
    expect(navigationSource).toContain("label: 'Choose spells'");
    expect(navigationSource).toContain(
      "caster.requiresPreparation ? 'Prepare' : 'Known'",
    );
    expect(chooseView).toContain('data-testid="choose-spells-view"');
    // The selected rule opens its browser directly in the same panel.
    expect(chooseView).toContain('ruleGroups.find');
    expect(chooseView).toContain('<SpellBrowser');
    expect(source).not.toContain('fcb-rule-trigger');
    expect(source).not.toContain('fcb-rule-options');
    expect(chooseView).not.toContain("'Prepared spells'");
    expect(chooseView).not.toContain("'Known spells'");
    expect(casterView).toContain("'Prepared spells'");
    expect(casterView).toContain("'Known spells'");
    expect(casterView).not.toContain('<SpellBrowser');
    expect(chooseView).toContain('label="Spell choice"');
    expect(chooseView).not.toContain('fcb-panel-header');
    expect(casterView).toContain('label="Spell level"');
    expect(source).not.toContain('activeCasterRules');
    expect(source).not.toContain("activeTab === 'other'");
    expect(source).not.toContain('aria-controls={`magic-panel-${t.key}`}');
  });

  it('keeps caster context and Add a spell with the caster destination', () => {
    const summaryStart = source.indexOf('className="fcb-caster-summary"');
    const summaryEnd = source.indexOf('</div>', summaryStart);
    const summary = source.slice(summaryStart, summaryEnd);
    const chooseHeader = source.slice(
      source.indexOf('data-testid="choose-spells-view"'),
      source.indexOf('<SpellBrowser'),
    );
    const casterHeading = source.indexOf("'Prepared spells'");
    const casterHeaderStart = source.lastIndexOf('<header', casterHeading);
    const casterHeaderEnd = source.indexOf('</header>', casterHeading);
    const casterHeader = source.slice(casterHeaderStart, casterHeaderEnd);
    const emptyHeading = source.indexOf('>No spellcasting</h2>');
    const emptyHeaderStart = source.lastIndexOf('<header', emptyHeading);
    const emptyHeaderEnd = source.indexOf('</header>', emptyHeading);
    const emptyHeader = source.slice(emptyHeaderStart, emptyHeaderEnd);

    expect(summary).toContain('ABILITY_ABBREVIATIONS');
    expect(summary).toContain('ATK');
    expect(summary).toContain('DC <strong>');
    // The summary sits in the Magic bar (top right, under the workspace stat
    // pills) and renders exactly once, on every view including Choose spells.
    expect(
      source.match(/<CasterSummary caster=\{summaryCaster\} \/>/g),
    ).toHaveLength(1);
    expect(source).toContain('const summaryCaster = activeCaster ?? liveCasters[0]');
    const summaryUsage = source.indexOf(
      '<CasterSummary caster={summaryCaster} />',
    );
    const barStart = source.indexOf('<WorkspaceBand className="fcb-magic-subbar"');
    expect(barStart).toBeGreaterThan(-1);
    expect(summaryUsage).toBeGreaterThan(barStart);
    expect(summary).not.toContain('addSpellAction');
    expect(summary).not.toContain('Add a spell');
    expect(chooseHeader).toContain(
      'liveCasters.length === 0 && addSpellAction()',
    );
    expect(casterHeader).toContain('addSpellAction()');
    expect(emptyHeader).toContain('addSpellAction()');
  });

  it('keeps spell choice progress in the picker or beside a single choice', () => {
    expect(source).toContain('`${used} of ${rule.selectionCount}`');
    expect(source).toContain('`level ${rule.requiredLevel}`');
    expect(source).toContain('ruleGroups.length > 1 ? group.label : null');
    expect(source).toMatch(/chooseNavItems\.length === 1 && \([\s\S]{0,250}spell-picks-available/);
    expect(source).toContain('data-testid="spell-picks-available"');
    expect(source).toContain('{used} of {rule.selectionCount} selected');
    expect(source).not.toContain('to pick');
    expect(browserSource).not.toContain('spell-picks-available');
    expect(browserSource).not.toContain('Available{');
  });

  it('announces a learned spell only after both spell views refresh', () => {
    expect(browserSource).toContain(
      'const [browseResult, casterResult] = await Promise.all',
    );
    expect(browserSource).toContain(
      'if (!browseResult || (onLearned && !casterResult)) return;',
    );
    expect(browserSource.indexOf('if (!browseResult')).toBeLessThan(
      browserSource.indexOf('Learned <strong>'),
    );
  });

  it('keeps spell points optional while preserving the slot fallback', () => {
    expect(source).toContain('data-testid="spell-points-option"');
    expect(source).not.toContain('data-testid="spell-points-toggle"');
    expect(source).toContain('Enabled under Manage / Optional rules');
    expect(source).toContain('data-testid="spell-point-cost-table"');
    expect(source).toContain('<table');
    expect(source).toContain('<th scope="row">Cost</th>');
    expect(source).not.toContain('aria-label="Use spell points"');
    expect(source).toContain('spellResourceDisplay(caster)');
    expect(resourceSource).toContain("caster.resource?.mode === 'spellPoints'");
    expect(resourceSource).toContain('Shared spell point pool');
    expect(resourceSource).toContain("label: 'SLOTS'");
    expect(source).toContain('Pact Magic remains');
    expect(source).toContain('slot-based.');
  });

  it('preserves the primary pane position when changing known spell ranks', () => {
    expect(source).toContain('setSpellLevelTab(level);');
    expect(source).not.toMatch(
      /setSpellLevelTab\(level\);\s*resetPrimaryScroll\(\);/s,
    );
  });

  it('jumps mobile spell information into view and restores the spell-list position', () => {
    expect(source).toContain('useMobileDescriptionNavigation');
    expect(source).toContain('const {');
    expect(source).toContain('inspect: inspectSpell');
    expect(source).toContain('descriptionPanelProps');
    expect(source).toContain('returnLabel="Back to spell list"');
    expect(source).toContain('detailsLabel="Spell details"');
    expect(descriptionSource).toContain('onReturn');
    expect(descriptionSource).toContain('onContentReady');
    expect(descriptionSource).toContain('onContentReady(panelRef.current)');
    expect(descriptionSource).toContain('tabIndex={onReturn ? -1 : undefined}');
    expect(descriptionSource).toContain('aria-label={returnLabel}');
    expect(descriptionSource).toContain('data-testid="description-return"');
  });

  it('keeps the spell filter mounted while narrowing its results', () => {
    expect(browserSource).toContain(
      'const activeLevelSpells = browse.spells.filter',
    );
    expect(browserSource).toContain('activeLevelSpells.length > 8');
    expect(browserSource).not.toContain(
      'visible.length + (filter ? 1 : 0) > 8',
    );
  });

  it('renders complete spell detail metadata for a selected spell', () => {
    expect(source).toContain('<SpellDetails');
    expect(browserSource).toContain('onSpellDetails');
    expect(source).toContain('inspectedSpell');
    expect(source).toContain('Spell details');
    expect(detailSource).toContain('spell.range');
    expect(detailSource).toContain('spell.duration');
    expect(detailSource).toContain('spell.description');
    expect(detailSource).toContain('Casting Time');
    expect(detailSource).toContain('Components');
    expect(detailSource).toContain('Duration');
  });

  it('renders casting metadata inside the styled description, not a plain list below', () => {
    // The school/level headline and bold Casting Time / Range / Components /
    // Duration lines are composed into the ContentRenderer content so they get
    // the homebrewery styling; a separate unstyled dl below the card read as
    // dumped raw text.
    expect(detailSource).toContain('composedContent');
    expect(detailSource).toMatch(/content=\{composedContent\}/);
    expect(detailSource).toContain('<p class="spell-meta-line"><strong>${label}:</strong>');
    expect(detailSource).not.toContain('<dl');
    expect(detailSource).not.toContain('spell-detail-metadata');
    // The metadata block carries a styled gap before the spell text begins.
    expect(detailSource).toContain('<div class="spell-meta">');
    const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.fcb-rich-text \.fcb-spell-meta\s*\{[^}]*margin-bottom:/s);
    expect(css).toMatch(/:not\(\s*\.fcb-spell-meta-line\s*\)/s);
  });

  it('marks a feature caster as granted rather than prepared', () => {
    // Magic Initiate and its kin project as a slotless "feature" caster:
    // nothing to prepare and nothing to remove. The prepare counter, the
    // Prepared column and the toggles all key off requiresPreparation, which a
    // feature caster never sets; the caption is what needs the kind guard.
    expect(source).toContain("activeCaster.kind === 'feature'");
    expect(source).toContain('Granted by feature. Always ready.');
    // Remove follows the engine's per-row DM-grant mark, which a feature
    // caster's spells never carry.
    expect(source).toContain('spell.dmGrant === true');
    expect(source).toContain('Free casting: ${spell.usage}');
  });

  it('captions the DM-grant block as granted spells', () => {
    // The engine's "Additional Spells" block reports kind "feature" (no
    // slots, nothing to prepare); its rows carry the DM-grant mark, so they
    // keep Remove, and its caption does not claim a feature granted them.
    expect(source).toContain("const GRANTED_CASTER_NAME = 'Additional Spells'");
    expect(source).toContain('Granted spells. Always ready.');
  });

  it('derives the free-cast sentence from the spells that carry a usage', () => {
    // Only some feature grants promise a free cast: a tiefling's Infernal
    // Legacy, Armor of Shadows and the cantrip-only grants carry no usage, so
    // the old unconditional "the level 1 spell can be cast once per long rest"
    // claim was wrong for them. The sentence now hangs off the usage values
    // actually present on the caster's known spells.
    expect(source).not.toContain('the level 1 spell can');
    expect(source).toMatch(
      /const featureUsages = \[\s*\.\.\.new Set\(\s*\(activeCaster\?\.knownSpells \?\? \[\]\)\.map\(\(s\) => s\.usage\)\.filter\(Boolean\),/,
    );
    expect(source).toMatch(/featureUsages\.length > 0 &&/);
    expect(source).toContain('Spells marked ${featureUsages.join(');
    expect(source).toContain(
      'can be cast once per long rest without a spell slot.',
    );
  });

  it('gives an at-will grant its own caption sentence', () => {
    // "At will, no slot" is not a per-rest allowance, so it stays out of the
    // once-per-long-rest sentence.
    expect(source).toContain("const AT_WILL_USAGE = 'At will, no slot'");
    expect(source).toMatch(/\]\.filter\(\(usage\) => usage !== AT_WILL_USAGE\)/);
    expect(source).toContain(
      'can be cast without a spell slot as often as you like.',
    );
  });

  it('notes a class spell a feature also gives beside its Prepare toggle', () => {
    // 2014 Magic Initiate on a Druid: the class list still carries the feat's
    // spell and preparing it adds slot casting, so the toggle stays beside the
    // note, which names the feature from the feature caster's grantedBy. A
    // 2024 grant the engine marks with preparedThrough takes the other branch
    // (preparedThrough.test.jsx).
    expect(source).toMatch(
      /if \(caster\.kind !== 'feature'\) continue;[\s\S]*?spell\.grantedBy\?\.name/,
    );
    expect(source).toMatch(
      /classSpell && !preparedThrough\s*\?\s*knownFromFeature\.get\(spell\.id\)/,
    );
    expect(source).toContain('data-testid="spell-known-from-feature"');
    expect(source).toContain('Known from {knownFrom}');
    const branch = source.slice(
      source.indexOf(') : knownFrom ? ('),
      source.indexOf("'Prepared'", source.indexOf(') : knownFrom ? (')) + 40,
    );
    expect(branch).toContain('togglePrepared(activeCaster, spell)');
  });

  it('keeps the prepared-spell limit warning visible on the client path', () => {
    expect(source).toContain('data-testid="prepare-limit-popup"');
    expect(source).toContain('can prepare at most');
    expect(source).toContain('currentPreparedCount >= caster.prepareCount');
  });

  it('pins the sub-tab row so short content cannot open a gap below the band', () => {
    // The sub-tabbed layouts fill their pane, and implicit auto grid rows
    // stretch into that height: with short content (Prepare Spells) the
    // leftover space landed in the band row as a large empty gap.
    const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
    expect(css).toMatch(
      /\.fcb-builder-layout\.fcb-has-subtabs\s*\{[^}]*grid-template-rows:\s*auto minmax\(0,\s*1fr\);/s,
    );
  });

  it('sits the school and source filters side by side in one row', () => {
    expect(browserSource).toMatch(
      /fcb-spell-filter-row[\s\S]{0,600}Filter by school[\s\S]{0,900}Filter by source/,
    );
    const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
    expect(css).toMatch(
      /\.fcb-spell-filter-row\s*\{[^}]*display:\s*flex;/s,
    );
    expect(css).toMatch(
      /\.fcb-spell-filter-row\s*>\s*\.fcb-select\s*\{[^}]*flex:\s*1 1 0;/s,
    );
  });

  // The two below guard defects that only appear with content a default SRD
  // character does not have --- several view tabs need multiple casters,
  // and a second filter select needs a second spell source --- so the browser
  // sweep in scripts/verify-combined-browser.mjs cannot reach them. They are
  // layout contracts either way, so they are asserted against the source.

  it('never lets a view tab label paint outside its own segment', () => {
    // Segments split the row evenly, so a long label gets a fixed slice
    // however many tabs there are. `.fcb-tab` is `overflow: visible`, which
    // let a long caster label run past the window instead of stopping at
    // the segment edge. The compact labels are the fix; the clip is the floor.
    expect(navigationSource).toContain('compactLabel');
    expect(source).toMatch(
      /fcb-tab-label--full[\s\S]{0,120}fcb-tab-label--compact/,
    );
    const segmentRule = cssSource.match(
      /\.fcb-segmented-tabs \.fcb-tab\s*\{([^}]*)\}/s,
    )?.[1];
    expect(segmentRule).toBeDefined();
    expect(segmentRule).toMatch(/overflow:\s*hidden;/);
    expect(segmentRule).toMatch(/text-overflow:\s*ellipsis;/);
    expect(segmentRule).toMatch(/min-width:\s*0;/);
  });

  it('lets the spell browser toolbar wrap rather than crush its search box', () => {
    // A blanket `.fcb-toolbar { flex-wrap: nowrap }` in the mobile block forced
    // the search field and the filter row onto one line. The field was the only
    // item that could shrink, so it collapsed to an untypable ~22px and the
    // trailing select was cut off past the window edge.
    const mobileBlock = cssSource.slice(
      cssSource.indexOf('@media (max-width: 820px)'),
    );
    expect(mobileBlock).not.toMatch(
      /(?<!-)\n\s*\.fcb-toolbar\s*\{[^}]*flex-wrap:\s*nowrap;/s,
    );
    // A floor under the field, and content-sized bases so the two share a line
    // when they fit and wrap when they do not.
    expect(cssSource).toMatch(
      /\.fcb-toolbar\s*>\s*\.fcb-input\s*\{[^}]*min-width:/s,
    );
    expect(cssSource).toMatch(
      /\.fcb-spell-filter-row\s*\{[^}]*min-width:\s*0;/s,
    );
  });
});
