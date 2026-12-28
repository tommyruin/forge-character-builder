import { mountBlock } from "./mount.js";
import { mergeSheetSpellcasters } from "./spell-groups.js";
/**
 * Pure character-sheet model.
 *
 * Content selection is separated from PDF serialization: this module builds
 * an ordered, typed projection of the character sheet (pages/sections/
 * rows) from the character state, the content library, and the existing DTO
 * builders (statistics calculator, attacks, inventory, spellcasting). The
 * canonical manifest serialization is what the sheet tests compare.
 *
 * Values come from the final computed state, never from simplified
 * recomputations. Section titles are the canonical template names; the PDF
 * writer draws them as section headings.
 */

import type { TrackerDto } from "@forge-cb/api";
import type { CharacterState, RegisteredElement } from "../character/state.js";
import type { ElementLibrary } from "../content/library.js";
import type { ParsedElement, ParsedSheetEntry, SheetDescription } from "../content/parser.js";
import {
  computeInlineValues,
  computeStatistics,
  elementRequirementContext,
  initiativeAdvantageSources,
  resolveRuleValue,
  switchGateOpen,
  type StatisticsValues,
} from "../statistics/calculator.js";
import { buildAttacksDto, type AttackDto } from "../attacks/attacks.js";
import { buildInventoryDto, itemBenefitsActive, itemWeightPounds, type InventoryItemDto } from "../inventory/inventory.js";
import { isPhysicalEquipment, MOUNTS_AND_VEHICLES, normalizeItemCategory } from "../content/equipment/categories.js";
import { inventoryItemSignificance } from "../content/equipment/significance.js";
import { descriptionToText, expandDescriptionReferences } from "../content/description.js";
import { CUSTOM_OTHER_TYPE } from "../custom/schema.js";
import { escapeHtml, itemNote } from "./item-summary.js";
import { customNameOf, recordDisplayName, ruleName } from "../inventory/names.js";
import { createRegistrationContext } from "../selection/selection.js";
import { evaluateRequirements } from "../selection/expr.js";
import {
  buildSpellcastingDto,
  type SpellcasterDto,
  type KnownSpellDto,
  type SpellResourceDto,
} from "../magic/dto.js";
import { buildCompanionDto, type CompanionDto, type CompanionFeatureDto } from "../magic/reconcile.js";
import { spellInfo } from "../magic/spelllist.js";
import { spellDisplayName, spellShortName } from "../magic/spell-aliases.js";
import { decodeEntities } from "../dnd5e/document.js";
import { buildProgression } from "../progression/progression.js";
import {
  canonicalInventoryRuns,
  descriptionCardRuns,
  inventoryRuns,
  resolveSpellCardOrigin,
  type DescriptionCard,
  type LayoutRun,
} from "./card-layout.js";
import { buildTrackers, type FeatureUsage } from "../resources/view.js";
import { inlineUsesText, resourceSheetText } from "../resources/sheet.js";
import { SHEET_TEMPLATE_CONTRACT } from "./template-contract.js";
import { SHEET_BASE_ATTACK_ROWS, attackDescriptionNote, type SheetAttackRow } from "./attack-notes.js";
import { sheetAttackRange } from "./attack-range.js";
import { savingThrowNote } from "./save-notes.js";
import { JOIN_SHEET_TEXT_IDS } from "./text-joins.js";

export type { SheetAttackRow } from "./attack-notes.js";

export type SheetMode = "lite" | "full";

export type SheetRow =
  /** An ordered token sequence (the canonical comparison unit). */
  | { kind: "tokens"; tokens: readonly string[] }
  /** One or more wrapped text paragraphs (feature descriptions etc.). */
  | { kind: "lines"; lines: readonly string[] };

export interface SheetSection {
  title: string;
  rows: readonly SheetRow[];
  /** Render-only ordering/formatting projection; canonical extraction still uses rows. */
  renderRows?: readonly SheetRow[];
  /** PDF-positioned projection used only by canonical extraction. */
  positionedRuns?: readonly LayoutRun[];
  /** Legacy plain-layout projection retained for semantic extraction. */
  canonicalRuns?: readonly LayoutRun[];
}

export type SheetTemplateKind =
  | "details"
  | "background"
  | "companion"
  | "equipment"
  | "spell-list"
  | "spell-cards"
  | "item-cards"
  | "generic";

export interface SheetSpellListSection {
  level: number;
  slots: number;
  /** The class whose band prints this combined multiclass caster's shared slots (on its first band). */
  sharedSlotsWith?: string;
  spells: readonly {
    name: string;
    prepared: boolean;
    alwaysPrepared: boolean;
    /** The free-cast allowance ("1/Long Rest"), or the feat that grants a
     * spell folded into its class list ("[Fey Touched - 1/Long Rest]"). */
    usage?: string;
  }[];
}

export interface SheetSpellcasterLayout {
  name: string;
  ability: string;
  attackBonus: string;
  saveDc: string;
  prepareCount: string;
  resource: SpellResourceDto;
  sections: readonly SheetSpellListSection[];
}

export interface SheetPage {
  /** 1-based page number. */
  page: number;
  templateKind: SheetTemplateKind;
  sections: readonly SheetSection[];
  spellcasting?: readonly SheetSpellcasterLayout[];
  /** The details page's feature rows split by origin, for layouts with separate boxes. */
  featureGroups?: Readonly<Record<string, readonly SheetRow[]>>;
  /**
   * The details page's displayed attacks, every one in sheet order. The form
   * values fill the rows every template has; a template with more rows fills
   * the rest from here and rewords the note under them.
   */
  attacks?: readonly SheetAttackRow[];
  /** The user's own attack notes, apart from the attacks that did not get a row. */
  attackNotes?: string;
}

export interface CharacterSheetModel {
  characterId: string;
  mode: SheetMode;
  pageCount: number;
  pages: readonly SheetPage[];
  /** Values for the real 5e AcroForm template, kept separate from the canonical projection. */
  formValues?: Readonly<Record<string, string>>;
  /**
   * Base64 image data keyed by the template's own image-field name. The model
   * crosses a worker boundary by structured clone, so images ride as strings
   * rather than binary handles.
   */
  images?: Readonly<Record<string, string>>;
}

/**
 * The pages a reader can do without. Each flag defaults to `true`; setting one
 * to `false` drops that page from the build (and, with it, the work of laying
 * it out). The remaining pages renumber 1..n, so a sheet without spell cards
 * has no gap in its page numbers.
 *
 * `background` is the appearance/portrait page. `notes`, `spellCards` and
 * `itemCards` only ever appear in the full sheet anyway; excluding one in lite
 * mode is a no-op.
 */
export interface SheetPageInclusions {
  background?: boolean;
  notes?: boolean;
  spellCards?: boolean;
  itemCards?: boolean;
}

/**
 * Whether the trackers print at all (always fresh, see `resources/sheet.ts`);
 * whether a feature's trackers close that feature's text; and whether the
 * "Resources" paragraph lists the trackers no printed feature closes.
 */
interface ResourcePrint {
  printed: boolean;
  inline: boolean;
  list: boolean;
}
const DEFAULT_RESOURCE_PRINT: ResourcePrint = { printed: true, inline: true, list: false };

export interface BuildSheetOptions {
  mode: SheetMode;
  /**
   * Also compute the plain-layout canonical run projection used by extraction
   * tooling. Production sheet builds skip it; it doubles card layout work and
   * nothing in the PDF writer consumes it.
   */
  canonical?: boolean;
  /** Optional pages to leave out. Absent or `true` keeps the page. */
  include?: SheetPageInclusions;
  /**
   * Item notes: the equipment page's notes column also describes the other
   * magic items in full and the tools and useful gear in brief (see
   * `inventoryColumnEntries`). Absent or `false` prints the column as always.
   */
  inventoryNotes?: boolean;
  /**
   * Whether the sheet prints use trackers: a feature's uses close its text
   * ("[Uses: ○ ○]"). Absent or `true` prints them; `false` leaves every
   * tracker off.
   */
  resourceTrackers?: boolean;
  /**
   * Also close the features text with a "Resources" paragraph of every
   * tracker: those a printed feature already closes with its uses, and those
   * an item spends or kept by hand. Absent or `false` leaves the paragraph off.
   */
  resourceTrackersList?: boolean;
  /**
   * Deprecated, kept for callers that still send it. `false` prints the sheet
   * as it was before uses sat next to features: no inline uses, every tracker
   * in the "Resources" paragraph. Absent or `true` changes nothing.
   */
  resourceTrackersInline?: boolean;
  /**
   * The body face the sheet will be drawn in (a SHEET_FONT_FACES key), so card
   * prose is measured in that face's widths. Absent measures in Helvetica,
   * the default body face.
   */
  bodyFace?: string;
}

const ABILITY_KEYS = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"] as const;
const ABILITY_NAMES: Record<string, string> = {
  strength: "Strength",
  dexterity: "Dexterity",
  constitution: "Constitution",
  intelligence: "Intelligence",
  wisdom: "Wisdom",
  charisma: "Charisma",
};
const ABILITY_ABBREV: Record<string, string> = {
  strength: "Str",
  dexterity: "Dex",
  constitution: "Con",
  intelligence: "Int",
  wisdom: "Wis",
  charisma: "Cha",
};

const SKILLS: ReadonlyArray<{ name: string; ability: (typeof ABILITY_KEYS)[number] }> = [
  { name: "Acrobatics", ability: "dexterity" },
  { name: "Animal Handling", ability: "wisdom" },
  { name: "Arcana", ability: "intelligence" },
  { name: "Athletics", ability: "strength" },
  { name: "Deception", ability: "charisma" },
  { name: "History", ability: "intelligence" },
  { name: "Insight", ability: "wisdom" },
  { name: "Intimidation", ability: "charisma" },
  { name: "Investigation", ability: "intelligence" },
  { name: "Medicine", ability: "wisdom" },
  { name: "Nature", ability: "intelligence" },
  { name: "Perception", ability: "wisdom" },
  { name: "Performance", ability: "charisma" },
  { name: "Persuasion", ability: "charisma" },
  { name: "Religion", ability: "intelligence" },
  { name: "Sleight of Hand", ability: "dexterity" },
  { name: "Stealth", ability: "dexterity" },
  { name: "Survival", ability: "wisdom" },
];

const PROFICIENCY_MARK = "♊";
const PREPARED_MARK = "✝";

/** Number of proficiency glyphs represented by a contribution.  Proficiency
 * contributions are normally either zero, one proficiency bonus, or two
 * proficiency bonuses (expertise).  Keep a nonzero contribution visible even
 * when a caller has omitted the proficiency-bonus statistic. */
function proficiencyMarkerCount(contribution: number, proficiencyBonus: number): number {
  if (!Number.isFinite(contribution) || contribution <= 0) return 0;
  if (!Number.isFinite(proficiencyBonus) || proficiencyBonus <= 0) return 1;
  return Math.max(1, Math.ceil(contribution / proficiencyBonus));
}

/**
 * Passive Perception: the passive base (10 plus any feature's dedicated
 * passive bonus, which the calculator keeps in `perception:passive`) plus the
 * Perception check bonus. The check components alone miss a feature that
 * raises the passive score without touching the check.
 */
function passivePerception(values: StatisticsValues): number {
  return (values["perception:passive"] ?? 10) +
    (values["wisdom:modifier"] ?? 0) +
    (values["perception"] ?? 0) +
    (values["perception:proficiency"] ?? 0) +
    (values["perception:misc"] ?? 0);
}

function signed(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

/**
 * {{stat}} substitutions resolve against the final statistics values first,
 * then against the inline (text-valued) statistics — the chosen draconic
 * ancestry's damage type substitutes as its text, not a number. Unresolved
 * tokens stay verbatim.
 */
export function substitute(
  text: string,
  values: StatisticsValues,
  inline?: Readonly<Record<string, string>>,
): string {
  return text.replace(/\{\{([^}]+)\}\}/g, (match, rawKey: string) => {
    const key = rawKey.trim();
    const value = values[key];
    if (typeof value === "number" && Number.isFinite(value)) return `${value}`;
    const inlineValue = inline?.[key.toLowerCase()];
    if (inlineValue !== undefined) return inlineValue;
    return match;
  });
}

/** The description applying at `level`: highest level attr <= level, tie: last. */
export function sheetDescriptionAtLevel(
  sheet: ParsedSheetEntry,
  level: number,
): SheetDescription | undefined {
  let best: SheetDescription | undefined;
  for (const description of sheet.descriptions) {
    const gate = description.level ?? 0;
    if (gate > level) continue;
    if (best === undefined || (description.level ?? 0) >= (best.level ?? 0)) best = description;
  }
  return best;
}

/**
 * The feature parenthetical: non-empty parts of action/alt/usage joined with
 * em dashes. A tier's own usage wins over the sheet's, so a feature whose
 * recovery changes at a level (a Long Rest use that becomes a Short Rest one)
 * prints the tier the character has reached.
 */
function featureParenthetical(sheet: ParsedSheetEntry, description: SheetDescription | undefined): string {
  const parts: string[] = [];
  if (sheet.action !== undefined && sheet.action !== "") parts.push(sheet.action);
  const usage = description?.usage ?? sheet.usage;
  if (usage !== undefined && usage !== "") parts.push(usage);
  return parts.join("—");
}

/** A feature title with its parenthetical and description, sheet style. */
export function featureLine(title: string, parenthetical: string | null, description: string): string {
  const head = parenthetical === null ? `${title}.` : `${title} (${parenthetical}).`;
  const body = description.trim();
  return body === "" ? head : `${head} ${body}`;
}

interface TreeElement {
  type: string;
  name: string;
  id: string;
  requiredLevel?: number;
  registered?: string;
  children: TreeElement[];
}

function treeNodes(elements: readonly TreeElement[]): TreeElement[] {
  const out: TreeElement[] = [];
  const walk = (nodes: readonly TreeElement[]): void => {
    for (const node of nodes) {
      out.push(node);
      walk(node.children);
    }
  };
  walk(elements);
  return out;
}

/** The registered element ids of the character (wrappers + tree nodes). */
function registeredIds(state: CharacterState): Set<string> {
  const ids = new Set<string>();
  for (const node of treeNodes(state.elements)) {
    if (node.registered !== undefined && node.registered !== "") ids.add(node.registered);
    if (node.id !== undefined && node.id !== "") ids.add(node.id);
  }
  for (const sum of state.sum.elements) ids.add(sum.id);
  return ids;
}

export function buildCharacterSheetModel(
  state: CharacterState,
  library: ElementLibrary,
  options: BuildSheetOptions,
): CharacterSheetModel {
  const values = computeStatistics(state, library);
  const inline = computeInlineValues(state, library);
  // Absent means included: a caller that says nothing gets the whole sheet.
  const wants = (page: keyof SheetPageInclusions): boolean => options.include?.[page] !== false;
  const pages: SheetPage[] = [];
  const spellcasters = buildSpellcastingDto(state, library, values, state.magicCasterIds);
  const spellCards = options.mode === "full" && wants("spellCards") ? spellCardEntries(state, library, spellcasters) : [];
  const attacks = sheetAttackRows(state, library, new Set(spellCards.map((entry) => entry.spell.id)));
  const resources: ResourcePrint = {
    printed: options.resourceTrackers !== false,
    inline: options.resourceTrackersInline !== false,
    // The old "every tracker in the paragraph" layout keeps its paragraph.
    list: options.resourceTrackersList === true || options.resourceTrackersInline === false,
  };
  pages.push({ ...buildPage1(state, library, values, inline, resources), attacks, attackNotes: state.attacksDescription });
  if (wants("background")) pages.push(buildPage2(state, library));
  const companion = buildCompanionDto(state, library, values);
  if (companion !== null) pages.push(buildCompanionPage(companion, pages.length + 1));
  // The full sheet uses the existing Card choice. A mount with complete
  // stats takes a companion page in place of its small item card.
  const printedMounts = new Set<string>();
  const mountFields: Record<string, string> = {};
  if (options.mode === "full" && wants("itemCards") && !options.canonical) {
    for (const item of state.items) {
      if (!item.card || !isMountOrVehicle(item, library) || isHiddenInventoryItem(item, library)) continue;
      const block = mountBlock(state, library, library.byId.get(item.itemId)!, itemDisplayName(item, library));
      if (!block) continue;
      const page = pages.length + 1;
      printedMounts.add(item.identifier);
      for (const [key, value] of Object.entries(block.fields)) mountFields[`mount.${page}.${key}`] = value;
      pages.push({
        page, templateKind: "companion",
        sections: [
          { title: "companion-features", rows: [{ kind: "lines", lines: block.features }] },
          { title: "companion-statistics", rows: [{ kind: "lines", lines: block.statistics }] },
        ],
      });
    }
  }
  const inventoryNotes = options.inventoryNotes === true;
  pages.push(buildInventoryPage(state, library, values, options.canonical === true, inventoryNotes));
  if (options.mode === "full" && wants("notes") && notesFitDedicatedPage(state)) {
    pages.push(buildNotesPage(state));
  }
  if (spellcasters.length > 0) {
    // The printed list folds matching feat casters into their class's list;
    // the canonical projection keeps the reference builder's caster blocks.
    pages.push(...buildSpellListPages(state, library, options.canonical === true ? spellcasters : mergeSheetSpellcasters(spellcasters)));
  }
  if (spellCards.length > 0) {
    pages.push(...buildSpellDescriptionPages(state, library, spellCards, options.canonical === true, options.bodyFace));
  }
  if (options.mode === "full" && wants("itemCards")) {
    const itemPage = buildItemDescriptionPage(state, library, options.canonical === true, printedMounts, options.bodyFace);
    if (itemPage !== null) pages.push(itemPage);
  }
  // The page builders each carry their own idea of where they sit (the
  // companion and card pages count, the fixed ones hardcode). Renumbering here
  // is what keeps the numbers contiguous once a page is left out.
  const numbered: SheetPage[] = pages.map((page, index) => ({ ...page, page: index + 1 }));
  const formValues = {
    ...buildFormValues(state, library, values, spellcasters, attacks, inline, inventoryNotes, resources),
    ...mountFields,
    ...(companion !== null ? companionFormValues(companion, values) : {}),
  };
  // The templates' portrait frames are image buttons; an absent portrait must
  // leave its key out entirely so the writer draws nothing.
  const images: Record<string, string> = {};
  if (state.portrait.base64 !== "") images["background_portrait_image"] = state.portrait.base64;
  if (companion !== null && companion.portrait !== "") {
    images["companion_portrait_image"] = companion.portrait;
  }
  return {
    characterId: state.id,
    mode: options.mode,
    pageCount: numbered.length,
    pages: numbered,
    formValues,
    images,
  };
}

/**
 * One list entry per spell name and level. A spell can reach a caster's known
 * list more than once (two content sources, or a class list alongside an
 * always-prepared grant); the prepared entry wins so its mark survives.
 */
/**
 * The attacks the sheet prints, in order: each displayed attack once, with
 * the live values of its resolved row and its range in the short form the
 * narrow Range cell has room for. A spell row whose spell card prints in
 * this sheet is marked `carded`: the card has its range in full. A weapon row
 * never is, since an item card prints no range or damage.
 */
function sheetAttackRows(
  state: CharacterState,
  library: ElementLibrary,
  spellCardIds: ReadonlySet<string>,
): SheetAttackRow[] {
  const seen = new Set<string>();
  const carded = (attack: AttackDto): boolean =>
    attack.kind === "spell" && attack.source !== null && spellCardIds.has(attack.source.spellId);
  return buildAttacksDto(state, library)
    .filter((entry) => entry.isDisplayed)
    .filter((entry) => {
      if (seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    })
    .map((attack) => ({
      name: attack.name,
      range: sheetAttackRange(attack.range),
      bonus: attack.bonus,
      damage: attack.damage,
      note: sheetAttackNote(attack, library),
      ...(carded(attack) ? { carded: true } : {}),
    }));
}

/** Keep generated spell prose on its card, while preserving authored attack notes. */
function sheetAttackNote(attack: AttackDto, library: ElementLibrary): string {
  if (attack.kind !== "spell" || attack.overriddenFields.includes("description")) return attack.description;
  const element = attack.source ? library.byId.get(attack.source.spellId) : undefined;
  const level = element ? (spellInfo(library, element.identity.id)?.level ?? 0) : 0;
  return [level > 0 ? `Level ${level} spell` : "", attack.source?.warning ?? "",
    (attack.source?.beamCount ?? 0) > 1 ? `${attack.source!.beamCount} beams` : ""].filter(Boolean).join("; ");
}

/**
 * A spell as the spell page layout draws it. A caster that does not prepare
 * (Warlock, Sorcerer, a 2024 Bard) has every levelled spell it knows ready,
 * so those print marked like prepared spells. Cantrips are never prepared and
 * always ready, for every caster, so none is marked (not even a feat's,
 * which counts as always prepared once folded into a class list).
 */
function layoutSpell(spell: KnownSpellDto, requiresPreparation: boolean): SheetSpellListSection["spells"][number] {
  const levelled = spell.level > 0;
  return {
    // The list is narrow: a spell with an alias prints the alias alone.
    name: spellShortName(spell.name, spell.alias),
    prepared: levelled && (spell.isPrepared || !requiresPreparation),
    alwaysPrepared: levelled && spell.isAlwaysPrepared,
    ...(spell.usage === undefined || spell.usage === null || spell.usage === "" ? {} : { usage: spell.usage }),
  };
}

function uniqueSpellNames(spells: readonly KnownSpellDto[]): KnownSpellDto[] {
  const byKey = new Map<string, KnownSpellDto>();
  for (const spell of spells) {
    const key = `${spell.level}:${spell.name.trim().toLowerCase()}`;
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, spell);
      continue;
    }
    const existingRank = (existing.isAlwaysPrepared ? 2 : 0) + (existing.isPrepared ? 1 : 0);
    const rank = (spell.isAlwaysPrepared ? 2 : 0) + (spell.isPrepared ? 1 : 0);
    if (rank > existingRank) byKey.set(key, spell);
  }
  return [...byKey.values()];
}

/**
 * The background feature's text: the character file's own copy when it has
 * one, otherwise the registered feature element's description, so a file
 * saved without the prose still prints it.
 */
function backgroundFeatureDescription(state: CharacterState, library: ElementLibrary): string {
  if (state.backgroundFeature.description.trim() !== "") return state.backgroundFeature.description;
  const registered = state.elements.find((element) => element.type === "Background Feature");
  if (registered === undefined) return "";
  return descriptionToText(library.byId.get(registered.id)?.descriptionXml);
}

function buildFormValues(
  state: CharacterState,
  library: ElementLibrary,
  values: StatisticsValues,
  spellcasters: readonly SpellcasterDto[],
  displayedAttacks: readonly SheetAttackRow[],
  inline?: Readonly<Record<string, string>>,
  inventoryNotes = false,
  resources: ResourcePrint = DEFAULT_RESOURCE_PRINT,
): Readonly<Record<string, string>> {
  const fields: Record<string, string> = {};
  const set = (name: string, value: string | number | undefined): void => {
    if (value === undefined) return;
    fields[name] = `${value}`;
  };
  const score = (ability: (typeof ABILITY_KEYS)[number]): number =>
    values[`${ability}:score`] ?? state.abilities[ability];
  const modifier = (ability: (typeof ABILITY_KEYS)[number]): number =>
    values[`${ability}:modifier`] ?? Math.floor((score(ability) - 10) / 2);
  const save = (ability: (typeof ABILITY_KEYS)[number]): number =>
    modifier(ability) +
    (values[`${ability}:save`] ?? 0) +
    (values[`${ability}:save:proficiency`] ?? 0) +
    (values[`${ability}:save:misc`] ?? 0);
  const skillValue = (skill: (typeof SKILLS)[number]): number => {
    const key = skill.name.toLowerCase();
    return (values[`${skill.ability}:modifier`] ?? 0) +
      (values[key] ?? 0) +
      (values[`${key}:proficiency`] ?? 0) +
      (values[`${key}:misc`] ?? 0);
  };

  const alignmentDeity = alignmentDeityNames(state, library);
  const className = classDisplay(state, library);
  set("ClassLevel", className === "" ? `${state.level}` : `${className} ${state.level}`);
  set("Background", state.background);
  set("PlayerName", state.playerName);
  set("CharacterName", state.name);
  const species = speciesDisplay(state, library);
  set("Race ", species);
  set("Alignment", alignmentDeity.alignment);
  set("XP", state.experience);
  set("STR", score("strength"));
  set("DEX", score("dexterity"));
  set("CON", score("constitution"));
  set("INT", score("intelligence"));
  set("WIS", score("wisdom"));
  set("CHA", score("charisma"));
  set("STRmod", signed(modifier("strength")));
  set("DEXmod ", signed(modifier("dexterity")));
  set("CONmod", signed(modifier("constitution")));
  set("INTmod", signed(modifier("intelligence")));
  set("WISmod", signed(modifier("wisdom")));
  set("CHamod", signed(modifier("charisma")));
  set("ProfBonus", signed(values.proficiency ?? 0));
  set("AC", values.ac ?? values["ac:calculation"] ?? 0);
  set("Initiative", signed(values.initiative ?? 0));
  set("Speed", values.speed ?? 0);
  set("HPMax", values.hp ?? 0);
  set("HPCurrent", values.hp ?? 0);
  set("HPTemp", values["hp:temp"] ?? 0);
  set("Passive", passivePerception(values));

  const classBuildLabel = classDisplayWithArchetypes(state, library);
  set("details_build", `Level ${state.level}${species === "" ? "" : ` ${species}`}${classBuildLabel === "" ? "" : ` ${classBuildLabel}`}`);
  // The compact top row prints the same identity as separate fields.
  set("details_species", species);
  set("details_class", classBuildLabel);
  set("details_level", state.level);
  set("details_xp", state.experience);
  set("details_character_name", state.name);
  set("details_background", state.background);
  set("details_alignment", alignmentDeity.alignment);
  set("details_player", state.playerName);
  set("details_deity", alignmentDeity.deity);
  set("details_armor_class", values.ac ?? values["ac:calculation"] ?? 0);
  set("details_proficiency_bonus", signed(values.proficiency ?? 0));
  set("details_hp_max", values.hp ?? 0);
  set("details_hp_current", "");
  set("details_hp_temp", (values["hp:temp"] ?? 0) > 0 ? values["hp:temp"] : "");
  set("details_speed_walking", `${values.speed ?? 0}ft.`);
  // Walking speed always prints; the special movement modes stay blank unless
  // the character actually has them — a sheet full of "0ft." is noise.
  const specialSpeed = (value: number | undefined): string => ((value ?? 0) > 0 ? `${value}ft.` : "");
  set("details_speed_fly", specialSpeed(values["speed:fly"]));
  set("details_speed_climb", specialSpeed(values["speed:climb"]));
  set("details_speed_swim", specialSpeed(values["speed:swim"]));
  set("details_vision", senseLabels(state, library, values).join(", "));
  // The computed defences first, then an imported file's own hand-written
  // <defenses><conditional> text: nothing in this app writes that text, so it
  // is the importing player's note and outlives what the engine can derive.
  set("details_resistances", [...defenceLines(state, library, values, inline), ...state.conditional].join("\n"));
  set("details_initiative", signed(values.initiative ?? 0));
  // The advantage circle beside initiative: ticked while any active feature
  // or item gives advantage on initiative rolls.
  set("details_initiative_advantage", initiativeAdvantageSources(state, library).length > 0 ? "true" : "");
  const attacksPerAction = Math.max(1, values["extra attack:count"] ?? 1);
  set("details_encounter_box", attacksPerAction <= 1 ? "" : `${attacksPerAction} Attacks / Attack Action`);
  set("details_coinage_cp", state.coins.copper);
  set("details_coinage_sp", state.coins.silver);
  set("details_coinage_ep", state.coins.electrum);
  set("details_coinage_gp", state.coins.gold);
  set("details_coinage_pp", state.coins.platinum);

  const hitDice = hitDiceDisplay(state, library);
  const hitDiceMatch = /^(\d+)(.*)$/.exec(hitDice);
  set("HDTotal", hitDiceMatch?.[1] ?? "");
  set("HD", hitDiceMatch?.[2] ?? hitDice);
  set("details_hd", hitDice);
  const saveFields: Record<(typeof ABILITY_KEYS)[number], string> = {
    strength: "ST Strength",
    dexterity: "ST Dexterity",
    constitution: "ST Constitution",
    intelligence: "ST Intelligence",
    wisdom: "ST Wisdom",
    charisma: "ST Charisma",
  };
  for (const ability of ABILITY_KEYS) {
    set(saveFields[ability], signed(save(ability)));
    const short = ability.slice(0, 3);
    set(`details_${short}_score`, score(ability));
    set(`details_${short}_modifier`, signed(modifier(ability)));
    set(`details_${short}_save_total`, signed(save(ability)));
    if ((values[`${ability}:save:proficiency`] ?? 0) !== 0) {
      set(`details_${short}_save_proficiency`, "true");
    }
  }

  const skillFields: Record<string, string> = {
    Acrobatics: "Acrobatics",
    "Animal Handling": "Animal",
    Athletics: "Athletics",
    Deception: "Deception ",
    History: "History ",
    Insight: "Insight",
    Intimidation: "Intimidation",
    Investigation: "Investigation ",
    Arcana: "Arcana",
    Nature: "Nature",
    Perception: "Perception ",
    Performance: "Performance",
    Medicine: "Medicine",
    Religion: "Religion",
    Stealth: "Stealth ",
    Persuasion: "Persuasion",
    "Sleight of Hand": "SleightofHand",
    Survival: "Survival",
  };
  for (const skill of SKILLS) {
    set(skillFields[skill.name]!, signed(skillValue(skill)));
    const key = skill.name.toLowerCase().replaceAll(" ", "");
    set(`details_${key}_total`, signed(skillValue(skill)));
    const contribution = values[`${skill.name.toLowerCase()}:proficiency`] ?? 0;
    const markerCount = proficiencyMarkerCount(contribution, values.proficiency ?? 0);
    if (markerCount >= 1) set(`details_${key}_proficiency`, "true");
    if (markerCount >= 2) set(`details_${key}_expertise`, "true");
  }
  set("details_passive_perception_total", fields.Passive);

  const inventory = buildInventoryDto(state, library, values["attunement:max"] ?? 3);
  set("CP", state.coins.copper);
  set("SP", state.coins.silver);
  set("EP", state.coins.electrum);
  set("GP", state.coins.gold);
  set("PP", state.coins.platinum);
  // A renamed record keeps its rules' name beside the player's: "Grandfather's Blade (Scimitar)".
  const equipment = inventory.items
    .map((item, index) => ({ item, record: state.items[index]! }))
    .filter(({ record }) => !isHiddenInventoryItem(record, library))
    .map(({ item, record }) => {
      const renamed = customNameOf(record) !== "";
      return `${item.name}${renamed ? ` (${ruleName(library, record)})` : ""}${item.amount > 1 ? ` x${item.amount}` : ""}`;
    })
    .join("\n");
  set("Equipment", [state.equipmentNote, equipment].filter((text) => text.trim() !== "").join("\n"));
  const equippedArmor = state.items.find((item) => item.equipped && (item.location ?? "").toLowerCase() === "armor");
  const equippedShield = state.items.find((item) =>
    item.equipped &&
    (item.location ?? "").toLowerCase() === "secondary hand" &&
    library.byId.get(item.itemId)?.identity.type === "Armor"
  );
  // Unarmored characters still show their working calculation ("Unarmored (11)",
  // or the class alt like "Unarmored Defense (Barbarian)") instead of a blank box.
  set(
    "details_equipped_armor",
    (equippedArmor === undefined ? undefined : customNameOf(equippedArmor) || equippedArmor.name) ??
      `${unarmoredAlt(state, library) ?? "Unarmored"} (${values["ac:calculation"] ?? 0})`,
  );
  set("details_equipped_shield", equippedShield === undefined ? "" : customNameOf(equippedShield) || equippedShield.name);
  // The compact top row ticks a box for the shield instead of naming it.
  set("details_shield_equipped", equippedShield === undefined ? "" : "true");
  // Bonus-AC sources outside the base calculation (a held Staff of Power, a
  // ring of protection) list beneath the shield box with their contribution.
  set("details_armor_conditional", acContributionLines(state, library, values).join("\n"));
  // The 2024 pages' armor box lists those sources over the resistances, in one box.
  set("details_armor_resistances", [fields["details_armor_conditional"], fields["details_resistances"]].filter((text) => text !== undefined && text !== "").join("\n"));
  const stealthDisadvantage = [equippedArmor, equippedShield].some((item) => {
    if (item === undefined) return false;
    const element = library.byId.get(item.itemId);
    return element?.setters.find((setter) => setter.name === "stealth")?.value.toLowerCase() === "disadvantage";
  });
  if (stealthDisadvantage) set("details_armor_stealth_disadvantage", "true");
  set("details_equipment_weight", inventory.equipmentWeight > 0 ? `${Math.round(inventory.equipmentWeight * 10) / 10}` : "");
  const collected = collectFeatures(state, library, values, inline, resources);
  set("details_saving_throws", collected.saveNote);
  set("Features and Traits", [
    ...collected.racial.flatMap((row) => row.kind === "tokens" ? row.tokens.join(" ") : row.lines.join("\n")),
    ...collected.features.flatMap((row) => row.kind === "tokens" ? row.tokens.join(" ") : row.lines.join("\n")),
    state.additionalFeatures,
  ].filter((text) => text.trim() !== "").join("\n"));
  set("PersonalityTraits ", state.backgroundTraits.traits);
  set("Ideals", state.backgroundTraits.ideals);
  set("Bonds", state.backgroundTraits.bonds);
  set("Flaws", state.backgroundTraits.flaws);
  set("AttacksSpellcasting", state.attacksDescription);

  set("CharacterName 2", state.name);
  set("Age", state.appearance.age);
  set("Height", state.appearance.height);
  set("Weight", state.appearance.weight);
  set("Eyes", state.appearance.eyes);
  set("Skin", state.appearance.skin);
  set("Hair", state.appearance.hair);
  set("Allies", state.organization.allies);
  set("FactionName", state.organization.name);
  set("Backstory", state.backstory);
  const backgroundFeatureText = backgroundFeatureDescription(state, library);
  set("Feat+Traits", [state.backgroundFeature.name, backgroundFeatureText, state.additionalFeatures]
    .filter((text) => text.trim() !== "").join("\n"));
  set("Treasure", state.treasureNote);

  set("background_gender", state.gender);
  set("background_age", state.appearance.age);
  set("background_height", state.appearance.height);
  set("background_weight", state.appearance.weight);
  set("background_character_name", state.name);
  set("background_eyes", state.appearance.eyes);
  set("background_skin", state.appearance.skin);
  set("background_hair", state.appearance.hair);
  set("background_allies", state.organization.allies);
  set("background_organization_name", state.organization.name);
  set("background_traits", state.backgroundTraits.traits);
  set("background_ideals", state.backgroundTraits.ideals);
  set("background_bonds", state.backgroundTraits.bonds);
  set("background_flaws", state.backgroundTraits.flaws);
  set("background_feature_name", state.backgroundFeature.name);
  set("background_feature", backgroundFeatureText);
  set("background_trinket", state.backgroundTraits.trinket);
  set("background_story", state.backstory);
  set("background_additional_features", state.additionalFeatures);

  set("equipment_page_coins_cp", state.coins.copper);
  set("equipment_page_coins_sp", state.coins.silver);
  set("equipment_page_coins_ep", state.coins.electrum);
  set("equipment_page_coins_gp", state.coins.gold);
  set("equipment_page_coins_pp", state.coins.platinum);
  set("equipment_page_weight_carried", inventory.equipmentWeight > 0 ? `${Math.round(inventory.equipmentWeight * 10) / 10} lb` : "");
  set("equipment_page_weight_capacity", `${score("strength") * 15} lb`);
  set("equipment_page_weight_drag", `${score("strength") * 30} lb`);
  set("equipment_page_attunement_current", inventory.attunedItemCount);
  set("equipment_page_attunement_max", inventory.maxAttunedItemCount);
  set("equipment_page_additional_treasure", state.treasureNote);
  set("equipment_page_quest_items", state.quest);
  // Equipment tables and the two containers' cargo, as far as the sheet's rows
  // go; what does not fit is printed in the notes column (see
  // `equipmentTables`), so nothing a character owns drops off the page.
  const tables = equipmentTables(state, library, inventory);
  // The Mounts & Vehicles slots: a container's name, or the mount or vehicle
  // that took the slot.
  tables.vehicles.forEach((name, index) => set(`equipment_page_vehicle_${index + 1}_name`, name));
  const fillTable = (prefix: string, rows: EquipmentRow[]): void => {
    rows.forEach((row, slot) => {
      set(`${prefix}_name.${slot}`, row.name);
      set(`${prefix}_count.${slot}`, row.count);
      set(`${prefix}_weight.${slot}`, row.weight);
    });
  };
  fillTable("equipment_page_gear", tables.gear);
  fillTable("equipment_page_magic_gear", tables.magic);
  fillTable("equipment_page_valuable", tables.valuables);
  tables.cargo.forEach((rows, index) => fillTable(`equipment_page_vehicle_${index + 1}_cargo`, rows));
  // The notes column's entries; the positioned column on the equipment page
  // is built from the same list, so the two cannot disagree.
  const sidebars = [
    ...inventoryColumnEntries(state, library, { notes: inventoryNotes }),
    ...tables.overflow,
  ].map((entry) => `${entry.title}. ${entry.text}`);
  set("equipment_page_magic_items", sidebars.join("\n\n"));

  // Every template has four attack rows. Later attacks lead the free-text
  // notes under them, which continue onto an attack-note page when long, so
  // no displayed attack drops off the sheet. A template with more rows gets
  // the rest from the details page's own attack list.
  const sheetAttacks = displayedAttacks.slice(0, SHEET_BASE_ATTACK_ROWS);
  for (const [index, attack] of sheetAttacks.entries()) {
    const number = index === 0 ? "" : ` ${index + 1}`;
    // The document's attack/damage attributes are whatever was current when the
    // row was last written and go stale on a level-up or an ability change. The
    // resolved row is the live value: it keeps a user's pinned string (a manual
    // row, or a spell field listed in overriddenFields) and otherwise re-derives.
    set(`Wpn Name${number}`, attack.name);
    set(`Wpn${index + 1} AtkBonus${index === 0 ? "" : " "}`, attack.bonus);
    set(`Wpn${index + 1} Damage${index === 0 ? "" : " "}`, attack.damage);
    const row = index + 1;
    set(`details_attack${row}_weapon`, attack.name);
    set(`details_attack${row}_range`, attack.range);
    set(`details_attack${row}_attack`, attack.bonus);
    set(`details_attack${row}_damage`, attack.damage);
    set(`details_attack${row}_description`, attack.note);
  }
  set("details_attack_description", attackDescriptionNote(displayedAttacks.slice(SHEET_BASE_ATTACK_ROWS), state.attacksDescription));

  // The details page carries one spellcasting block, which belongs to the
  // character's class caster; a feature caster only fills it when there is no
  // class caster at all.
  const caster = spellcasters.find((entry) => entry.kind === "class") ?? spellcasters[0];
  if (caster !== undefined) {
    set("Spellcasting Class 2", caster.name);
    set("SpellcastingAbility 2", caster.ability);
    set("SpellSaveDC  2", caster.saveDc);
    set("SpellAtkBonus 2", signed(caster.attackModifier));
    for (let level = 1; level <= 9; level += 1) {
      set(`SlotsTotal ${18 + level}`, caster.slotsPerLevel[level - 1] ?? 0);
      set(`SlotsRemaining ${18 + level}`, caster.slotsPerLevel[level - 1] ?? 0);
    }
    // No current template has these legacy fields (the spell pages print the
    // list), so every known spell is written rather than an arbitrary first 120.
    caster.knownSpells.forEach((spell, index) => set(`Spells ${1014 + index}`, spellShortName(spell.name, spell.alias)));
  }
  return fields;
}

// ---------------------------------------------------------------------------
// Page 1
// ---------------------------------------------------------------------------

/**
 * The display-worthy class entries: internal multiclass markers, entries a
 * pending multiclass selection has not yet named, and zero-level remnants
 * never render — a single-class character must not pick up multiclass
 * formatting from them.
 */
function displayClasses(
  state: CharacterState,
  library: ElementLibrary,
): ReturnType<typeof buildProgression>["classes"] {
  return buildProgression(state, library).classes.filter(
    (entry) =>
      !entry.classId.startsWith("ID_INTERNAL_MULTICLASS") &&
      entry.classId !== "" &&
      entry.className !== "" &&
      entry.level > 0,
  );
}

function classDisplay(state: CharacterState, library: ElementLibrary): string {
  const classes = displayClasses(state, library);
  const multiclass = classes.length > 1;
  const archetypes = archetypeNames(state, library);
  const parts: string[] = [];
  const main = classes.find((entry) => !entry.isMulticlass) ?? classes[0];
  if (main !== undefined) {
    // The archetype joins the main class display only when the character has
    // a single archetype selection (observed: multiclassed casters
    // with several archetypes show none).
    const archetype = archetypes.size === 1 ? [...archetypes.values()][0] : undefined;
    const display =
      archetype !== undefined && archetype !== "" ? `${main.className}, ${archetype}` : main.className;
    parts.push(multiclass ? `${display} (${main.level})` : display);
    for (const entry of classes) {
      if (entry === main) continue;
      parts.push(`${entry.className} (${entry.level})`);
    }
  }
  return parts.join(" / ");
}

function classDisplayWithArchetypes(state: CharacterState, library: ElementLibrary): string {
  const classes = displayClasses(state, library);
  const archetypes = archetypeNames(state, library);
  const byClass = classArchetypes(state);
  return classes.map((entry) => {
    const archetypeId = byClass.get(entry.classId);
    const archetype = archetypeId === undefined ? undefined : archetypes.get(archetypeId);
    const name = archetype === undefined || archetype === "" ? entry.className : `${entry.className}, ${archetype}`;
    return classes.length > 1 ? `${name} (${entry.level})` : name;
  }).join(" / ");
}

/**
 * The species the sheet prints: the character's race as the builder names it
 * (`state.race`, the sub race when one is chosen: "High Elf"), followed, for
 * a species whose variety is a lineage or legacy choice rather than a sub
 * race, by the chosen option: "Elf (Wood Elf)", "Tiefling (Infernal Legacy)".
 *
 * The 2024 species make that choice with a Racial Trait select, either on the
 * race itself or on a trait the race grants ("Elven Lineage", supporting
 * "Elven Lineage 2024"), so a sub race-derived `state.race` stays "Elf". The
 * choice is found by its select's name or supports naming a lineage or
 * legacy, never by species name, so homebrew of the same shape prints the same
 * way. Only those two levels are searched: a select inside the chosen option
 * (its "Spellcasting Ability (Elven Lineage)") is a choice of the lineage, not
 * the lineage. `state.race` and the saved display value never change; this is
 * print-only.
 */
export function speciesDisplay(state: CharacterState, library: ElementLibrary): string {
  const base = state.race;
  let race: RegisteredElement | undefined;
  let hasSubRace = false;
  const walk = (nodes: readonly RegisteredElement[]): void => {
    for (const node of nodes) {
      if (node.requiredLevel !== undefined && (node.registered ?? "") !== "") {
        if (node.type === "Race" && race === undefined) race = node;
        if (node.type === "Sub Race") hasSubRace = true;
      }
      walk(node.children);
    }
  };
  walk(state.elements);
  if (race === undefined || hasSubRace || base === "") return base;
  const LINEAGE = /\b(?:lineage|legacy)\b/i;
  const ownerOf = (node: RegisteredElement): ParsedElement | undefined => library.byId.get(node.id || node.registered || "");
  const lineageOf = (owner: ParsedElement | undefined, wrapper: RegisteredElement): string | null => {
    if (wrapper.type !== "Racial Trait" || wrapper.requiredLevel === undefined || (wrapper.registered ?? "") === "") return null;
    const rule = owner?.rules.find((candidate) => candidate.kind === "select" && candidate.type === "Racial Trait" && candidate.name === wrapper.name);
    const named = LINEAGE.test(wrapper.name) || (rule?.kind === "select" && LINEAGE.test(rule.supports ?? ""));
    return named ? library.byId.get(wrapper.registered!)?.identity.name ?? null : null;
  };
  const raceElement = ownerOf(race);
  let option: string | null = null;
  for (const child of race.children) {
    option ??= lineageOf(raceElement, child);
    // A trait the race grants (no selection of its own) can carry the select.
    if (option === null && child.requiredLevel === undefined && child.type === "Racial Trait") {
      const trait = ownerOf(child);
      for (const grandchild of child.children) option ??= lineageOf(trait, grandchild);
    }
  }
  if (option === null || option.trim() === "" || option.trim().toLocaleLowerCase() === base.trim().toLocaleLowerCase()) return base;
  return `${base} (${option.trim()})`;
}

function buildPage1(
  state: CharacterState,
  library: ElementLibrary,
  values: StatisticsValues,
  inline?: Readonly<Record<string, string>>,
  resources: ResourcePrint = DEFAULT_RESOURCE_PRINT,
): SheetPage {
  const sections: SheetSection[] = [];

  const classPart = classDisplay(state, library);
  const topTokens: string[] = ["Level", `${state.level}`];
  const species = speciesDisplay(state, library);
  if (species !== "") topTokens.push(species);
  if (classPart !== "") topTokens.push(...classPart.split(/\s+/));
  topTokens.push(`${state.experience}`);
  topTokens.push(state.name);
  if (state.background !== "") topTokens.push(state.background);
  const alignmentDeity = alignmentDeityNames(state, library);
  if (alignmentDeity.alignment !== "") topTokens.push(...alignmentDeity.alignment.split(/\s+/));
  if (alignmentDeity.deity !== "") topTokens.push(...alignmentDeity.deity.split(/\s+/));
  if (state.playerName !== "") topTokens.push(state.playerName);
  sections.push({ title: "top", rows: [{ kind: "tokens", tokens: topTokens }] });

  const abilityRows: SheetRow[] = [];
  for (const key of ABILITY_KEYS) {
    const score = values[`${key}:score`] ?? state.abilities[key];
    const modifier = values[`${key}:modifier`] ?? Math.floor((score - 10) / 2);
    const saveValue =
      modifier +
      (values[`${key}:save`] ?? 0) +
      (values[`${key}:save:proficiency`] ?? 0) +
      (values[`${key}:save:misc`] ?? 0);
    const proficient = (values[`${key}:save:proficiency`] ?? 0) !== 0;
    const row: string[] = [`${score}`];
    if (proficient) row.push(PROFICIENCY_MARK);
    row.push(signed(saveValue), ABILITY_NAMES[key]!, signed(modifier));
    abilityRows.push({ kind: "tokens", tokens: row });
  }
  abilityRows.push({ kind: "tokens", tokens: [signed(values["proficiency"] ?? 0)] });
  sections.push({ title: "abilities", rows: abilityRows });

  const skillRows: SheetRow[] = [];
  const proficiencyBonus = values["proficiency"] ?? 0;
  for (const skill of SKILLS) {
    const key = skill.name.toLowerCase();
    const modifier = values[`${skill.ability}:modifier`] ?? 0;
    const value =
      modifier + (values[key] ?? 0) + (values[`${key}:proficiency`] ?? 0) + (values[`${key}:misc`] ?? 0);
    const row: string[] = [];
    row.push(...Array.from(
      { length: proficiencyMarkerCount(values[`${key}:proficiency`] ?? 0, proficiencyBonus) },
      () => PROFICIENCY_MARK,
    ));
    row.push(signed(value), ...skill.name.split(/\s+/), `(${ABILITY_ABBREV[skill.ability]})`);
    skillRows.push({ kind: "tokens", tokens: row });
  }
  const passive = passivePerception(values);
  sections.push({ title: "skills", rows: skillRows });

  sections.push({
    title: "passive-perception",
    rows: [{ kind: "tokens", tokens: [`${passive}`] }],
  });
  const hpTokens: string[] = [`${values["hp"] ?? 0}`];
  const dice = hitDiceDisplay(state, library);
  if (dice !== "") hpTokens.push(dice);
  if ((values["hp:temp"] ?? 0) > 0) hpTokens.push(`${values["hp:temp"]}`);
  sections.push({ title: "hp", rows: [{ kind: "tokens", tokens: hpTokens }] });

  sections.push({ title: "ac", rows: [{ kind: "tokens", tokens: acTokens(state, library, values) }] });

  const speedTokens: string[] = [];
  for (const key of ["speed", "speed:fly", "speed:climb", "speed:swim"]) {
    speedTokens.push(`${values[key] ?? 0}ft.`);
  }
  sections.push({ title: "speed", rows: [{ kind: "tokens", tokens: speedTokens }] });
  sections.push({ title: "vision", rows: [{ kind: "tokens", tokens: senseLabels(state, library, values).join(", ").split(/\s+/).filter(Boolean) }] });

  // The same lines the Resistances box prints, so the canonical projection
  // and the drawn sheet can never disagree about what a character resists.
  const conditionTokens: string[] = [];
  for (const line of [...defenceLines(state, library, values, inline), ...state.conditional]) {
    for (const word of line.split(/\s+/)) {
      if (word !== "") conditionTokens.push(word);
    }
  }
  sections.push({ title: "conditions", rows: [{ kind: "tokens", tokens: conditionTokens }] });

  const extraAttacks = values["extra attack:count"] ?? 1;
  const attackCount = Math.max(1, extraAttacks);
  sections.push({
    title: "initiative",
    rows: [
      {
        kind: "tokens",
        tokens: [
          `${attackCount}`,
          attackCount === 1 ? "Attack" : "Attacks",
          "/",
          "Attack",
          "Action",
          signed(values["initiative"] ?? 0),
        ],
      },
    ],
  });

  const attackRows: SheetRow[] = [];
  // The resolved row already carries pinned strings where the user set them and
  // live values everywhere else; the stored attributes are a stale snapshot.
  for (const attack of buildAttacksDto(state, library)) {
    if (!attack.isDisplayed) continue;
    attackRows.push({
      kind: "tokens",
      tokens: [...attack.name.split(/\s+/), attack.range, ...attack.bonus.split(/\s+/), ...attack.damage.split(/\s+/)],
    });
    if (attack.description !== "") {
      attackRows.push({ kind: "tokens", tokens: attack.description.split(/\s+/) });
    }
  }
  const collected = collectFeatures(state, library, values, inline, resources);
  sections.push({ title: "racial-traits", rows: collected.racial });
  sections.push({ title: "attacks", rows: attackRows });
  sections.push({
    title: "features",
    rows: collected.features,
    renderRows: collected.orderedFeatures,
  });

  const proficiency = buildProficiencySection(state, library);
  sections.push({ title: "proficiencies", rows: proficiency.proficiencyRows });
  sections.push({ title: "languages", rows: proficiency.languageRows });

  return { page: 1, templateKind: "details", sections, featureGroups: collected.groups };
}

function hitDiceDisplay(state: CharacterState, library: ElementLibrary): string {
  const progression = buildProgression(state, library);
  const classes = progression.classes.filter(
    (entry) => !entry.classId.startsWith("ID_INTERNAL_MULTICLASS"),
  );
  if (classes.length === 0) return "";
  // Same-die classes combine their levels ( "6d8" for 4+1+1 d8s).
  const byDie = new Map<string, number>();
  for (const entry of classes) {
    byDie.set(entry.hitDie, (byDie.get(entry.hitDie) ?? 0) + entry.level);
  }
  return [...byDie.entries()].map(([die, count]) => `${count}${die}`).join("/");
}

function acTokens(state: CharacterState, library: ElementLibrary, values: StatisticsValues): string[] {
  const tokens: string[] = [];
  const armor = state.items.find((item) => item.equipped && (item.location === "Armor" || item.location === "armor"));
  const acCalculation = values["ac:calculation"] ?? 0;
  const acTotal = values["ac"] ?? acCalculation;

  if (armor !== undefined) {
    tokens.push(...armor.name.split(/\s+/));
  } else {
    const alt = unarmoredAlt(state, library);
    tokens.push(...(alt ?? "Unarmored").split(/\s+/));
    tokens.push(`(${acCalculation})`);
  }
  tokens.push(`${acTotal}`);

  const shield = state.items.find((item) => item.equipped && (item.location === "Secondary Hand" || item.location === "secondary"));
  if (shield !== undefined) {
    tokens.push(...shield.name.split(/\s+/));
  }
  const misc = values["ac:misc"] ?? 0;
  const miscAlt = acMiscAlt(state, library);
  if (misc !== 0 && miscAlt !== null) {
    tokens.push(...miscAlt.split(/\s+/), `(${misc})`);
  }
  return tokens;
}

/** The damage-defence groups, in the order the Resistances box prints them. */
const DEFENCE_GROUPS: readonly { readonly name: string; readonly label: string }[] = [
  { name: "Resistance", label: "Resistances" },
  { name: "Immunity", label: "Immunities" },
  { name: "Vulnerability", label: "Vulnerabilities" },
];

/** A defence Condition's name: the group it belongs to and the damage type. */
const DEFENCE_NAME = /^(Resistance|Immunity|Vulnerability)\s+\((.+)\)$/;

/**
 * The computed lines of the Resistances box.
 *
 * A character's defences are registered Condition elements, put there by a
 * race, a class feature or an item whose benefits are active. A Condition
 * carrying sheet text prints that text: the element's own words are the only
 * statement of what it does. One without sheet text is known only by its
 * name, so the three damage-defence groups gather onto a line each —
 * "Resistances: Acid, Fire" rather than a line per type, because the box is
 * a few lines tall and a character can hold half a dozen defences — and any
 * other parenthesised name keeps the conditional display form. Types sort
 * alphabetically so the same set of sources always prints the same line, and
 * a group nothing registered is left out rather than printed empty.
 */
function defenceLines(
  state: CharacterState,
  library: ElementLibrary,
  values: StatisticsValues,
  inline?: Readonly<Record<string, string>>,
): string[] {
  const grouped = new Map<string, Set<string>>();
  const described: string[] = [];
  const seen = new Set<string>();
  const classLevels = featureClassLevels(state);
  for (const id of registeredIds(state)) {
    const element = library.byId.get(id);
    if (element === undefined || element.identity.type !== "Condition") continue;
    let hasSheetText = false;
    for (const sheet of element.sheets) {
      if (sheet.display === false) continue;
      // A Condition a class or subclass feature grants tiers its text by that
      // class's level, as the feature itself does; any other source (a race,
      // an item) reads the character level.
      const description = sheetDescriptionAtLevel(sheet, classLevels.get(id) ?? state.level);
      if (description === undefined) continue;
      const text = substitute(description.text, values, inline).trim();
      if (text === "") continue;
      hasSheetText = true;
      if (seen.has(text)) continue;
      seen.add(text);
      described.push(text);
    }
    // Sheet text supersedes the name: an element that says what it does has
    // already said it, and its name would repeat the same benefit.
    if (hasSheetText) continue;
    const match = DEFENCE_NAME.exec(element.identity.name);
    if (match !== null) {
      const types = grouped.get(match[1]!) ?? new Set<string>();
      // Two sources of the same resistance are one entry: the sheet states
      // what the character has, not how many items grant it.
      types.add(match[2]!);
      grouped.set(match[1]!, types);
      continue;
    }
    const display = conditionDisplayName(element.identity.name);
    if (display === null || seen.has(display)) continue;
    seen.add(display);
    described.push(display);
  }
  const lines: string[] = [];
  for (const group of DEFENCE_GROUPS) {
    const types = grouped.get(group.name);
    if (types === undefined || types.size === 0) continue;
    lines.push(`${group.label}: ${[...types].sort().join(", ")}`);
  }
  lines.push(...described);
  return lines;
}

/** "Resistance (Poison)" -> "Resistances. Poison" (conditional sheet display). */
function conditionDisplayName(name: string): string | null {
  const match = /^(.+?)\s+\((.+)\)$/.exec(name);
  if (match === null) return null;
  const type = match[1]!;
  const plural = type.endsWith("y") ? `${type.slice(0, -1)}ies` : `${type}s`;
  return `${plural}. ${match[2]}`;
}

function alignmentDeityNames(state: CharacterState, library: ElementLibrary): { alignment: string; deity: string } {
  let alignment = "";
  let deity = "";
  for (const node of treeNodes(state.elements)) {
    const registeredOrId = node.registered ?? node.id;
    if (node.type === "Alignment" && registeredOrId !== "" && registeredOrId !== undefined) {
      const element = library.byId.get(registeredOrId);
      if (element !== undefined) alignment = element.identity.name;
    }
    if (node.type === "Deity" && registeredOrId !== "" && registeredOrId !== undefined) {
      const element = library.byId.get(registeredOrId);
      if (element !== undefined) deity = element.identity.name;
    }
  }
  return { alignment, deity };
}

/**
 * The character's senses as the senses field prints them, each once with its
 * range: "Darkvision 60 ft.". A sense's range is the statistic named for it
 * (Superior Darkvision widens darkvision's), and a sense with no range prints
 * by name alone.
 *
 * The senses a feature states only in its text follow (see
 * `featureSenseLabels`), marked "(check features)" since their conditions are
 * in that text; a sense a Vision element already grants prints once, as the
 * Vision.
 */
function senseLabels(state: CharacterState, library: ElementLibrary, values: StatisticsValues): string[] {
  const visions = visionNames(state, library);
  const labels = visions.map((name) => {
    const range = values[`${name.toLowerCase().replace(/^superior\s+/, "")}:range`] ?? 0;
    return range > 0 ? `${name} ${range} ft.` : name;
  });
  const granted = new Set(visions.map((name) => name.toLocaleLowerCase()));
  for (const sense of featureSenseLabels(state, library, values)) {
    if (granted.has(sense.sense.toLocaleLowerCase())) continue;
    granted.add(sense.sense.toLocaleLowerCase());
    labels.push(sense.label);
  }
  return labels;
}

/** The feature types whose text can grant a sense the content has no Vision element for. */
const SENSE_FEATURE_TYPES: ReadonlySet<string> = new Set(["Class Feature", "Archetype Feature", "Racial Trait", "Feat"]);
const TEXT_SENSE = /\b(tremorsense|blindsight|truesight)\b/i;
/** A sentence that gives the sense to the character ("You have Blindsight", "grants you Tremorsense"), not to a creature it describes. */
const GRANTED_TO_YOU = /\byou\s+(?:gain|have|get|acquire)\b|\bgrants?\s+you\b/i;
const SENSE_RANGE = /\b(\d+)(?:-|\s+)(?:feet|foot|ft\b)/i;
const DEVILS_SIGHT = /^devil['\u2019]s\s+sight$/i;

/**
 * Senses the character's features grant in their text alone, in feature order:
 * the content gives Devil's Sight as a plain class feature and the 2024
 * tremorsense, blindsight and truesight as prose ("you gain Tremorsense with a
 * range of 60 feet"), never as a Vision element, so the senses field would
 * otherwise miss them.
 *
 * Conservative by design: only the class features, subclass features, racial
 * traits and feats the features box prints (same gates as `collectFeatures`),
 * and for a named sense only a sentence that gives it to the character and
 * states its range, read from that same sentence. Devil's Sight is matched by
 * its feature's name, its range from the sentence about seeing.
 */
function featureSenseLabels(
  state: CharacterState,
  library: ElementLibrary,
  values: StatisticsValues,
): Array<{ sense: string; label: string }> {
  const out: Array<{ sense: string; label: string }> = [];
  const homebrewSources = homebrewSourceNames(library);
  let requirementCtx: ReturnType<typeof elementRequirementContext> | undefined;
  const range = (sentence: string | undefined): string => {
    const match = sentence === undefined ? null : SENSE_RANGE.exec(sentence);
    return match === null ? "" : ` ${match[1]} ft.`;
  };
  for (const id of featureOrderIds(state, library)) {
    const element = library.byId.get(id);
    if (element === undefined || !SENSE_FEATURE_TYPES.has(element.identity.type)) continue;
    const cls = classOfElement(element, printsWithoutSheet(element, homebrewSources));
    if (cls !== "features" && cls !== "racial") continue;
    if (REQUIREMENT_GATED_FEATURE_TYPES.has(element.identity.type) && (element.requirements ?? "").trim() !== "") {
      requirementCtx ??= elementRequirementContext(state, library, values);
      if (!evaluateRequirements(element.requirements!, requirementCtx)) continue;
    }
    const sentences = descriptionToText(element.descriptionXml ?? "").replace(/\s+/g, " ").split(/(?<=[.!?])\s+/);
    if (DEVILS_SIGHT.test(element.identity.name.trim())) {
      const seeing = sentences.find((sentence) => /\bsee\b|\bdark/i.test(sentence) && SENSE_RANGE.test(sentence));
      out.push({ sense: element.identity.name.trim(), label: `${element.identity.name.trim()}${range(seeing)} (check features)` });
      continue;
    }
    for (const sentence of sentences) {
      const sense = TEXT_SENSE.exec(sentence)?.[1];
      if (sense === undefined || !GRANTED_TO_YOU.test(sentence) || !SENSE_RANGE.test(sentence)) continue;
      const name = `${sense[0]!.toLocaleUpperCase()}${sense.slice(1).toLocaleLowerCase()}`;
      out.push({ sense: name, label: `${name}${range(sentence)} (check features)` });
    }
  }
  return out;
}

function visionNames(state: CharacterState, library: ElementLibrary): string[] {
  const names: string[] = [];
  for (const node of treeNodes(state.elements)) {
    if (node.type === "Vision" && node.id !== "" && node.id !== undefined) {
      const element = library.byId.get(node.id);
      if (element !== undefined && !names.includes(element.identity.name)) {
        names.push(element.identity.name);
      }
    }
  }
  return names;
}

/**
 * Bonus-AC sources outside the base calculation, one "Name (bonus)" line per
 * source: active items (equipped or attuned, adorners included) first, then
 * registered features with an ac:misc rule. Condition-gated rules stay out —
 * they are circumstances, not always-on armor class.
 */
function acContributionLines(state: CharacterState, library: ElementLibrary, values: StatisticsValues): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  const addFromElement = (elementId: string, fallbackName?: string): void => {
    if (elementId === "" || seen.has(elementId)) return;
    seen.add(elementId);
    const element = library.byId.get(elementId);
    if (element === undefined) return;
    let total = 0;
    let alt: string | undefined;
    for (const rule of element.rules) {
      if (rule.kind !== "stat" || rule.name !== "ac:misc") continue;
      if (rule.condition !== undefined && rule.condition.trim() !== "" && !switchGateOpen(state, elementId, rule.condition)) continue;
      if (rule.value === undefined) continue;
      total += resolveRuleValue(rule, values);
      if (rule.alt !== undefined) alt = rule.alt;
    }
    // A group summing to zero or less is dropped from the AC total, so it
    // never earns a contribution line either.
    if (total <= 0) return;
    lines.push(`${alt ?? fallbackName ?? element.identity.name} (${total})`);
  };
  const linkedActive = new Map<string, boolean>();
  for (const item of state.items) {
    const active = itemBenefitsActive(library, item);
    for (const linkedId of [item.itemId, ...item.adorners]) {
      if (linkedId === "") continue;
      linkedActive.set(linkedId, (linkedActive.get(linkedId) ?? false) || active);
    }
  }
  for (const item of state.items) {
    if (!itemBenefitsActive(library, item)) continue;
    for (const activeId of [item.itemId, ...item.adorners]) {
      addFromElement(activeId, itemDisplayName(item, library));
    }
  }
  for (const id of registeredIds(state)) {
    // Item elements reachable through sum/tree registrations stay out unless
    // an owning record conveys benefits right now.
    if (linkedActive.get(id) === false) continue;
    addFromElement(id);
  }
  return lines;
}

function acMiscAlt(state: CharacterState, library: ElementLibrary): string | null {
  const ids = registeredIds(state);
  for (const id of ids) {
    const element = library.byId.get(id);
    if (element === undefined) continue;
    for (const rule of element.rules) {
      if (rule.kind !== "stat" || rule.name !== "ac:misc" || rule.alt === undefined) continue;
      return rule.alt;
    }
  }
  return null;
}

function unarmoredAlt(state: CharacterState, library: ElementLibrary): string | null {
  const ids = registeredIds(state);
  for (const id of ids) {
    const element = library.byId.get(id);
    if (element === undefined) continue;
    for (const rule of element.rules) {
      if (rule.kind !== "stat" || rule.name !== "ac:calculation") continue;
      if (rule.alt !== undefined) return rule.alt;
    }
  }
  return null;
}

interface CollectedFeature {
  /** The element the feature prints, which a tracker's sources name. */
  elementId: string;
  class: "features" | "racial";
  type: string;
  title: string;
  parenthetical: string | null;
  description: string;
}

/**
 * Associates registered ids with the owning class's current level. Class
 * grants are authored against that level, while the character's total level
 * also includes levels in other classes. The history is cropped to the
 * displayed level, as the calculator's classLevels is, so a delevel preview
 * reads the class levels it shows.
 */
function featureClassLevels(state: CharacterState): Map<string, number> {
  const classLevels = new Map<string, number>();
  for (const entry of state.levelHistory.slice(0, state.level)) {
    if (entry.isPending) continue;
    classLevels.set(entry.classId, Math.max(classLevels.get(entry.classId) ?? 0, entry.classLevel));
  }

  const levels = new Map<string, number>();
  const walk = (nodes: readonly TreeElement[], inherited?: number): void => {
    for (const node of nodes) {
      let current = inherited;
      if ((node.type === "Class" || node.type === "Multiclass") && node.registered !== undefined) {
        current = classLevels.get(node.registered) ?? inherited;
      }
      if (current !== undefined) {
        if (node.id !== "") levels.set(node.id, current);
        if (node.registered !== undefined && node.registered !== "") levels.set(node.registered, current);
      }
      walk(node.children, current);
    }
  };
  walk(state.elements);
  return levels;
}

/**
 * The ids granted by the character's active control items — inventory records
 * whose element is not physical equipment (`isPhysicalEquipment`). A grant
 * whose own level or requirements do not hold is left out, so an optional
 * class feature carried below its class level stays off the sheet.
 *
 * Grant types are deliberately not filtered here: `classOfElement` decides
 * what belongs in a feature box, so a control item granting a feat surfaces it
 * while one granting a spell or a proficiency does not.
 */
function activeControlGrantIds(state: CharacterState, library: ElementLibrary): string[] {
  const out: string[] = [];
  let ctx: ReturnType<typeof createRegistrationContext> | undefined;
  for (const item of state.items) {
    const element = library.byId.get(item.itemId);
    if (element === undefined || isPhysicalEquipment(element)) continue;
    if (!itemBenefitsActive(library, item)) continue;
    for (const rule of element.rules) {
      if (rule.kind !== "grant" || rule.id === undefined || rule.id === "") continue;
      if (rule.level !== undefined && rule.level > state.level) continue;
      if (rule.requirements !== undefined && rule.requirements.trim() !== "") {
        ctx ??= createRegistrationContext(state, library);
        if (!evaluateRequirements(rule.requirements, ctx)) continue;
      }
      out.push(rule.id);
    }
  }
  return out;
}

/**
 * The character's active control items — Supernatural Gifts, optional class
 * features, the `Additional …` records — in the order a reader meets them: one
 * switched on through Manage › Additional features is registered in the
 * elements tree and listed in the sum, and one carried as an equipment record
 * is on while its benefits are. Each id appears once, however it is held.
 */
function activeControlItemIds(state: CharacterState, library: ElementLibrary): string[] {
  const out: string[] = [];
  const isControl = (id: string): boolean => {
    const element = library.byId.get(id);
    return element !== undefined && (element.identity.type === "Item" || element.identity.type === "Magic Item")
      && !isPhysicalEquipment(element);
  };
  for (const entry of state.sum.elements) {
    if (isControl(entry.id) && !out.includes(entry.id)) out.push(entry.id);
  }
  for (const item of state.items) {
    if (isControl(item.itemId) && !out.includes(item.itemId) && itemBenefitsActive(library, item)) out.push(item.itemId);
  }
  return out;
}

/** Ordered feature ids: preserve registration order, then make wrapper
 * dependencies parent-before-child (observed: a selected enemy or
 * terrain follows the feature that explains that selection). */
function featureOrderIds(state: CharacterState, library: ElementLibrary): string[] {
  const order: string[] = [];
  const seen = new Set<string>();
  const nodes = treeNodes(state.elements);
  const wrapperChildren = new Map<string, string[]>();
  const dependencies = new Map<string, Set<string>>();
  for (const node of nodes) {
    for (const child of node.children) {
      if (child.registered === undefined || child.registered === "") continue;
      const parentId = node.registered ?? node.id;
      const children = wrapperChildren.get(parentId) ?? [];
      children.push(child.registered);
      wrapperChildren.set(parentId, children);
    }
    // Blank-id selection wrappers (for example Ability Score Improvement
    // slots) are bookkeeping nodes, not displayed feature parents. Only an
    // actual registered feature id can impose sheet ordering on its child.
    const parentIds = node.id === undefined || node.id === "" || !node.type.includes("Feature")
      ? []
      : [node.id];
    for (const child of node.children) {
      // Only registered wrapper children are dependency-selected values. Plain
      // child ids are ordinary feature nesting and must keep the sum's order.
      const childId = child.registered;
      if (childId === undefined || childId === "") continue;
      for (const parentId of parentIds) {
        const children = dependencies.get(parentId) ?? new Set<string>();
        children.add(childId);
        dependencies.set(parentId, children);
      }
    }
  }
  // Registers an id, the corpus grant-rule targets it unlocks that the
  // .dnd5e sum does not already list (observed: the Sacred Oath
  // auto-grants the Channel Divinity), and its wrapper-registered children.
  const sumIds = new Set(state.sum.elements.map((entry) => entry.id));
  const classLevels = featureClassLevels(state);
  const addGranted = (id: string, ownerClassLevel?: number): void => {
    if (id === "" || seen.has(id)) return;
    seen.add(id);
    order.push(id);
    const element = library.byId.get(id);
    if (element !== undefined) {
      for (const rule of element.rules) {
        if (rule.kind !== "grant" || rule.id === undefined || rule.id === "") continue;
        const level = ownerClassLevel ?? state.level;
        if (rule.level !== undefined && rule.level > level) continue;
        if (rule.requirements !== undefined && rule.requirements.trim() !== "") continue;
        if (rule.type !== undefined && rule.type !== "Class Feature") continue;
        if (sumIds.has(rule.id)) continue;
        addGranted(rule.id, ownerClassLevel);
      }
    }
  };
  for (const entry of state.sum.elements) {
    addGranted(entry.id, classLevels.get(entry.id));
    for (const childId of wrapperChildren.get(entry.id) ?? []) {
      addGranted(childId, classLevels.get(childId));
    }
  }
  for (const node of nodes) {
    const id = node.registered ?? node.id;
    if (id !== undefined) addGranted(id, classLevels.get(id));
  }
  // Control items are the corpus's on/off switches — the Tasha's optional
  // class features, Supernatural Gifts, the `Additional …` proxies. They live
  // in the equipment section rather than the registered tree, so the features
  // they grant never reach the sum. The statistics calculator already applies
  // an active control item's grants (see the items loop in collectRules); the
  // features box has to agree, or a feature silently affects the numbers while
  // its text is nowhere on the sheet.
  for (const id of activeControlGrantIds(state, library)) addGranted(id);

  // The sum is usually already in dependency order, but imported files and
  // edited snapshots can place a selected child before its parent. Consume
  // newly-ready children before the other ready entries so a wrapper's
  // selected value stays adjacent to the feature that explains it. Entries
  // with no dependency remain in their original stable order.
  const indegree = new Map(order.map((id) => [id, 0]));
  for (const [parent, children] of dependencies) {
    if (!indegree.has(parent)) continue;
    for (const child of children) {
      if (!indegree.has(child) || child === parent) continue;
      indegree.set(child, indegree.get(child)! + 1);
    }
  }
  const ready = order.filter((id) => indegree.get(id) === 0);
  const sorted: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    sorted.push(id);
    const newlyReady: string[] = [];
    for (const child of dependencies.get(id) ?? []) {
      if (!indegree.has(child) || child === id) continue;
      const next = indegree.get(child)! - 1;
      indegree.set(child, next);
      if (next === 0) newlyReady.push(child);
    }
    ready.unshift(...newlyReady);
  }
  // A malformed cyclic wrapper graph must not hide features. Keep its stable
  // source order as a deterministic fallback after the acyclic prefix.
  if (sorted.length !== order.length) {
    const included = new Set(sorted);
    sorted.push(...order.filter((id) => !included.has(id)));
  }
  return sorted;
}

function collectFeatures(
  state: CharacterState,
  library: ElementLibrary,
  values: StatisticsValues,
  inline?: Readonly<Record<string, string>>,
  resources: ResourcePrint = DEFAULT_RESOURCE_PRINT,
): {
  features: SheetRow[];
  racial: SheetRow[];
  orderedFeatures: SheetRow[];
  groups: Record<string, SheetRow[]>;
  /** The usage line of every printed feature that states one, tokens filled in. */
  usages: FeatureUsage[];
  /** The "Saving Throw Notes" text, read from the printed features and traits. */
  saveNote: string;
} {
  const out: CollectedFeature[] = [];
  const usages: FeatureUsage[] = [];
  const seen = new Set<string>();
  const senses = new Set(visionNames(state, library));
  const ids = featureOrderIds(state, library);
  const classLevels = featureClassLevels(state);
  let requirementCtx: ReturnType<typeof elementRequirementContext> | undefined;
  const homebrewSources = homebrewSourceNames(library);
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const element = library.byId.get(id);
    if (element === undefined) continue;
    const plainText = printsWithoutSheet(element, homebrewSources);
    const cls = classOfElement(element, plainText);
    // Senses print once, with their ranges, in the page's senses field
    // (details_vision); a trait that only names a sense the character has
    // would say it a second time.
    if (cls === "hidden" || cls === "proficiency" || cls === "language" || cls === "senses") continue;
    if (senses.has(element.identity.name)) continue;
    // A feature whose own requirements fail has been replaced (typically by a
    // subclass or optional-class-feature marker such as
    // ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_DRUID_WILD_SHAPE); the calculator
    // already ignores its rules, so its text must not print either. Feats
    // keep their prerequisites as advice, not as a gate.
    if (REQUIREMENT_GATED_FEATURE_TYPES.has(element.identity.type) && (element.requirements ?? "").trim() !== "") {
      requirementCtx ??= elementRequirementContext(state, library, values);
      if (!evaluateRequirements(element.requirements!, requirementCtx)) continue;
    }
    const sheet = element.sheets[0];
    if (sheet === undefined) {
      if (plainText) {
        out.push({
          elementId: id,
          type: element.identity.type,
          class: cls,
          title: element.identity.name,
          parenthetical: null,
          description: descriptionToText(element.descriptionXml).replace(/\s+/g, " ").trim(),
        });
        continue;
      }
      // Reference renders sheet-less class features name-only ("Fighting Style.")
      // but hides the internal ASI-feat stubs ("Feat (4)").
      if (element.identity.type !== "Class Feature" || element.identity.id.startsWith("ID_INTERNAL_")) continue;
      out.push({ elementId: id, type: element.identity.type, class: cls, title: element.identity.name, parenthetical: null, description: "" });
      continue;
    }
    // Class grants tier their text by the owning class's level, so a
    // multiclass character reads the tier its class has reached.
    const description = sheetDescriptionAtLevel(sheet, classLevels.get(id) ?? state.level);
    if (description === undefined) continue;
    const parenthetical = featureParenthetical(sheet, description);
    const usageLine = description.usage ?? sheet.usage;
    if (usageLine !== undefined && usageLine !== "") {
      usages.push({
        elementId: id,
        title: sheet.alt !== undefined && sheet.alt !== "" ? sheet.alt : element.identity.name,
        usage: substitute(usageLine, values, inline),
      });
    }
    out.push({
      elementId: id,
      class: cls,
      type: element.identity.type,
      title: sheet.alt !== undefined && sheet.alt !== "" ? sheet.alt : element.identity.name,
      parenthetical: parenthetical === "" ? null : substitute(parenthetical, values, inline),
      description: substitute(
        JOIN_SHEET_TEXT_IDS.has(id) ? description.text.replace(/\s*[\r\n]+\s*/g, " ") : description.text,
        values,
        inline,
      ),
    });
  }
  // A control item is a switch, not a feature, so it never prints in a
  // features box; but a usage line it states ("3/Long Rest" on a DM's gift) is
  // a limited use the character tracks, the same as a feat's.
  const usageIds = new Set(usages.map((entry) => entry.elementId));
  for (const id of activeControlItemIds(state, library)) {
    const element = library.byId.get(id);
    const sheet = element?.sheets[0];
    if (element === undefined || sheet === undefined || usageIds.has(id)) continue;
    if (element.sheets.some((entry) => entry.display === false)) continue;
    const description = sheetDescriptionAtLevel(sheet, state.level);
    const usageLine = description?.usage ?? sheet.usage;
    if (usageLine === undefined || usageLine === "") continue;
    usageIds.add(id);
    usages.push({
      elementId: id,
      title: sheet.alt !== undefined && sheet.alt !== "" ? sheet.alt : element.identity.name,
      usage: substitute(usageLine, values, inline),
    });
  }
  // A tracker closes the text of the first printed feature that spends it.
  // Asked for, a "Resources" paragraph closes the features text with every
  // tracker, those the features already show included (trackers an item
  // spends, those kept by hand too): every template has that box, and what it
  // cannot hold continues on a continuation page.
  const trackers = resources.printed ? buildTrackers(state, library, values, usages) : [];
  const inlineUses = resources.inline ? featureTrackers(trackers, out) : new Map<string, TrackerDto[]>();
  const statedUsage = new Set(usages.map((entry) => entry.elementId));
  const withUses = (item: CollectedFeature): string => {
    const owned = inlineUses.get(item.elementId);
    // A feature whose line states no usage ("2/Long Rest") gets the recharge with its uses.
    const uses = owned === undefined ? null : inlineUsesText(owned, { recharge: !statedUsage.has(item.elementId) });
    return uses === null ? item.description : `${item.description.trim()} ${uses}`.trim();
  };
  const rows = (filter: (item: CollectedFeature) => boolean): SheetRow[] =>
    out.filter(filter).map((item) => ({
      kind: "lines",
      lines: [featureLine(item.title, item.parenthetical, withUses(item))],
    }));
  // Every row of the features box lands in exactly one group, so a split
  // layout prints everything the combined box does.
  const inBox = (item: CollectedFeature): boolean => item.class === "features";
  const groupRows = (group: ReturnType<typeof featureGroup>): SheetRow[] =>
    rows((item) => inBox(item) && featureGroup(item) === group);
  const classRows = groupRows("class-features");
  const subclassRows = groupRows("subclass-features");
  const featRows = groupRows("feats");
  // The combined box reads in the grouped layouts' order (class features, then
  // subclass features, then feats), each group in sheet order. The content
  // registers a subclass choice ahead of its class's own features, so the
  // plain feature order would print the subclass first.
  const boxRows = [...classRows, ...subclassRows, ...featRows];
  const resourceText = resources.printed && resources.list ? resourceSheetText(trackers) : null;
  const resourceRows: SheetRow[] = resourceText === null ? [] : [{ kind: "lines", lines: [resourceText] }];
  return {
    features: [...boxRows, ...resourceRows],
    racial: rows((item) => item.class === "racial"),
    orderedFeatures: [...boxRows, ...resourceRows],
    groups: {
      "class-features": [...classRows, ...resourceRows],
      "subclass-features": subclassRows,
      feats: featRows,
    },
    usages,
    saveNote: savingThrowNote(out.map((item) => ({ title: item.title, text: item.description }))),
  };
}

/** Which of the split features boxes a feature-box row prints in. */
function featureGroup(item: CollectedFeature): "class-features" | "subclass-features" | "feats" {
  return ["Archetype", "Archetype Feature"].includes(item.type) ? "subclass-features"
    : ["Feat", "Feat Feature"].includes(item.type) ? "feats"
      : "class-features";
}

/**
 * The trackers whose uses close each printed feature's text, by element id.
 * A tracker goes to the first printed feature that spends it, in sheet order:
 * the species traits, then the class features, the subclass features and the
 * feats. So a pool several features share closes the first of them. A tracker
 * kept by hand, and one only an item or an unprinted element spends, closes
 * none.
 */
function featureTrackers(trackers: readonly TrackerDto[], printed: readonly CollectedFeature[]): Map<string, TrackerDto[]> {
  const boxes = ["class-features", "subclass-features", "feats"] as const;
  const rank = new Map<string, number>();
  printed.forEach((item, index) => {
    const box = item.class === "racial" ? 0 : 1 + boxes.indexOf(featureGroup(item));
    if (!rank.has(item.elementId)) rank.set(item.elementId, box * printed.length + index);
  });
  const owned = new Map<string, TrackerDto[]>();
  for (const tracker of trackers) {
    if (tracker.tracked === false) continue;
    let owner: string | undefined;
    let ownerRank = Infinity;
    for (const { elementId } of tracker.sources) {
      const at = elementId === undefined ? undefined : rank.get(elementId);
      if (at === undefined || at >= ownerRank) continue;
      owner = elementId;
      ownerRank = at;
    }
    if (owner === undefined) continue;
    owned.set(owner, [...(owned.get(owner) ?? []), tracker]);
  }
  return owned;
}

/**
 * The usage line of every feature the sheet prints that states one, and of
 * every active control item (a Supernatural Gift) that does, with its
 * `{{token}}` filled in ("{{proficiency}}/Long Rest" is "3/Long Rest"). The
 * Resources page reads its book trackers from these.
 */
export function featureUsageEntries(
  state: CharacterState,
  library: ElementLibrary,
  values: StatisticsValues,
  inline: Readonly<Record<string, string>>,
): FeatureUsage[] {
  return collectFeatures(state, library, values, inline).usages;
}

/** Feature types whose own `<requirements>` decide whether they print. */
const REQUIREMENT_GATED_FEATURE_TYPES: ReadonlySet<string> = new Set([
  "Class Feature",
  "Archetype Feature",
  "Racial Trait",
]);

/**
 * Element types whose sheet text belongs in the Features & Traits box. The
 * box is filled from this whitelist — a registered element of any other type
 * (Deity, Alignment, Size, Background, …) never reaches the trait boxes no
 * matter what its sheet node says; a Deity, for example, only feeds the
 * header's deity field.
 */
const FEATURE_BOX_TYPES: ReadonlySet<string> = new Set([
  "Language Feature",
  "Class",
  "Class Feature",
  "Archetype",
  "Archetype Feature",
  "Feat",
  "Feat Feature",
  // A feature made in the builder that belongs to neither race, class nor feats.
  CUSTOM_OTHER_TYPE,
]);

/** Element types whose sheet text belongs in the racial-traits box. */
const RACIAL_BOX_TYPES: ReadonlySet<string> = new Set([
  "Race",
  "Sub Race",
  "Race Variant",
  "Racial Trait",
  "Dragonmark",
]);

/** The names of the sources the in-app homebrew editor (or any author) marked `homebrew`. */
function homebrewSourceNames(library: ElementLibrary): ReadonlySet<string> {
  const names = new Set<string>();
  for (const source of library.sources.values()) {
    if (source.setters.some((setter) => setter.name === "homebrew" && setter.value.trim().toLowerCase() === "true")) {
      names.add(source.identity.name);
    }
  }
  return names;
}

/** Feature types that, written by hand without a `<sheet>` block, still print their text. */
const PLAIN_TEXT_FEATURE_TYPES: ReadonlySet<string> = new Set(["Racial Trait", "Feat", "Archetype Feature"]);

/**
 * Whether a trait with no `<sheet>` block prints its name and description.
 * Book content without a sheet block is deliberately unprinted (option stubs,
 * ability-score helpers), so this is limited to homebrew sources, where an
 * author who wrote no sheet text still expects the feature on the sheet.
 * Internal helper elements stay off.
 */
function printsWithoutSheet(element: ParsedElement, homebrewSources: ReadonlySet<string>): boolean {
  if (element.sheets.length > 0) return false;
  if (!PLAIN_TEXT_FEATURE_TYPES.has(element.identity.type)) return false;
  if (element.identity.id.startsWith("ID_INTERNAL_") || element.identity.source === "Internal") return false;
  return homebrewSources.has(element.identity.source);
}

function classOfElement(
  element: ParsedElement,
  plainText = false,
): "senses" | "features" | "racial" | "proficiency" | "language" | "hidden" {
  if (element.sheets.length === 0 && element.identity.type !== "Class Feature" && !plainText) return "hidden";
  if (element.sheets.some((sheet) => sheet.display === false)) return "hidden";
  const { type, name } = element.identity;
  // "+1 to one score" entries render through the abilities panel, never as
  // trait lines.
  if (name.startsWith("Ability Score Increase") || name.startsWith("Ability Score Improvement")) return "hidden";
  if (type === "Vision") return "senses";
  if (RACIAL_BOX_TYPES.has(type)) return "racial";
  if (type === "Proficiency") return "proficiency";
  if (type === "Language") return "language";
  return FEATURE_BOX_TYPES.has(type) ? "features" : "hidden";
}

function proficiencyParts(name: string): { category: string; item: string } | null {
  const match = /^(.+?)\s+Proficiency\s+\((.+)\)$/.exec(name);
  if (match === null) return null;
  return { category: match[1]!, item: match[2]! };
}

function languageName(name: string): string {
  const match = /^Language\s+\((.+)\)$/.exec(name);
  return match === null ? name : match[1]!;
}

/** Helvetica AFM glyph widths (1/1000 em) for the profile-column
 * line-wrap estimation. Unknown glyphs fall back to 500. */
const GLYPH_WIDTHS: Record<string, number> = {
  " ": 278, "!": 278, '"': 355, "#": 556, "$": 556, "%": 889, "&": 667, "'": 191,
  "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  "0": 556, "1": 556, "2": 556, "3": 556, "4": 556, "5": 556, "6": 556, "7": 556,
  "8": 556, "9": 556, ":": 278, ";": 278, "=": 584, "?": 556, "@": 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500,
  K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611,
  U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
  a: 500, b: 556, c: 500, d: 556, e: 500, f: 278, g: 556, h: 556, i: 222, j: 222,
  k: 500, l: 222, m: 833, n: 556, o: 500, p: 556, q: 556, r: 333, s: 389, t: 278,
  u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
  "\u2019": 191, "\u2018": 191, "\u201C": 389, "\u201D": 389,
  "\u2013": 500, "\u2014": 1000, "\u00E9": 500, "\u00C6": 1000,
};

/** The page-1 "PROFICIENCIES & LANGUAGES" column: the text box is ~195 units
 * wide at ~9.5pt (geometry: x 410-612 with margins). */
const PROFILE_COLUMN_WIDTH = 195;
const PROFILE_FONT_SIZE = 9.5;

function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += GLYPH_WIDTHS[ch] ?? 500;
  return (width * PROFILE_FONT_SIZE) / 1000;
}

/** Greedy word wrap matching the column rendering. */
function wrapColumnLine(text: string): string[] {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line === "" ? word : `${line} ${word}`;
    if (line !== "" && textWidth(candidate) > PROFILE_COLUMN_WIDTH) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line !== "") lines.push(line);
  return lines.length > 0 ? lines : [""];
}

function buildProficiencySection(
  state: CharacterState,
  library: ElementLibrary,
): { proficiencyRows: SheetRow[]; languageRows: SheetRow[] } {
  const ids = featureOrderIds(state, library);
  const registeredLanguageIds = new Set<string>();
  const classNestedLanguageIds = new Set<string>();
  for (const node of treeNodes(state.elements)) {
    if (node.registered !== undefined && node.registered !== "" && library.byId.get(node.registered)?.identity.type === "Language") {
      registeredLanguageIds.add(node.registered);
    }
    if (node.id !== "" && library.byId.get(node.id)?.identity.type === "Class Feature") {
      for (const child of node.children) {
        if (library.byId.get(child.id)?.identity.type === "Language") classNestedLanguageIds.add(child.id);
      }
    }
  }
  const groups = new Map<string, string[]>();
  const orderedCategories: Array<{ category: string; rank: number }> = [];
  const languages: string[] = [];
  const registeredLanguages: string[] = [];
  const classLanguages: string[] = [];
  const order: string[] = [];
  for (const id of ids) {
    const element = library.byId.get(id);
    if (element === undefined) continue;
    if (element.identity.type === "Language") {
      const name = languageName(element.identity.name);
      const classNested = classNestedLanguageIds.has(id);
      const list = classNested ? classLanguages : registeredLanguageIds.has(id) ? registeredLanguages : languages;
      if (!list.includes(name)) list.push(name);
      if (!order.includes(`lang:${name}`)) order.push(`lang:${name}`);
      continue;
    }
    if (element.identity.type !== "Proficiency") continue;
    if (hasRegisteredProficiencyAncestor(state, library, id)) continue;
    const parts = proficiencyParts(element.identity.name);
    if (parts === null || parts.category === "Saving Throw") continue;
    if (!groups.has(parts.category)) {
      groups.set(parts.category, []);
      const rank = ["Armor", "Weapon", "Tool"].indexOf(parts.category);
      orderedCategories.push({ category: parts.category, rank: rank < 0 ? 99 : rank });
    }
    const list = groups.get(parts.category)!;
    if (!list.includes(parts.item)) {
      list.push(parts.item);
      order.push(`${parts.category}:${parts.item}`);
    }
  }
  void order;
  for (const name of registeredLanguages) {
    if (!languages.includes(name)) languages.push(name);
  }
  for (const name of classLanguages) {
    if (!languages.includes(name)) languages.push(name);
  }
  orderedCategories.sort((a, b) => a.rank - b.rank);
  const fixedCategories = ["Armor", "Weapon", "Tool"];
  const categoryTexts: Array<{ category: string; text: string }> = fixedCategories.map((category) => ({
    category,
    text: `${category} Proficiencies. ${groups.get(category)?.join(", ") ?? "\u2013"}`,
  }));
  for (const entry of orderedCategories) {
    if (fixedCategories.includes(entry.category)) continue;
    categoryTexts.push({
      category: entry.category,
      text: `${entry.category} Proficiencies. ${groups.get(entry.category)!.join(", ")}`,
    });
  }
  const proficiencyRows: SheetRow[] = categoryTexts.map((entry) => ({
    kind: "tokens",
    tokens: entry.text.split(/\s+/),
  }));
  // The languages block renders at the foot of the proficiencies column; the
  // the extraction's y-60 band boundary keeps its first line in the
  // proficiencies section only while the proficiency block stays within five
  // wrapped lines.
  const proficiencyLines = categoryTexts.reduce(
    (sum, entry) => sum + wrapColumnLine(entry.text).length,
    0,
  );
  const languageText = languages.length > 0 ? `Languages. ${languages.join(", ")}` : "Languages. –";
  const languageLines = wrapColumnLine(languageText).map((line) => line.split(/\s+/));
  if (languages.length === 0 || proficiencyLines <= 5) {
    proficiencyRows.push({ kind: "tokens", tokens: languageLines[0]! });
    return {
      proficiencyRows,
      languageRows: languageLines.slice(1).map((tokens) => ({ kind: "tokens", tokens })),
    };
  }
  return {
    proficiencyRows,
    languageRows: languageLines.map((tokens) => ({ kind: "tokens", tokens })),
  };
}

function hasRegisteredProficiencyAncestor(state: CharacterState, library: ElementLibrary, id: string): boolean {
  const registeredProficiencyIds = new Set<string>();
  for (const node of treeNodes(state.elements)) {
    const candidate = node.registered ?? node.id;
    if (candidate === undefined || candidate === "" || candidate === id) continue;
    const element = library.byId.get(candidate);
    if (element !== undefined && element.identity.type === "Proficiency") {
      registeredProficiencyIds.add(candidate);
    }
  }
  if (registeredProficiencyIds.size === 0) return false;
  let found = false;
  const walk = (nodes: readonly TreeElement[], underRegisteredProficiency: boolean): boolean => {
    for (const node of nodes) {
      const ownId = node.registered ?? node.id;
      if (ownId === id) {
        // stop at the first tree occurrence: only a registered proficiency
        // ancestor ABOVE it hides it (the same element id may appear twice,
        // e.g. a race weapon under a racial trait and under a class group).
        found = underRegisteredProficiency;
        return false;
      }
      const next = underRegisteredProficiency || registeredProficiencyIds.has(ownId ?? "");
      if (!walk(node.children, next)) return false;
    }
    return true;
  };
  walk(state.elements, false);
  return found;
}

const NOTES_PAGE_MAX_CHARS = 500;

/** Short note columns fit the dedicated full-sheet notes page. Longer imported
 * note prose follows the existing character-page overflow projection instead
 * of creating a page whose fixed template cannot contain it. */
function notesFitDedicatedPage(state: CharacterState): boolean {
  const notes = [state.notes.left, state.notes.right].filter((note) => note.trim() !== "");
  return notes.length > 0 && notes.every((note) => note.trim().length <= NOTES_PAGE_MAX_CHARS);
}

/** Background feature text is emitted by the sheet writer as one text flow.
 * Its paragraph breaks are not represented by a separating extraction space;
 * retain that boundary behavior while ordinary spaces still delimit tokens. */
function backgroundFeatureTokens(name: string, description: string): string[] {
  const text = `${name}${description === "" ? "" : ` ${description}`}`.trim();
  if (text === "") return [];
  return text.replace(/[\r\n]+/g, "").split(/[ \t]+/).filter((token) => token !== "");
}

function buildPage2(state: CharacterState, library: ElementLibrary): SheetPage {
  const sections: SheetSection[] = [];
  const genderTokens: string[] = [];
  if (state.gender !== "") genderTokens.push(state.gender);
  if (state.appearance.age !== "") genderTokens.push(state.appearance.age);
  if (state.appearance.height !== "") genderTokens.push(...state.appearance.height.split(/\s+/));
  if (state.appearance.weight !== "") genderTokens.push(...state.appearance.weight.split(/\s+/));
  sections.push({ title: "gender", rows: [{ kind: "tokens", tokens: genderTokens }] });
  const nameTokens: string[] = state.name === "" ? [] : state.name.split(/\s+/);
  for (const key of ["eyes", "skin", "hair"] as const) {
    if (state.appearance[key] !== "") nameTokens.push(...state.appearance[key].split(/\s+/));
  }
  sections.push({ title: "name", rows: [{ kind: "tokens", tokens: nameTokens }] });
  sections.push({ title: "eyes-skin-hair", rows: [{ kind: "tokens", tokens: [] }] });
  sections.push({ title: "portrait", rows: [] });
  sections.push({
    title: "backstory",
    rows:
      state.backstory.trim() === ""
        ? []
        : [{ kind: "lines", lines: [state.backstory.trim()] }],
  });
  for (const [title, text] of [
    ["personality-traits", state.backgroundTraits.traits],
    ["ideals", state.backgroundTraits.ideals],
    ["bonds", state.backgroundTraits.bonds],
    ["flaws", state.backgroundTraits.flaws],
  ] as const) {
    sections.push({
      title,
      rows: text.trim() === "" ? [] : [{ kind: "lines", lines: [text.trim()] }],
    });
  }
  const featureTokens = backgroundFeatureTokens(state.backgroundFeature.name, backgroundFeatureDescription(state, library));
  sections.push({ title: "background-feature", rows: [{ kind: "tokens", tokens: featureTokens }] });
  sections.push({
    title: "trinket",
    rows:
      state.backgroundTraits.trinket.trim() === ""
        ? []
        : [{ kind: "lines", lines: [state.backgroundTraits.trinket.trim()] }],
  });
  sections.push({
    title: "additional-features",
    rows:
      state.additionalFeatures.trim() === ""
        ? []
        : [{ kind: "lines", lines: [state.additionalFeatures.trim()] }],
  });
  return { page: 2, templateKind: "background", sections };
}

/**
 * The companion page. The template is an AcroForm like the other pages, so
 * the values ride in the model's shared form-value map under the template's
 * `companion_*` field names; the section rows carry the flowed text (traits,
 * actions, reactions) the form fields cannot size themselves.
 */
function buildCompanionPage(companion: CompanionDto, page: number): SheetPage {
  // Traits and actions are rules text, not a list of labels: each reads
  // "Name. What it does", the way a stat block prints them.
  const featureLines: string[] = [];
  const appendFeatures = (features: readonly CompanionFeatureDto[]): void => {
    for (const feature of features) {
      featureLines.push(
        feature.description === "" ? `${feature.name}.` : `${feature.name}. ${feature.description}`,
      );
    }
  };
  appendFeatures(companion.traits);
  appendFeatures(companion.actions);
  appendFeatures(companion.reactions);

  const statLines: string[] = [];
  for (const [label, text] of [
    ["Skills", companion.skills],
    ["Saving Throws", companion.savingThrows],
    ["Senses", companion.senses],
    ["Languages", companion.languages],
    ["Damage Resistances", companion.damageResistances],
    ["Damage Immunities", companion.damageImmunities],
    ["Damage Vulnerabilities", companion.damageVulnerabilities],
    ["Condition Immunities", companion.conditionImmunities],
  ] as const) {
    if (text.trim() !== "") statLines.push(`${label}. ${text.trim()}`);
  }

  return {
    page,
    templateKind: "companion",
    sections: [
      {
        title: "companion-features",
        rows: featureLines.length === 0 ? [] : [{ kind: "lines", lines: featureLines }],
      },
      {
        title: "companion-statistics",
        rows: statLines.length === 0 ? [] : [{ kind: "lines", lines: statLines }],
      },
    ],
  };
}

/**
 * The hit dice a stat block's hit point text gives: "[d8s] equal to your
 * Ranger level" is that class's level of that die, and a dice expression such
 * as "11 (2d8 + 2)" is its dice. Anything else is left for the player; prose
 * would be cut off in the box.
 */
function companionHitDice(hitPointsText: string, statistics: Readonly<Record<string, number>>): string {
  const perLevel = /\[?\s*(d\d+)s?\s*\]?\s+equal to your ([a-z][a-z' -]*?) level/i.exec(hitPointsText);
  if (perLevel !== null) {
    const level = statistics[`level:${perLevel[2]!.trim().toLowerCase()}`] ?? 0;
    return level > 0 ? `${level}${perLevel[1]!.toLowerCase()}` : "";
  }
  return /\(\s*(\d+d\d+)\s*(?:[+-]\s*\d+\s*)?\)/i.exec(hitPointsText)?.[1]?.toLowerCase() ?? "";
}

/** The companion template's AcroForm values. */
function companionFormValues(companion: CompanionDto, statistics: Readonly<Record<string, number>>): Record<string, string> {
  const fields: Record<string, string> = {
    companion_name: companion.name,
    companion_kind: companion.kind !== "" ? companion.kind : companion.creatureType,
    companion_owner: companion.owner,
    companion_build: companion.build,
    companion_challenge: companion.challenge,
    // The number, computed where the content gives a rule for it; the text's
    // own prose ("13 + your Wisdom modifier") would be cut off in the box.
    companion_armor_class: companion.armorClass > 0 ? String(companion.armorClass) : companion.armorClassText,
    companion_hp_max: String(companion.maxHp),
    // Left for the player to write in.
    companion_hp_current: "",
    companion_hd: companionHitDice(companion.hitPointsText, statistics),
    companion_initiative: signed(companion.initiative),
    // A bonus, signed like the initiative beside it.
    companion_proficiency: signed(companion.proficiency),
    companion_proficiency_bonus: signed(companion.proficiency),
    companion_speed: companion.speedText,
    companion_speed_walking: `${companion.speed}`,
  };
  for (const speed of ["Fly", "Climb", "Swim", "Burrow"] as const) {
    const value = companion[`speed${speed}` as const];
    fields[`companion_speed_${speed.toLowerCase()}`] = value > 0 ? `${value}` : "";
  }
  for (const ability of companion.abilities) {
    const key = ability.name.slice(0, 3).toLowerCase();
    fields[`companion_${key}_score`] = String(ability.score);
    fields[`companion_${key}_modifier`] = signed(ability.modifier);
  }
  return fields;
}

function buildNotesPage(state: CharacterState): SheetPage {
  const rows: SheetRow[] = [];
  for (const note of [state.notes.left, state.notes.right]) {
    if (note.trim() !== "") rows.push({ kind: "lines", lines: [note.trim()] });
  }
  return {
    page: 4,
    templateKind: "generic",
    sections: [{ title: "notes", rows }],
  };
}

// ---------------------------------------------------------------------------
// Page 3: inventory
// ---------------------------------------------------------------------------

function buildInventoryPage(
  state: CharacterState,
  library: ElementLibrary,
  values: StatisticsValues,
  canonical: boolean,
  inventoryNotes: boolean,
): SheetPage {
  const inventory = buildInventoryDto(state, library, values["attunement:max"] ?? 3);
  const effectiveStrength = values["strength:score"] ?? state.abilities.strength;
  const sections: SheetSection[] = [];
  const rows: SheetRow[] = [];
  const gearRows: SheetRow[] = [];
  const magicRows: SheetRow[] = [];
  const magicFlags = state.items.map((item) => isMagicItem(item, library));
  // Each row keeps the records it stands for, so its weight is their stack
  // total (`stackPounds`), the figure the drawn tables and Weight Carried use.
  // This projection (the canonical layout and the notes column's run
  // positions) has a single gear list and no Mounts & Vehicles area, so
  // carried mounts and vehicles stay listed in it, weighed the same way.
  type ProjectedRow = { item: InventoryItemDto; records: Array<CharacterState["items"][number]> };
  const gear: ProjectedRow[] = [];
  const magic: ProjectedRow[] = [];
  inventory.items.forEach((item, i) => {
    // Proxy items created for additional spells/proficiencies are persisted
    // in the document but are hidden from the inventory table.
    const stateItem = state.items[i];
    if (isHiddenInventoryItem(stateItem, library)) return;
    const records = stateItem === undefined ? [] : [stateItem];
    if (magicFlags[i] === true) magic.push({ item, records });
    else {
      const type = library.byId.get(item.itemId)?.identity.type;
      const aggregate = stateItem !== undefined && (type === "Weapon" || type === "Armor") && !item.isEquipped && stateItem.adorners.length === 0;
      const existing = aggregate ? gear.find((entry) => entry.item.itemId === item.itemId && !entry.item.isEquipped) : undefined;
      if (existing !== undefined) {
        existing.item.amount += item.amount;
        existing.records.push(...records);
      } else gear.push({ item: { ...item }, records });
    }
  });
  for (let i = 0; i < Math.max(gear.length, magic.length); i++) {
    if (i < gear.length) {
      const row = itemRow(gear[i]!, library);
      gearRows.push(row);
      rows.push(row);
    }
    if (i < magic.length) {
      const row = itemRow(magic[i]!, library);
      magicRows.push(row);
      rows.push(row);
    }
  }
  rows.push({
    kind: "tokens",
    tokens: [`${inventory.attunedItemCount}`, "/", `${inventory.maxAttunedItemCount}`],
  });
  rows.push({
    kind: "tokens",
    tokens: [
      `${inventory.coins.copper}`,
      `${inventory.coins.silver}`,
      `${inventory.coins.electrum}`,
      `${inventory.coins.gold}`,
      `${inventory.coins.platinum}`,
    ],
  });
  rows.push({
    kind: "tokens",
    tokens: [
      ...(inventory.equipmentWeight > 0 ? [`${Math.round(inventory.equipmentWeight * 10) / 10}`] : []),
      "lb",
      "/",
      `${effectiveStrength * 15}`,
      "lb",
      `${effectiveStrength * 30}`,
      "lb",
    ],
  });
  const sidebarRows: SheetRow[] = [];
  const sidebars: Array<{ title: string; html: string }> = [];
  for (const entry of [
    ...inventoryColumnEntries(state, library, { notes: inventoryNotes }),
    ...equipmentTables(state, library, inventory).overflow,
  ]) {
    sidebars.push({ title: entry.title, html: entry.html });
    sidebarRows.push({
      kind: "tokens",
      tokens: [...`${entry.title}.`.split(/\s+/), ...entry.text.split(/\s+/)],
    });
  }
  const rowTokens = (row: SheetRow): string[] => row.kind === "tokens" ? [...row.tokens] : row.lines.flatMap((line) => line.split(/\s+/));
  const inventoryColumns: readonly [readonly (readonly string[])[], readonly (readonly string[])[]] = [
    gearRows.map(rowTokens),
    magicRows.map(rowTokens),
  ];
  const inventorySummaryRows = rows.slice(gearRows.length + magicRows.length).map(rowTokens);
  sections.push({
    title: "inventory",
    rows: [...sidebarRows, ...rows],
    ...(sidebars.length === 0 ? {} : {
      positionedRuns: inventoryRuns(
        inventoryColumns,
        sidebars,
        inventorySummaryRows,
      ),
      ...(canonical
        ? { canonicalRuns: canonicalInventoryRuns(inventoryColumns, sidebars, inventorySummaryRows) }
        : {}),
    }),
  });
  sections.push({
    title: "treasure",
    rows: state.treasureNote.trim() === "" ? [] : [{ kind: "lines", lines: [state.treasureNote.trim()] }],
  });
  sections.push({ title: "stored-items", rows: [] });
  sections.push({
    title: "quest-trinkets",
    rows: state.quest.trim() === "" ? [] : [{ kind: "lines", lines: [state.quest.trim()] }],
  });
  void values;
  return { page: 3, templateKind: "equipment", sections };
}

/** One description in the equipment page's notes column. */
export interface InventoryColumnEntry {
  /** The item's display name, printed as the entry's run-in title. */
  title: string;
  /** The description markup the positioned column lays out. */
  html: string;
  /** The same description as plain text (the notes field and the row tokens). */
  text: string;
}

/**
 * One row of the equipment page's gear, magic item, valuables or cargo tables.
 * `pounds` is the stack's total weight, kept unrounded for the notes column,
 * which has room to print what the narrow lb cell (`weight`) cannot.
 */
interface EquipmentRow { name: string; count: number | string; weight: string; pounds?: number }

const GEAR_ROWS = 40;
const MAGIC_ROWS = 20;
const VALUABLE_ROWS = 10;
const CARGO_ROWS = 10;
const CARGO_CONTAINERS = 2;

/**
 * The lb cell of a table row: the stack's total weight, the figure Weight
 * Carried adds up, so the column sums to it. The cell is three characters wide
 * at the table's size, so a total of 10 lb or more prints in whole pounds, a
 * total under a pound drops its leading zero (".5"), and only a total too
 * small for a tenth keeps hundredths (".05"); a cut-short weight would
 * otherwise go to a continuation page of its own. Nothing to weigh prints
 * the table's dash.
 */
function stackWeightCell(pounds: number): string {
  if (!(pounds > 0)) return "\u2014";
  const tenths = Math.round(pounds * 10) / 10;
  const value = tenths >= 10 ? Math.round(pounds) : tenths > 0 ? tenths : Math.round(pounds * 100) / 100 || 0.01;
  return weightToken(value);
}

/**
 * The total weight of the records a table row stands for: each record's own
 * stack weight (`itemWeightPounds`, what Weight Carried adds up), summed when
 * one row stands for several records.
 */
function stackPounds(library: ElementLibrary, records: ReadonlyArray<CharacterState["items"][number]>): number {
  return records.reduce((total, record) => total + itemWeightPounds(library, record), 0);
}

/** A stack's weight in the notes column, where there is room for a tenth of a pound ("12.5 lb"). */
function stackWeightNote(row: EquipmentRow): string {
  if (row.pounds !== undefined) {
    if (!(row.pounds > 0)) return "";
    const tenths = Math.round(row.pounds * 10) / 10;
    return `${tenths > 0 ? tenths : Math.round(row.pounds * 100) / 100 || 0.01} lb`;
  }
  return row.weight !== "" && row.weight !== "\u2014" ? `${row.weight} lb` : "";
}

/** A group of rows the tables had no room for, printed in the notes column instead. */
function overflowEntry(title: string, rows: readonly EquipmentRow[]): InventoryColumnEntry {
  const text = rows
    .map((row) => {
      const detail = [row.count !== "" && row.count !== 1 ? `×${row.count}` : "", stackWeightNote(row)]
        .filter((part) => part !== "")
        .join(", ");
      return detail === "" ? row.name : `${row.name} (${detail})`;
    })
    .join("; ");
  return { title, html: `<p>${escapeHtml(text)}.</p>`, text: `${text}.` };
}

/** A container without cargo rows that holds nothing, named so the page still lists it. */
function emptyContainerEntry(container: string): InventoryColumnEntry {
  return { title: `${container}, stowed`, html: "<p>Empty.</p>", text: "Empty." };
}

/**
 * The rows of the equipment page's tables: adventuring gear (40 rows), magic
 * items (20) and valuables (10, the Treasure category: gems, art objects), plus
 * the cargo of the two named containers (10 rows each). A stowed item prints
 * only with its container's cargo, never in the other tables as well.
 *
 * Magic and valuable overflow continues in the gear table under a labeled
 * separator row while it has room. Whatever no table can hold (gear past row
 * 40, magic items and valuables once the gear table is full, a third container
 * -- named even when empty -- and the items past a container's tenth) is
 * returned as `overflow`, entries for the notes column, which flows onto
 * continuation pages. A character's
 * things never drop off the sheet at a table's cap.
 *
 * Every lb cell is the stack's total (`itemWeightPounds`, what Weight Carried
 * sums), not the per-unit text: twenty arrows weigh 1, where the content's
 * "1/20" would not fit the cell. Cargo weight is what the item itself weighs,
 * without the stowed exclusion the carried-weight total applies.
 *
 * Carried mounts and vehicles (see `isMountOrVehicle`) print in the Mounts &
 * Vehicles slots rather than the gear table; `vehicles` is each slot's name.
 */
function equipmentTables(
  state: CharacterState,
  library: ElementLibrary,
  inventory: ReturnType<typeof buildInventoryDto>,
): {
  gear: EquipmentRow[];
  magic: EquipmentRow[];
  valuables: EquipmentRow[];
  cargo: EquipmentRow[][];
  vehicles: string[];
  overflow: InventoryColumnEntry[];
} {
  const gear: EquipmentRow[] = [];
  const magic: EquipmentRow[] = [];
  const valuables: EquipmentRow[] = [];
  const mounts: Array<{ record: CharacterState["items"][number]; row: EquipmentRow }> = [];
  inventory.items.forEach((item, index) => {
    if (isHiddenInventoryItem(state.items[index], library)) return;
    const record = state.items[index]!;
    // A stowed item prints with its container's cargo below (its rows, or the
    // notes column for a container without rows), not in these tables too.
    if ((record.storage ?? "") !== "") return;
    const displayName = itemDisplayName(record, library);
    const pounds = stackPounds(library, [record]);
    const row: EquipmentRow = {
      name: item.isEquipped ? `[${displayName}]` : displayName,
      count: item.amount,
      weight: stackWeightCell(pounds),
      pounds,
    };
    if (isMountOrVehicle(record, library)) mounts.push({ record, row: { ...row, name: displayName } });
    else if (isMagicItem(record, library)) magic.push(row);
    else if (itemCategory(record, library) === "Treasure") valuables.push(row);
    else gear.push(row);
  });
  const overflow: InventoryColumnEntry[] = [];
  const gearPast = gear.splice(GEAR_ROWS);
  if (gearPast.length > 0) overflow.push(overflowEntry("Adventuring gear (continued)", gearPast));
  const spill = (label: string, title: string, rows: EquipmentRow[]): void => {
    if (rows.length === 0) return;
    const room = GEAR_ROWS - gear.length - 1;
    if (room > 0) {
      gear.push({ name: label, count: "", weight: "" }, ...rows.slice(0, room));
    }
    const past = rows.slice(Math.max(room, 0));
    if (past.length > 0) overflow.push(overflowEntry(title, past));
  };
  spill("MAGIC ITEMS — CONTINUED", "Magic items (continued)", magic.splice(MAGIC_ROWS));
  spill("VALUABLES — CONTINUED", "Valuables (continued)", valuables.splice(VALUABLE_ROWS));
  // Cargo: the items stowed in a container (those whose storage is its name).
  // Only the first two containers have rows; any container's items beyond its
  // rows, and every item stowed in a container the sheet has no rows for, are
  // listed in the notes column under the container's name.
  const stowed = new Map<string, EquipmentRow[]>();
  for (const record of state.items) {
    const container = record.storage ?? "";
    if (container === "" || isHiddenInventoryItem(record, library)) continue;
    const rows = stowed.get(container) ?? [];
    const pounds = stackPounds(library, [record]);
    rows.push({
      name: itemDisplayName(record, library),
      count: record.amount,
      weight: stackWeightCell(pounds),
      pounds,
    });
    stowed.set(container, rows);
  }
  const cargo: EquipmentRow[][] = [];
  const named = new Set<string>();
  state.storages.slice(0, CARGO_CONTAINERS).forEach((container, index) => {
    // An unnamed container can't own stowed items.
    const rows = container === "" ? [] : (stowed.get(container) ?? []);
    if (container !== "") named.add(container);
    cargo[index] = rows.slice(0, CARGO_ROWS);
    if (rows.length > CARGO_ROWS) overflow.push(overflowEntry(`${container}, stowed (continued)`, rows.slice(CARGO_ROWS)));
  });
  const vehicles = mountSlots(state, library, mounts, stowed);
  if (vehicles.past.length > 0) overflow.push(overflowEntry("Mounts & vehicles (continued)", vehicles.past));
  // The other containers in the character's order, then any container an
  // item names that the character no longer lists, one entry each. An empty
  // container is listed too, as empty; a container with no name is not.
  const unnamed = [...new Set([...state.storages, ...stowed.keys()])].filter((container) => !named.has(container));
  for (const container of unnamed) {
    const rows = stowed.get(container);
    if (rows !== undefined) overflow.push(overflowEntry(`${container}, stowed`, rows));
    else if (container !== "") overflow.push(emptyContainerEntry(container));
  }
  return { gear, magic, valuables, cargo, vehicles: vehicles.names, overflow };
}

/**
 * Whether a record is a mount or vehicle the character owns: the content's
 * Mounts & Vehicles category with type Mount or Vehicle. The rest of the
 * category (feed, tack, saddles, barding, stabling) is gear like any other.
 */
function isMountOrVehicle(record: CharacterState["items"][number], library: ElementLibrary): boolean {
  if (record.adorners.length > 0) return false;
  const element = library.byId.get(record.itemId);
  if (element === undefined || element.identity.type !== "Item") return false;
  if (normalizeItemCategory(itemCategory(record, library)).toLocaleLowerCase() !== MOUNTS_AND_VEHICLES) return false;
  const type = element.setters.find((setter) => setter.name === "type")?.value.trim().toLocaleLowerCase() ?? "";
  return type === "mount" || type === "vehicle";
}

/** A container name the character has not given: the new-character placeholders ("#1"), or none. */
function isPlaceholderContainer(name: string): boolean {
  return name.trim() === "" || /^#\d+$/.test(name.trim());
}

/**
 * The names of the equipment page's two Mounts & Vehicles slots, and the
 * mounts and vehicles they had no room for.
 *
 * A slot is the character's container of that position, as it always was. A
 * mount or vehicle whose name is a slot's container name is that container
 * (a "Riding Horse" container holding its saddlebags' cargo), so the slot
 * keeps its name and cargo. Each other one takes, in inventory order, a slot
 * the character has not named (the placeholder or no name) and that holds
 * no cargo, so a named container or stowed items are never displaced. The
 * rest continue in the notes column.
 */
function mountSlots(
  state: CharacterState,
  library: ElementLibrary,
  mounts: ReadonlyArray<{ record: CharacterState["items"][number]; row: EquipmentRow }>,
  stowed: ReadonlyMap<string, readonly EquipmentRow[]>,
): { names: string[]; past: EquipmentRow[] } {
  const names = Array.from({ length: CARGO_CONTAINERS }, (_, index) => state.storages[index] ?? "");
  const key = (name: string): string => name.trim().toLocaleLowerCase();
  const matched = new Set<number>();
  const unplaced = mounts.filter(({ record, row }) => {
    const candidates = new Set([key(row.name), key(library.byId.get(record.itemId)?.identity.name ?? "")]);
    const slot = names.findIndex((name, index) => !matched.has(index) && !isPlaceholderContainer(name) && candidates.has(key(name)));
    if (slot < 0) return true;
    matched.add(slot);
    return false;
  });
  const past: EquipmentRow[] = [];
  for (const { row } of unplaced) {
    const slot = names.findIndex((name, index) =>
      !matched.has(index) && isPlaceholderContainer(name) && (name === "" || (stowed.get(name)?.length ?? 0) === 0));
    if (slot < 0) {
      past.push(row);
      continue;
    }
    matched.add(slot);
    names[slot] = row.count !== 1 && row.count !== "" ? `${row.name} (×${row.count})` : row.name;
  }
  // A slot still on its placeholder with nothing stowed in it is an unused
  // slot: it prints blank rather than the "#2" the character never chose.
  // A placeholder that holds cargo keeps its name, which is how the cargo
  // rows under it are found.
  names.forEach((name, index) => {
    if (!matched.has(index) && isPlaceholderContainer(name) && (stowed.get(name)?.length ?? 0) === 0) names[index] = "";
  });
  return { names, past };
}

/**
 * What the equipment page's notes column describes, shared by the positioned
 * column and the `equipment_page_magic_items` field.
 *
 * Attuned items describe themselves automatically and the authored `sidebar`
 * flag forces any other item in; those entries print in inventory order
 * exactly as they always have, whatever `notes` says. With `notes` on, the
 * column then adds every other magic item in full, then tools and useful gear
 * as a short summary, each group in inventory order. Added entries skip
 * an item already described (a second copy of the same ring), and trivial
 * items never print.
 */
export function inventoryColumnEntries(
  state: CharacterState,
  library: ElementLibrary,
  options: { notes: boolean },
): InventoryColumnEntry[] {
  const entries: InventoryColumnEntry[] = [];
  const described = new Set<string>();
  const full = (item: CharacterState["items"][number]): InventoryColumnEntry | null => {
    const element = effectiveItemElement(item, library);
    const text = stripXml(element?.descriptionXml ?? "");
    if (element === undefined || text === "") return null;
    return { title: itemDisplayName(item, library), html: element.descriptionXml ?? "", text };
  };
  const visible = state.items.filter((item) => !isHiddenInventoryItem(item, library));
  for (const item of visible) {
    if (!item.sidebar && !item.attuned) continue;
    const entry = full(item);
    if (entry === null) continue;
    entries.push(entry);
    described.add(effectiveItemElement(item, library)!.identity.id);
  }
  if (!options.notes) return entries;
  const addOnce = (item: CharacterState["items"][number], entry: InventoryColumnEntry | null): void => {
    const elementId = effectiveItemElement(item, library)?.identity.id;
    if (entry === null || elementId === undefined || described.has(elementId)) return;
    described.add(elementId);
    entries.push(entry);
  };
  const significance = new Map(visible.map((item) => [item, inventoryItemSignificance(library, item)]));
  const isMagicNote = (item: CharacterState["items"][number]): boolean =>
    isMagicItem(item, library) || significance.get(item) === "magic";
  for (const item of visible) {
    if (isMagicNote(item)) addOnce(item, full(item));
  }
  for (const item of visible) {
    if (isMagicNote(item)) continue;
    const kind = significance.get(item);
    if (kind !== "tool" && kind !== "useful-gear") continue;
    const element = effectiveItemElement(item, library);
    const note = itemNote(element?.descriptionXml);
    addOnce(item, note === null ? null : { title: itemDisplayName(item, library), ...note });
  }
  return entries;
}

/** A magic item (adorned or magic-type base) renders in the sheet's MAGIC
 * ITEMS table; its display name joins the adorner and the base. */
function isMagicItem(item: { itemId: string; adorners: string[] }, library: ElementLibrary): boolean {
  if (item.adorners.length > 0) return true;
  const element = library.byId.get(item.itemId);
  if (element === undefined) return false;
  return element.identity.type === "Magic Item";
}

/**
 * Whether an inventory record is a control item rather than gear, and so has
 * no place on any of the sheet's item surfaces.
 *
 * The corpus uses `type="Item"` elements as on/off switches — the Tasha's
 * optional class features, the `Additional …` grant proxies, Supernatural
 * Gifts — and marks them `inventory-hidden`; the optional class features say
 * so in their own description ("It remains hidden from the inventory on your
 * character sheet"). `isPhysicalEquipment` is the engine's standing test for
 * that distinction and is what the client's equipment tab filters on.
 *
 * An item whose element does not resolve stays visible: an uninstalled content
 * pack must not silently erase the gear a character is carrying. The engine's
 * own synthesized proxies classify as non-physical, but they are matched by id
 * as well so an unresolvable one cannot leak either.
 */
function isHiddenInventoryItem(
  item: CharacterState["items"][number] | undefined,
  library: ElementLibrary,
): boolean {
  if (item === undefined) return false;
  if (item.itemId.includes("INTERNAL_ITEM")) return true;
  const element = library.byId.get(item.itemId);
  return element !== undefined && !isPhysicalEquipment(element);
}

/** The item's authored category setter ("Treasure", "Adventuring Gear", …). */
function itemCategory(item: { itemId: string }, library: ElementLibrary): string {
  const element = library.byId.get(item.itemId);
  return element?.setters.find((setter) => setter.name === "category")?.value ?? "";
}

function effectiveItemElement(
  item: CharacterState["items"][number],
  library: ElementLibrary,
): ParsedElement | undefined {
  if (item.adorners.length > 0) {
    const adorner = library.byId.get(item.adorners[0]!);
    if (adorner !== undefined) return adorner;
  }
  return library.byId.get(item.itemId);
}

function itemDisplayName(item: CharacterState["items"][number], library: ElementLibrary): string {
  return recordDisplayName(library, item);
}

function itemRow(
  { item, records }: { item: InventoryItemDto; records: ReadonlyArray<CharacterState["items"][number]> },
  library: ElementLibrary,
): SheetRow {
  const stateItem = records[0];
  const name = stateItem === undefined ? item.name : recordDisplayName(library, stateItem);
  const nameTokens = name.split(/\s+/).filter((token) => token !== "");
  // Equipped items bracket the first word of the name ("[Chain Mail]").
  const tokens = item.isEquipped || item.isAttuned
    ? nameTokens.length === 1
      ? [`[${nameTokens[0]}]`]
      : [`[${nameTokens[0]}`, ...nameTokens.slice(1, -1), `${nameTokens[nameTokens.length - 1]}]`]
    : nameTokens;
  // The weight column is the drawn table's lb cell, from the same helper.
  return {
    kind: "tokens",
    tokens: [...tokens, `${item.amount}`, stackWeightCell(stackPounds(library, records))].filter((token) => token !== ""),
  };
}

function weightToken(weight: number): string {
  return `${weight}`.replace(/^0(?=\.)/, "");
}

function weightNumber(weight: string | null): number {
  if (weight === null || weight.trim() === "" || weight.trim() === "—") return 0;
  const match = /^([\d½¼¾]+(?:\s*\/\s*[\d½¼¾]+)?)/.exec(weight.trim());
  if (match === null) return 0;
  const text = match[1]!;
  const FRACTIONS: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75 };
  if (FRACTIONS[text] !== undefined) return FRACTIONS[text]!;
  const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (fraction !== null) {
    const denominator = Number(fraction[2]);
    return denominator > 0 ? Number(fraction[1]) / denominator : 0;
  }
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function weightDisplay(weight: string): string {
  const match = /^([\d½¼¾]+(?:\s*\/\s*[\d½¼¾]+)?)/.exec(weight.trim());
  return match === null ? `${weightNumber(weight)}` : match[1]!.replace(/\s+/g, "");
}

// ---------------------------------------------------------------------------
// Spellcasting pages
// ---------------------------------------------------------------------------

// The writer draws a spell page top-down: a caster header band, then whole
// level sections (a 24pt band, 12pt rows, a 12pt closing strip). The model
// budgets in those same rows and reads the geometry from the template
// contract the writer draws against, so the two cannot drift apart; the page
// leaves a 12pt bottom margin.
const SPELL_ROW_HEIGHT = SHEET_TEMPLATE_CONTRACT.spellList.rowHeight;
const SPELL_HEADER_ROWS = (10 + SHEET_TEMPLATE_CONTRACT.spellHeader.height + 10) / SPELL_ROW_HEIGHT;
const SPELL_SECTION_BAND_ROWS =
  (SHEET_TEMPLATE_CONTRACT.spellList.topHeight + SHEET_TEMPLATE_CONTRACT.spellList.endHeight) / SPELL_ROW_HEIGHT;
const SPELL_PAGE_TOP_ROWS = (SHEET_TEMPLATE_CONTRACT.pageHeight - 12) / SPELL_ROW_HEIGHT;

/** The writer's own formula: two spells sit in the level band, three per row after. */
function spellRowCount(spells: number): number {
  return Math.max(0, Math.ceil((spells - 2) / 3));
}

/** The rows a drawn section consumes; the writer skips a block with no spells. */
function spellSectionRows(spells: number): number {
  return spells === 0 ? 0 : SPELL_SECTION_BAND_ROWS + spellRowCount(spells);
}

/** The archetype element name per class (for "Druid, Circle of the Stars"). */
/** Registered archetype id -> display name. */
function archetypeNames(state: CharacterState, library: ElementLibrary): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (nodes: readonly TreeElement[]): void => {
    for (const node of nodes) {
      if (node.type === "Archetype" && node.registered !== undefined && node.registered !== "") {
        const element = library.byId.get(node.registered);
        map.set(node.registered, element?.identity.name ?? node.name);
      }
      walk(node.children);
    }
  };
  walk(state.elements);
  return map;
}

/** Caster name -> its registered archetype id, via the tree ancestry. */
function classArchetypes(state: CharacterState): Map<string, string> {
  const map = new Map<string, string>();
  const walk = (nodes: readonly TreeElement[], classId: string | null): void => {
    for (const node of nodes) {
      const nextClass = node.type === "Class" && node.registered !== undefined && node.registered !== ""
        ? node.registered
        : node.type === "Multiclass" && node.registered !== undefined && node.registered !== ""
          ? node.registered
          : classId;
      if (node.type === "Archetype" && node.registered !== undefined && node.registered !== "" && nextClass !== null) {
        map.set(nextClass, node.registered);
      }
      walk(node.children, nextClass);
    }
  };
  walk(state.elements, null);
  return map;
}

function casterDisplayName(state: CharacterState, library: ElementLibrary, caster: SpellcasterDto): string {
  // A feature caster is already named for its feature ("Magic Initiate
  // (Cleric)"); the single-archetype fallback below would append the
  // character's subclass to it.
  if (caster.kind === "feature") return caster.name;
  const classMap = classArchetypes(state);
  const byClass = new Map<string, string>();
  for (const [classId, archetypeId] of classMap) {
    const classElement = library.byId.get(classId);
    if (classElement !== undefined) byClass.set(classElement.identity.name, archetypeId);
  }
  const archetypes = archetypeNames(state, library);
  const archetypeId = byClass.get(caster.name);
  if (archetypeId !== undefined) {
    const name = archetypes.get(archetypeId);
    if (name !== undefined) return `${caster.name}, ${name}`;
  }
  if (archetypes.size === 1 && state.archetype !== "") {
    return `${caster.name}, ${state.archetype}`;
  }
  return caster.name;
}

const MULTICLASS_SLOTS: readonly (readonly number[])[] = [
  [],
  [2],
  [3],
  [4, 2],
  [4, 3],
  [4, 3, 2],
  [4, 3, 3],
  [4, 3, 3, 1],
  [4, 3, 3, 2],
  [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

/**
 * The slot circles each printed caster carries. A feature caster has no slots
 * of its own. A combined multiclass character has one shared pool, so it
 * prints once, on the class caster whose own spells reach highest (the first
 * such in order on a tie); the other combined class casters print their bands
 * without circles, pointing to that class. Pact Magic keeps its own table.
 */
function sheetSlots(
  state: CharacterState,
  casters: readonly SpellcasterDto[],
): { slots: Map<SpellcasterDto, readonly number[]>; sharedWith: Map<SpellcasterDto, string> } {
  const slots = new Map<SpellcasterDto, readonly number[]>();
  const sharedWith = new Map<SpellcasterDto, string>();
  const isPact = (caster: SpellcasterDto): boolean =>
    state.magic?.casters.find((entry) => entry.name === caster.name)?.source.includes("PACT_MAGIC") === true;
  const combined = state.magic?.multiclass === true
    ? casters.filter((caster) => caster.kind === "class" && caster.resource.mode === "slots" && !isPact(caster))
    : [];
  const holder = combined.reduce<SpellcasterDto | undefined>(
    (best, caster) => (best === undefined || caster.maxSpellLevel > best.maxSpellLevel ? caster : best), undefined);
  const level = Number.parseInt(state.magic?.level ?? "0", 10);
  for (const caster of casters) {
    if (caster.kind === "feature") slots.set(caster, []);
    else if (caster === holder) slots.set(caster, MULTICLASS_SLOTS[Math.min(Math.max(level, 0), 20)] ?? []);
    else if (combined.includes(caster)) {
      slots.set(caster, []);
      sharedWith.set(caster, holder!.name);
    } else slots.set(caster, caster.slotsPerLevel);
  }
  return { slots, sharedWith };
}

interface SpellGridGeometry {
  bottom: number;
  previousHeight: number;
}

const SPELL_GRID_LABELS: ReadonlyArray<readonly [number, number, number, number]> = [
  [280, 555, 480, 496],
  [280, 555, 712, 728],
  [35, 90, 645, 660],
  [35, 115, 596, 612],
  [35, 115, 380, 396],
  [35, 115, 128, 144],
];

function spellGridCell(index: number, sectionTop: number): { x: number; y: number } {
  if (index < 2) return { x: index === 0 ? 235 : 424, y: sectionTop - 23 };
  const gridIndex = index - 2;
  return {
    x: [46, 235, 424][gridIndex % 3]!,
    y: sectionTop - 35 - Math.floor(gridIndex / 3) * 12,
  };
}

function gridCellIsCanonicalLabel(index: number, sectionTop: number): boolean {
  const cell = spellGridCell(index, sectionTop);
  return SPELL_GRID_LABELS.some(([x0, x1, y0, y1]) =>
    x0 <= cell.x && cell.x < x1 && y0 <= cell.y && cell.y < y1,
  );
}

function advanceSpellGrid(geometry: SpellGridGeometry, spellCount: number): { sectionTop: number; next: SpellGridGeometry } {
  const sectionTop = geometry.bottom - (geometry.previousHeight === 100 ? 10 : 0);
  const middleRows = spellCount > 5 ? Math.ceil((spellCount - 5) / 3) : 0;
  return {
    sectionTop,
    next: { bottom: sectionTop - 48 - middleRows * 12, previousHeight: 24 },
  };
}

function buildSpellListPages(state: CharacterState, library: ElementLibrary, casters: readonly SpellcasterDto[]): SheetPage[] {
  const pages: SheetPage[] = [];
  interface MutableSection {
    title: string;
    rows: SheetRow[];
  }
  let pageSections: MutableSection[] = [];
  let pageSpellcasting: SheetSpellcasterLayout[] = [];
  let row = 0;
  let gridGeometry: SpellGridGeometry = { bottom: 682, previousHeight: 100 };
  const flush = (): void => {
    if (pageSections.length > 0) {
      pages.push({
        page: pages.length + 1,
        templateKind: "spell-list",
        sections: pageSections,
        spellcasting: pageSpellcasting,
      });
      pageSections = [];
      pageSpellcasting = [];
      gridGeometry = { bottom: 682, previousHeight: 100 };
    }
  };
  /** Merged per-page section: caster blocks sharing a page append rows to the
   * same section (canonicalization is per page, not per caster). */
  const section = (title: string): MutableSection => {
    let existing = pageSections.find((s) => s.title === title);
    if (existing === undefined) {
      existing = { title, rows: [] };
      const rank = title === "caster-summary" ? 0
        : title === "caster-name" ? 1
          : title === "cantrips" ? 2
            : title === "spells" ? 3
              : title.startsWith("spells-") ? 3 + Number.parseInt(title.slice(7), 10)
                : Number.POSITIVE_INFINITY;
      const index = pageSections.findIndex((candidate) => {
        const candidateRank = candidate.title === "caster-summary" ? 0
          : candidate.title === "caster-name" ? 1
            : candidate.title === "cantrips" ? 2
              : candidate.title === "spells" ? 3
                : candidate.title.startsWith("spells-") ? 3 + Number.parseInt(candidate.title.slice(7), 10)
                  : Number.POSITIVE_INFINITY;
        return candidateRank > rank;
      });
      if (index === -1) pageSections.push(existing);
      else pageSections.splice(index, 0, existing);
    }
    return existing;
  };
  const levelTokens = (level: {
    prepared: KnownSpellDto[];
    full: KnownSpellDto[];
  }, sectionTop: number): string[] => {
    const prepared = [...level.prepared].sort((a, b) => a.name.localeCompare(b.name));
    const spells = [...prepared, ...level.full];
    const tokens: string[] = [];
    for (let index = 0; index < spells.length; index++) {
      // Fixed template labels remove overlapping PDF cells from the canonical
      // stream; the underlying spell registration is intentionally untouched.
      if (gridCellIsCanonicalLabel(index, sectionTop)) continue;
      const spell = spells[index]!;
      if (index < prepared.length) tokens.push(PREPARED_MARK);
      tokens.push(...spellShortName(spell.name, spell.alias).split(/\s+/));
      if (index < prepared.length && spell.isAlwaysPrepared) tokens.push("(Always", "Prepared)");
      // A spell with a free cast also carries its allowance ("(1/Long Rest)").
      if (spell.usage !== undefined && spell.usage !== null && spell.usage !== "") {
        tokens.push(...`(${spell.usage})`.split(/\s+/));
      }
    }
    return tokens;
  };
  const slotPlan = sheetSlots(state, casters);
  for (const caster of casters) {
    const name = casterDisplayName(state, library, caster);
    const spells = uniqueSpellNames(caster.knownSpells);
    const slotsPerLevel = slotPlan.slots.get(caster) ?? [];
    const sharedWith = slotPlan.sharedWith.get(caster);
    let sharedNoted = false;
    const cantrips = spells.filter((spell) => spell.level === 0);
    const levels: Array<{
      level: number;
      slots: number;
      prepared: KnownSpellDto[];
      full: KnownSpellDto[];
    }> = [];
    for (let level = 1; level <= 9; level++) {
      const slots = slotsPerLevel[level - 1] ?? 0;
      const knownAtLevel = spells.filter((spell) => spell.level === level);
      // A feature caster has no slots of its own (its level-1 spell is cast
      // free once per long rest, or from another caster's slots), so its
      // levels are admitted on known spells alone. A class caster's level
      // without circles of its own (Pact Magic's lower levels, a multiclass
      // caster whose shared slots print on another class) still prints the
      // spells it knows up to its own highest spell level.
      const slotless = caster.resource.mode === "spellPoints" || caster.kind === "feature";
      const castable = slotless || level <= caster.maxSpellLevel;
      if (slots <= 0 && !(castable && knownAtLevel.length > 0)) continue;
      const prepared = spells.filter(
        (spell) => spell.level === level && (spell.isPrepared || spell.isAlwaysPrepared),
      );
      const full = spells.filter(
        (spell) => spell.level === level && !spell.isPrepared && !spell.isAlwaysPrepared,
      );
      levels.push({ level, slots, prepared, full });
    }
    // A caster without cantrips absorbs its first spell level into the
    // cantrips section (observed: the Paladin's 1st-level spells
    // render under CANTRIPS).
    const absorbFirstLevel = cantrips.length === 0 && levels.length > 0;
    // A slot level with no spells chosen still prints its band and slot
    // circles, which the writer draws at a one-spell block's height.
    const drawnSpellCount = (level: { slots: number; prepared: KnownSpellDto[]; full: KnownSpellDto[] }): number => {
      const count = level.prepared.length + level.full.length;
      return count === 0 && level.slots > 0 && caster.resource.mode === "slots" ? 1 : count;
    };
    const cantripSpellCount = absorbFirstLevel ? drawnSpellCount(levels[0]!) : cantrips.length;
    const cantripSectionRows = spellSectionRows(cantripSpellCount);
    // The spell point reference block (title, level/cost table, footnote)
    // consumes 38pt between the header and the first section.
    const spellPointRows = caster.resource.mode === "spellPoints" ? 38 / SPELL_ROW_HEIGHT : 0;
    const casterHeaderRows = SPELL_HEADER_ROWS + spellPointRows + cantripSectionRows;
    if (row + casterHeaderRows > SPELL_PAGE_TOP_ROWS + 0.001 && pageSections.length > 0) {
      flush();
      row = 0;
    }
    if (pageSections.length > 0) {
      gridGeometry = { bottom: gridGeometry.bottom - 130, previousHeight: 100 };
    }
    const prepareCount = caster.requiresPreparation ? `${caster.prepareCount}` : "N/A";
    // The layout carries only sections actually placed on its page, so the PDF
    // writer never draws a level block the page metrics rejected.
    const emitCasterHeader = (): SheetSpellListSection[] => {
      const sections: SheetSpellListSection[] = [];
      pageSpellcasting.push({
        name,
        ability: caster.ability,
        attackBonus: signed(caster.attackModifier),
        saveDc: `${caster.saveDc}`,
        prepareCount,
        resource: caster.resource,
        sections,
      });
      section("caster-summary").rows.push({
        kind: "tokens",
        tokens: [
          caster.ability,
          `${signed(caster.attackModifier)}`,
          `${caster.saveDc}`,
          prepareCount,
          ...(caster.resource.mode === "spellPoints"
            ? [`${caster.resource.currentPoints}`, "SPELL", "POINTS"]
            : []),
        ],
      });
      section("caster-name").rows.push({ kind: "tokens", tokens: name.split(/\s+/) });
      row += SPELL_HEADER_ROWS + spellPointRows;
      return sections;
    };
    const levelSection = (level: {
      level: number;
      slots: number;
      prepared: KnownSpellDto[];
      full: KnownSpellDto[];
    }): SheetSpellListSection => {
      const noteShared = sharedWith !== undefined && !sharedNoted;
      if (noteShared) sharedNoted = true;
      return {
        level: level.level,
        slots: level.slots,
        ...(noteShared ? { sharedSlotsWith: sharedWith } : {}),
        spells: [...level.prepared, ...level.full].map((spell) => layoutSpell(spell, caster.requiresPreparation)),
      };
    };
    let layoutSections = emitCasterHeader();
    layoutSections.push({
      level: 0,
      slots: 0,
      spells: cantrips.map((spell) => layoutSpell(spell, caster.requiresPreparation)),
    });
    if (absorbFirstLevel) {
      const first = levels.shift()!;
      const grid = advanceSpellGrid(gridGeometry, drawnSpellCount(first));
      gridGeometry = grid.next;
      section("cantrips").rows.push({ kind: "tokens", tokens: levelTokens(first, grid.sectionTop) });
      layoutSections.push(levelSection(first));
    } else {
      if (cantrips.length > 0) gridGeometry = advanceSpellGrid(gridGeometry, cantrips.length).next;
      section("cantrips").rows.push({
        kind: "tokens",
        tokens: cantrips.flatMap((spell) => spellShortName(spell.name, spell.alias).split(/\s+/)),
      });
    }
    row += cantripSectionRows;
    for (const level of levels) {
      const sectionRows = spellSectionRows(drawnSpellCount(level));
      if (row + sectionRows > SPELL_PAGE_TOP_ROWS + 0.001 && pageSections.length > 0) {
        // The level block moves whole to a continuation page (it is never
        // split and never dropped); the caster header is stamped again there.
        flush();
        row = 0;
        layoutSections = emitCasterHeader();
      }
      const grid = advanceSpellGrid(gridGeometry, drawnSpellCount(level));
      gridGeometry = grid.next;
      section(`spells-${level.level}`).rows.push({
        kind: "tokens",
        tokens: levelTokens(level, grid.sectionTop),
      });
      layoutSections.push(levelSection(level));
      row += sectionRows;
    }
  }
  flush();
  return pages;
}

/** The spells that get a description card, in card order. */
function spellCardEntries(
  state: CharacterState,
  library: ElementLibrary,
  casters: readonly SpellcasterDto[],
): SpellDescriptionEntry[] {
  // Description cards are a projection of active spell identities, not the
  // complete DTO class lists. Cantrips are active by registration; prepared
  // (or always-prepared) non-cantrips are active for prepared casters, while
  // pact/known casters expose their complete known spell entries.
  const union = new Map<string, SpellDescriptionEntry>();
  const casterByName = new Map(casters.map((caster) => [caster.name, caster]));
  const add = (listed: KnownSpellDto, caster: SpellcasterDto | null, additionalSource?: string): void => {
    // A spell read straight from the library (a grant outside any caster) has no
    // alias yet; the character's own name for it comes from the state.
    const alias = state.spellAliases?.[listed.id];
    const spell = listed.alias === undefined && alias !== undefined ? { ...listed, alias } : listed;
    const existing = union.get(spell.id);
    if (
      existing === undefined ||
      (existing.caster?.requiresPreparation === true && caster?.requiresPreparation === false) ||
      (existing.caster?.requiresPreparation === caster?.requiresPreparation && spell.isPrepared)
    ) {
      union.set(spell.id, { spell, caster, additionalSource });
    }
  };
  const dtoFor = (caster: SpellcasterDto, id: string): KnownSpellDto | undefined =>
    caster.knownSpells.find((spell) => spell.id === id);
  for (const block of state.magic?.casters ?? []) {
    const caster = casterByName.get(block.name) ?? null;
    if (caster === null) continue;
    for (const raw of block.cantrips) {
      const spell = dtoFor(caster, raw.id) ?? knownSpellFromLibrary(library, raw.id);
      if (spell !== undefined && spell.level === 0) add(spell, caster);
    }
    for (const raw of block.spells) {
      const spell = dtoFor(caster, raw.id) ?? knownSpellFromLibrary(library, raw.id);
      if (spell === undefined) continue;
      if (!caster.requiresPreparation || raw.prepared || raw.alwaysPrepared || spell.isPrepared || spell.isAlwaysPrepared) {
        add(spell, caster);
      }
    }
  }
  // Registered spell identities include always-prepared grants that may not
  // carry a prepared flag in the persisted magic block, and every feature
  // caster's spells — a character can have those with no magic region at all.
  for (const registered of state.sum.elements) {
    if (registered.type !== "Spell") continue;
    for (const caster of casters) {
      const spell = dtoFor(caster, registered.id);
      if (spell !== undefined) {
        add(spell, caster);
        break;
      }
    }
  }
  for (const extra of state.magic?.additional ?? []) {
    const spell = knownSpellFromLibrary(library, extra.id, decodeEntities(extra.name), extra.level);
    if (spell !== undefined) add(spell, null, decodeEntities(extra.source));
  }
  return [...union.values()].sort(
    (left, right) =>
      left.spell.level - right.spell.level ||
      left.spell.name.localeCompare(right.spell.name) ||
      left.spell.source.localeCompare(right.spell.source),
  );
}

function buildSpellDescriptionPages(
  state: CharacterState,
  library: ElementLibrary,
  entries: readonly SpellDescriptionEntry[],
  canonical: boolean,
  bodyFace?: string,
): SheetPage[] {
  if (entries.length === 0) return [];
  // One card page for every spell: the slots run on across PDF pages, so a
  // long card's continuation pushes the next card along instead of leaving a
  // part-filled page before the next group of nine.
  const cards = entries.map((entry) => spellDescriptionCard(state, library, entry));
  const positioned = descriptionCardRuns(cards, { face: bodyFace });
  // The canonical projection keeps its nine-card pages.
  const canonicalPositioned = canonical
    ? entries.map((_, index) => index).filter((index) => index % 9 === 0)
      .flatMap((start) => descriptionCardRuns(cards.slice(start, start + 9), { richText: false })
        .map((run) => ({ ...run, card: (run.card ?? 0) + start })))
    : undefined;
  const pages: SheetPage[] = [{
    page: 1,
    templateKind: "spell-cards",
    sections: entries.map((entry, card) => {
      const element = library.byId.get(entry.spell.id);
      const origin = spellOriginLabel(state, entry);
      return {
        title: "spell-description",
        rows: descriptionPageRows(entry.spell, element, origin),
        positionedRuns: positioned.filter((run) => run.cardIndex === card),
        ...(canonicalPositioned === undefined
          ? {}
          : { canonicalRuns: canonicalPositioned.filter((run) => run.card === card) }),
      };
    }),
  }];
  return pages;
}

interface SpellDescriptionEntry {
  spell: KnownSpellDto;
  caster: SpellcasterDto | null;
  additionalSource?: string;
}

function knownSpellFromLibrary(
  library: ElementLibrary,
  id: string,
  name?: string,
  level?: string,
): KnownSpellDto | undefined {
  const info = spellInfo(library, id);
  if (info === null) return undefined;
  return {
    id: info.id,
    name: name ?? info.name,
    source: info.source,
    isPrepared: false,
    isChosen: true,
    level: level === undefined ? info.level : Number.parseInt(level, 10) || info.level,
    school: info.school,
    isRitual: info.isRitual,
    isConcentration: info.isConcentration,
    isAlwaysPrepared: false,
    castingTime: info.castingTime,
    components: info.components,
    range: info.range,
    duration: info.duration,
    description: info.description,
  };
}

function spellOriginLabel(state: CharacterState, entry: SpellDescriptionEntry): string {
  if (entry.additionalSource !== undefined) return entry.additionalSource;
  if (entry.caster === null) return "Spellcasting";
  // A feature caster's card is filed under the feature that granted it.
  if (entry.caster.kind === "feature") return entry.caster.name;
  const caster = entry.caster.name;
  if (entry.spell.isAlwaysPrepared) {
    const archetype = state.archetype ?? "";
    return resolveSpellCardOrigin({
      caster,
      requiresPreparation: entry.caster.requiresPreparation,
      prepared: entry.spell.isPrepared,
      alwaysPrepared: true,
      alwaysPreparedLabel: archetype.startsWith("Oath") ? `Oath Spells (${caster})` : `Domain Spells (${caster})`,
    });
  }
  return resolveSpellCardOrigin({
    caster,
    requiresPreparation: entry.caster.requiresPreparation,
    prepared: entry.spell.isPrepared,
    alwaysPrepared: false,
    pactMagic: state.magic?.casters.find((block) => block.name === caster)?.source.includes("PACT_MAGIC") === true,
  });
}

function setterValue(element: ParsedElement | undefined, name: string): string {
  return element?.setters.find((setter) => setter.name === name)?.value ?? "";
}

/** The character's note on a spell, as the paragraph that closes its card. */
function aliasNoteHtml(alias: KnownSpellDto["alias"]): string {
  const note = alias?.note.trim() ?? "";
  if (note === "") return "";
  const escaped = note.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/\s*\n\s*/g, " ");
  return `<p>Note: ${escaped}</p>`;
}

function spellDescriptionCard(state: CharacterState, library: ElementLibrary, entry: SpellDescriptionEntry): DescriptionCard {
  const element = library.byId.get(entry.spell.id);
  const ordinal = ordinalLevel(entry.spell.level);
  const school = entry.spell.level === 0 ? entry.spell.school : entry.spell.school.toLowerCase();
  const ritual = entry.spell.isRitual ? " (ritual)" : "";
  const subtitle = entry.spell.level === 0 ? `${school} Cantrip${ritual}` : `${ordinal}-level ${school}${ritual}`;
  const info = spellInfo(library, entry.spell.id);
  const duration = setterValue(element, "duration");
  const concentration = setterValue(element, "isConcentration") === "true" && duration !== "" && !/^Concentration\b/.test(duration)
    ? `Concentration, up to ${duration}`
    : duration;
  return {
    kind: "spell",
    // A card has room for both names, and its note is the character's own gloss.
    title: spellDisplayName(entry.spell.name, entry.spell.alias),
    subtitle,
    metadata: [
      ["CASTING TIME", info?.castingTime ?? entry.spell.castingTime],
      ["RANGE", setterValue(element, "range")],
      ["DURATION", concentration],
      ["COMPONENTS", info?.components ?? ""],
    ],
    body: `${element?.descriptionXml ?? ""}${aliasNoteHtml(entry.spell.alias)}`,
    footer: spellOriginLabel(state, entry),
    footerRight: entry.spell.source,
  };
}

// ---------------------------------------------------------------------------
function descriptionPageRows(
  spell: KnownSpellDto,
  element: ParsedElement | undefined,
  origin: string,
): SheetRow[] {
  const rows: SheetRow[] = [{ kind: "tokens", tokens: spellDisplayName(spell.name, spell.alias).split(/\s+/) }];
  const ordinal = ordinalLevel(spell.level);
  const school = spell.level === 0 ? spell.school : spell.school.toLowerCase();
  const ritual = spell.isRitual ? " (ritual)" : "";
  const levelHeading = spell.level === 0 ? `${school} Cantrip${ritual}` : `${ordinal}-level ${school}${ritual}`;
  rows.push({ kind: "tokens", tokens: levelHeading.split(/\s+/) });
  if (element !== undefined) {
    const text = stripXml(element.descriptionXml ?? "");
    rows.push(...wrapDescriptionLines(text).map((line) => ({ kind: "tokens" as const, tokens: line.split(/\s+/) })));
  } else {
    rows.push({ kind: "tokens", tokens: [] });
  }
  rows.push({ kind: "tokens", tokens: [...origin.split(/\s+/), ...spell.source.split(/\s+/)] });
  return rows;
}

function stripXml(xml: string): string {
  return xml
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapDescriptionLines(text: string, width = 13): string[] {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += width) lines.push(words.slice(i, i + width).join(" "));
  return lines;
}

function ordinalLevel(level: number): string {
  const suffixes: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" };
  return `${level}${suffixes[level] ?? "th"}`;
}

// ---------------------------------------------------------------------------
// Item description page (full only)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------

function buildItemDescriptionPage(
  state: CharacterState,
  library: ElementLibrary,
  canonical: boolean,
  printedMounts: ReadonlySet<string>,
  bodyFace?: string,
): SheetPage | null {
  const items: Array<{ name: string; category: string; description: string; descriptionHtml: string; weight: string; source: string }> = [];
  for (const item of state.items) {
    if (!item.card || printedMounts.has(item.identifier)) continue;
    if (isHiddenInventoryItem(item, library)) continue;
    const base = library.byId.get(item.itemId);
    const element = effectiveItemElement(item, library);
    if (base === undefined || element === undefined) continue;
    const descriptionHtml = canonical ? element.descriptionXml ?? "" : expandDescriptionReferences(library, element.descriptionXml);
    const rawDescription = stripXml(descriptionHtml);
    const weightSetter = base.setters.find((s) => s.name === "weight")?.value;
    const categorySetter = base.setters.find((s) => s.name === "category")?.value;
    items.push({
      name: itemDisplayName(item, library),
      category: categorySetter ?? "",
      description: rawDescription,
      descriptionHtml,
      weight: weightSetter ?? "",
      source: element.identity.source,
    });
  }
  if (items.length === 0) return null;
  const cards: DescriptionCard[] = items.map((item) => ({
    kind: "generic",
    title: item.name,
    subtitle: item.category,
    metadata: [],
    body: item.descriptionHtml,
    footer: item.weight,
    footerRight: item.source,
  }));
  const positioned = descriptionCardRuns(cards, { face: bodyFace });
  const canonicalPositioned = canonical ? descriptionCardRuns(cards, { richText: false }) : undefined;
  const sections: SheetSection[] = items.map((item, card) => ({
    title: "item-description",
    positionedRuns: positioned.filter((run) => run.cardIndex === card),
    ...(canonicalPositioned === undefined
      ? {}
      : { canonicalRuns: canonicalPositioned.filter((run) => run.card === card) }),
    rows: [
      { kind: "tokens", tokens: item.name.split(/\s+/) },
      { kind: "tokens", tokens: item.category.split(/\s+/) },
      ...(item.description === "" ? [] : wrapDescriptionLines(item.description).map((line) => ({ kind: "tokens" as const, tokens: line.split(/\s+/) }))),
      {
        kind: "tokens",
        tokens: [
          ...(item.weight !== "" ? [weightDisplay(item.weight), "lb."] : []),
          ...item.source.split(/\s+/),
        ],
      },
    ],
  }));
  return { page: 1, templateKind: "item-cards", sections };
}
