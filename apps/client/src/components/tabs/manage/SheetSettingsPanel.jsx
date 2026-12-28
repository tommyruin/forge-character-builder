import { useEffect, useId } from 'react';
import { api } from '../../../api';
import useSheetTemplateSetting from '../../../hooks/useSheetTemplateSetting';
import useSheetColoursSetting from '../../../hooks/useSheetColoursSetting';
import useSheetFontsSetting from '../../../hooks/useSheetFontsSetting';
import useSheetPagesSetting from '../../../hooks/useSheetPagesSetting';
import useSheetAbilitySetting from '../../../hooks/useSheetAbilitySetting';
import useSheetLayoutOptionsSetting from '../../../hooks/useSheetLayoutOptionsSetting';
import { effectiveSheetLayout } from '../../../sheetLayoutOptionsSetting.js';
import FilterSelect from '../../FilterSelect';
import InfoTip from '../../InfoTip';
import { ensureSheetFontFaces, sheetFaceFontFamily } from '../../../sheetFontFaces.js';
import { useWorkspace } from '../../WorkspaceContext';

const TEMPLATE_SET_LABELS = {
  2014: 'Classic layout for the 2014 rules: ability scores, saving throws and skills in their own columns.',
  '2024-hybrid': '2024 Hybrid: a narrow ability column with separate saving throws and skills.',
  2024: 'Layout for the 2024 rules: each ability carries its saving throw and skills.',
};

const PART_LABELS = {
  accent: 'Frames & ribbons',
  lines: 'Lines & ornaments',
  text: 'Text',
};

const PART_TIPS = {
  accent: "Colours the sheet's borders, title ribbons and shields.",
  lines: 'Colours the inner rules, ornaments and small captions.',
  text: 'Colours the labels and the values written into the sheet.',
};

const ROLE_LABELS = {
  titles: 'Titles',
  captions: 'Captions',
  body: 'Body text',
  numbers: 'Numbers',
};

const ROLE_TIPS = {
  titles: 'The section names and ribbon titles.',
  captions: 'The small labels beside fields.',
  body: 'Features, descriptions and most values.',
  numbers: 'Ability scores, armor class, hit points and similar figures.',
};

/** @param {readonly [number, number, number]} rgb */
function cssColor([red, green, blue]) {
  return `rgb(${Math.round(red * 255)}, ${Math.round(green * 255)}, ${Math.round(blue * 255)})`;
}

// A swatch takes its colour through a custom property, which React's style type does not list.
/** @param {readonly [number, number, number]} rgb */
function swatchStyle(rgb) {
  return /** @type {import('react').CSSProperties} */ ({ '--fcb-swatch': cssColor(rgb) });
}

/** A heading with an (i) beside it that explains the choices below. */
function TipHeading({ label, tip }) {
  return (
    <div className="fcb-sheet-colour-part">
      <h3>{label}</h3>
      <InfoTip label={label} text={tip} />
    </div>
  );
}

/**
 * Optional changes to the character page's layout. Each switch shows what the
 * chosen layout prints; flipping it stores an explicit choice, which holds
 * across layouts until the reader returns to the layout's own default.
 */
function LayoutOptions({ templateSet }) {
  const { options, setOptions } = useSheetLayoutOptionsSetting();
  const layout = effectiveSheetLayout(templateSet, options);
  const splitHintId = useId();
  const topHintId = useId();
  const readableHintId = useId();
  return (
    <div className="fcb-sheet-layout-options space-y-2" role="group" aria-label="Layout options">
      <h3 className="fcb-sheet-colour-part">Paper</h3>
      <div className="fcb-sheet-set-toggle" role="group" aria-label="Paper">
        {['letter', 'a4'].map((paper) => (
          <button
            key={paper}
            type="button"
            className={`fcb-sheet-set-option${paper === options.paper ? ' is-active' : ''}`}
            onClick={() => setOptions({ paper })}
            aria-pressed={paper === options.paper}
          >
            {paper === 'letter' ? 'Letter' : 'A4'}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            role="switch"
            checked={options.editableFields}
            onChange={(event) => setOptions({ editableFields: event.target.checked })}
          />
          <span>Editable fields</span>
        </label>
        <InfoTip label="Editable fields" text="Edit names, numbers and tick boxes in the downloaded PDF. Feature and card descriptions stay fixed." />
      </div>
      <h3 className="fcb-sheet-colour-part">Layout options</h3>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          aria-label="Compact top row"
          aria-describedby={topHintId}
          checked={layout.top}
          onChange={(event) => setOptions({ top: event.target.checked })}
        />
        <span>
          <span className="block">Compact top row</span>
          <span id={topHintId} className="fcb-muted-copy block">
            {templateSet === '2014'
              ? 'Initiative beside the proficiency bonus, and hit dice split into maximum and spent'
              : 'Armor class in one box with the armor and resistances, beside hit points and hit dice, with separate species, class and level'}
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          aria-label="Split feature boxes"
          aria-describedby={splitHintId}
          checked={layout.split}
          onChange={(event) => setOptions({ split: event.target.checked })}
        />
        <span>
          <span className="block">Split feature boxes</span>
          <span id={splitHintId} className="fcb-muted-copy block">
            Separate boxes for class features, subclass features and feats
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          aria-label="Readable body"
          aria-describedby={readableHintId}
          checked={layout.readable}
          onChange={(event) => setOptions({ readable: event.target.checked })}
        />
        <span>
          <span className="block">Readable body</span>
          <span id={readableHintId} className="fcb-muted-copy block">
            {templateSet === '2014'
              ? 'Larger captions, roomier skills and six attack rows'
              : 'Larger captions and attack notes'}
          </span>
        </span>
      </label>
      {(options.top !== null || options.split !== null) && (
        <button type="button" className="fcb-button" onClick={() => setOptions({ top: null, split: null })}>
          Use layout default
        </button>
      )}
    </div>
  );
}

/**
 * Which items print a card. Each item carries its own Card choice (Equipment
 * tab); this sets the choice for every item of the open character at once, as
 * one undoable edit, and decides what new items start with.
 */
function ItemCardSettings({ workspace }) {
  const { options, setOptions } = useSheetLayoutOptionsSetting();
  const characterId = workspace?.id;
  const applyToEveryItem = async (policy, message) => {
    try {
      await workspace.run(() => api.characters.setItemCards(characterId, policy));
      workspace.notify?.(message);
    } catch {
      // run() already surfaced the failure in the workspace error banner.
    }
  };
  return (
    <div className="fcb-sheet-item-cards space-y-2">
      <p className="fcb-muted-copy text-sm">On the full sheet, a mount with complete stats gets a companion page in place of its card.</p>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={options.smartCards}
          onChange={(event) => setOptions({ smartCards: event.target.checked })}
        />
        <span>Only give new items a card when they&apos;re magic, tools or useful gear</span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={options.inventoryNotes}
          onChange={(event) => setOptions({ inventoryNotes: event.target.checked })}
        />
        <span>Print item notes in the inventory: magic items in full, tools and useful gear in brief</span>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={options.resourceTrackers}
          onChange={(event) => setOptions({ resourceTrackers: event.target.checked })}
        />
        <span>Show uses next to each feature</span>
      </label>
      {/* Independent of the uses beside features: every tracker (those, items', trackers kept by hand) in one box. */}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          role="switch"
          checked={options.resourceTrackersList}
          onChange={(event) => setOptions({ resourceTrackersList: event.target.checked })}
        />
        <span>Print a Resources box</span>
      </label>
      {characterId && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Item cards for this character">
          <button
            type="button"
            className="fcb-button"
            disabled={workspace.busy}
            onClick={() => applyToEveryItem('all', 'Item cards added to every item')}
          >
            All item cards
          </button>
          <button
            type="button"
            className="fcb-button"
            disabled={workspace.busy}
            onClick={() =>
              applyToEveryItem('significant', 'Item cards kept for magic items, tools and useful gear')
            }
          >
            Cards for magic &amp; useful items only
          </button>
          <button
            type="button"
            className="fcb-button"
            disabled={workspace.busy}
            onClick={() => applyToEveryItem('none', 'Item cards removed from every item')}
          >
            No item cards
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Sheet settings: the template set (2014 or 2024 layout), the sheet's
 * colours — a preset theme, or each part chosen on its own — and the
 * typefaces per role, each shown in its own face. Everything persists per
 * browser as soon as it is chosen and applies to the sheet tab, the split
 * preview and exports alike.
 */
export default function SheetSettingsPanel() {
  const { templateSet, setTemplateSet, templateSets } = useSheetTemplateSetting();
  // The panel also renders outside a workspace (settings, tests), where there
  // is no character to compare the layout against.
  const workspace = useWorkspace();
  const rulesetMode = workspace?.detail?.rulesetMode;
  const mismatchedEdition = (rulesetMode === '2014' || rulesetMode === '2024') && rulesetMode !== (templateSet === '2024-hybrid' ? '2024' : templateSet);
  const { colours, theme, setColours, setTheme, palette, themes, themeNames } = useSheetColoursSetting();
  const { pages, togglePage, pageNames, pageLabels, pageTips } = useSheetPagesSetting();
  const { emphasizeAbilityModifiers, setEmphasizeAbilityModifiers } = useSheetAbilitySetting();
  const { fonts, setFonts, faces, faceNames, roles } = useSheetFontsSetting();
  useEffect(() => {
    ensureSheetFontFaces();
  }, []);
  return (
    <>
      <section className="fcb-panel">
        <header className="fcb-panel-header">
          <h2 className="fcb-panel-title">Sheet layout</h2>
        </header>
        <div className="fcb-panel-body space-y-3">
          <div className="fcb-sheet-set-toggle" role="group" aria-label="Sheet layout">
            {templateSets.map((candidate) => (
              <button
                key={candidate === '2024-hybrid' ? '2024 Hybrid' : candidate}
                type="button"
                className={`fcb-sheet-set-option${candidate === templateSet ? ' is-active' : ''}`}
                onClick={() => setTemplateSet(candidate)}
                aria-pressed={candidate === templateSet}
              >
                {candidate === '2024-hybrid' ? '2024 Hybrid' : candidate}
              </button>
            ))}
          </div>
          <p className="fcb-muted-copy text-sm">{TEMPLATE_SET_LABELS[templateSet]}</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={emphasizeAbilityModifiers}
              onChange={(event) => setEmphasizeAbilityModifiers(event.target.checked)} />
            <span>Emphasize ability modifiers</span>
          </label>
          {mismatchedEdition && (
            <div className="fcb-sheet-set-mismatch space-y-2">
              <p className="fcb-muted-copy text-sm">
                {`This character is built on the ${rulesetMode} rules, but the sheet prints the ${templateSet} layout.`}
              </p>
              <button
                type="button"
                className="fcb-button"
                aria-label={`Match the sheet layout to the ${rulesetMode} ruleset`}
                onClick={() => setTemplateSet(rulesetMode)}
              >
                Match ruleset
              </button>
            </div>
          )}
          <LayoutOptions templateSet={templateSet} />
        </div>
      </section>
      <section className="fcb-panel">
        <header className="fcb-panel-header">
          <h2 className="fcb-panel-title">Sheet pages</h2>
          <span className="fcb-section-count" title="Optional sections included" aria-live="polite">
            {pageNames.filter((name) => pages[name]).length} / {pageNames.length}
          </span>
        </header>
        <div className="fcb-panel-body space-y-3">
          <p className="fcb-muted-copy text-sm">
            Include these sections in previews and exports.
          </p>
          <div className="fcb-sheet-page-toggles space-y-2" role="group" aria-label="Sheet pages">
            {pageNames.map((name) => (
              <div key={name} className="flex items-center gap-1 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={pages[name]}
                    onChange={() => togglePage(name)}
                    aria-label={pageLabels[name]}
                  />
                  <span>{pageLabels[name]}</span>
                </label>
                <InfoTip label={pageLabels[name]} text={pageTips[name]} />
              </div>
            ))}
          </div>
          <ItemCardSettings workspace={workspace} />
        </div>
      </section>
      <section className="fcb-panel">
        <header className="fcb-panel-header">
          <h2 className="fcb-panel-title">Sheet colours</h2>
        </header>
        <div className="fcb-panel-body space-y-4">
          <div>
            <TipHeading label="Themes" tip="A preset combination of the three colours below." />
            <div className="fcb-sheet-accent-swatches" role="group" aria-label="Sheet colour themes">
              {themeNames.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`fcb-sheet-accent-swatch fcb-sheet-theme-swatch${name === theme ? ' is-active' : ''}`}
                  onClick={() => setTheme(name)}
                  aria-pressed={name === theme}
                >
                  <span className="fcb-sheet-theme-discs" aria-hidden="true">
                    <span className="fcb-sheet-accent-swatch-disc" style={swatchStyle(palette[themes[name].accent].rgb)} />
                    <span className="fcb-sheet-accent-swatch-disc" style={swatchStyle(palette[themes[name].lines].rgb)} />
                    <span className="fcb-sheet-accent-swatch-disc" style={swatchStyle(palette[themes[name].text].rgb)} />
                  </span>
                  <span>{themes[name].label}</span>
                </button>
              ))}
            </div>
          </div>
          {Object.keys(PART_LABELS).map((part) => (
            <div key={part}>
              <TipHeading label={PART_LABELS[part]} tip={PART_TIPS[part]} />
              <div className="fcb-sheet-accent-swatches" role="group" aria-label={PART_LABELS[part]}>
                {Object.keys(palette).map((name) => (
                  <button
                    key={name}
                    type="button"
                    className={`fcb-sheet-accent-swatch${name === colours[part] ? ' is-active' : ''}`}
                    style={swatchStyle(palette[name].rgb)}
                    onClick={() => setColours({ [part]: name })}
                    aria-pressed={name === colours[part]}
                    aria-label={`${palette[name].label} ${PART_LABELS[part].toLowerCase()}`}
                  >
                    <span className="fcb-sheet-accent-swatch-disc" aria-hidden="true" />
                    <span>{palette[name].label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
      <section className="fcb-panel">
        <header className="fcb-panel-header">
          <h2 className="fcb-panel-title">Sheet typefaces</h2>
        </header>
        <div className="fcb-panel-body space-y-4">
          {roles.map((role) => (
            <div key={role} className="fcb-sheet-face-row">
              <TipHeading label={ROLE_LABELS[role]} tip={ROLE_TIPS[role]} />
              <FilterSelect
                className="fcb-sheet-face-select"
                testId={`sheet-face-${role}`}
                value={fonts[role]}
                onChange={(name) => setFonts({ [role]: name })}
                options={faceNames
                  .filter((name) => /** @type {readonly string[]} */ (faces[name].roles).includes(role))
                  .map((name) => ({ value: name, label: faces[name].label, style: { fontFamily: sheetFaceFontFamily(name) } }))}
              />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
