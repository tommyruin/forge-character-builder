import { isContentAllowedForCharacter, isSourceRestricted } from "../content/access.js";
/**
 * Character lifecycle operations over an in-memory, multi-id character store.
 *
 * Every character keeps BOTH its mapped state and the parsed byte-faithful
 * document, so exporting an unmodified character returns the exact imported
 * bytes. Mutations replace text regions in the raw source (the document model
 * exposes node offsets for this) and re-map state from the fresh document,
 * keeping state and bytes consistent.
 */

import {
  ABILITIES,
  parseDnd5e,
  child,
  childElements,
  getAttr,
  type Dnd5eDocument,
  type Dnd5eNode,
} from "../dnd5e/document.js";
import { engineError } from "../errors.js";
import { elementById, rulesetOf, type ElementLibrary } from "../content/library.js";
import { pointBuyRemaining } from "./point-buy.js";
import {
  applyRawEdits,
  classElementForMulticlass,
  pendingSelectionRules,
  planSelectionEdits,
  selectionOptions,
  selectionRuleFor,
  selectionRuleForSlot,
  type RawEdit,
  type SelectionRule,
} from "../selection/selection.js";
import { extractLegacyDmGrants, type LegacyDmGrants } from "./legacy-grants.js";
import { reconcileRegistrationRules } from "../selection/reconcile-rules.js";
import { mapToState } from "./mapping.js";
import {
  emptyCharacterState,
  type AbilityScores,
  type CharacterState,
  type Coinage,
  type DelevelSnapshot,
  type LevelHistoryEntry,
  type RegisteredElement,
} from "./state.js";
import {
  MAX_LEVEL,
  planClassRndhpEdit,
  planDelevelEdits,
  planHealDegenerateRollsEdits,
  planLevelUpEdits,
  planLevelUpMulticlassEdits,
  planNewMulticlassEdits,
  planOptionEdits,
  reconstructLevelRegistrations,
  planSetHitPointRollEdits,
  planStartMulticlassEdits,
  planClassLevelEdits,
  planMoveClassEdits,
  secondClasses,
  strandedClass,
  type SecondClass,
  planUndoDelevelEdits,
  xpForLevel,
} from "../progression/leveling.js";
import {
  repickRules,
  resolveDelevelTarget,
  carrySelections,
  restoreSelections,
  wrapperSnapshots,
  type WrapperSnapshot,
} from "../progression/delevel-replay.js";
import { buildProgression, type Progression } from "../progression/progression.js";
import { buildCharacterDetail, type CharacterDetail } from "../selection/detail.js";
import {
  computeRulesetChange,
  rulesetAlternative,
  getCharacterAdjustments,
  getCharacterControls,
  getOptionalRules,
  getRulesetMode,
  hasOwnControlRegistration,
  planItemEdits,
  planRulesetModeEdits,
  planRulesetTagEdit,
  type CharacterAdjustmentDto,
  type CharacterControlDto,
  type OptionalRuleDto,
  type RulesetChangeResult,
  type RulesetModeDto,
} from "./options.js";
import {
  buildInventoryDto,
  itemBaseOptions,
  planAddItemEdits,
  planAttuneItemEdits,
  planEquipItemEdits,
  planExtractItemEdits,
  extractedArmorToWear,
  isEquipLocationFree,
  planRemoveItemEdits,
  planSetCoinsEdits,
  planSetItemAmountEdits,
  planSetItemCardsEdits,
  planSetItemPresentationEdits,
  planSetItemDetailsEdits,
  planItemNameSyncEdits,
  planSetItemStorageEdits,
  type AddItemOptions,
  type ExtractItemOptions,
  type InventoryDto,
  type ItemBaseOptionsDto,
  type ItemCardsPolicy,
  type ItemDetails,
  type ItemPresentation,
} from "../inventory/inventory.js";
import { planItemRegistrationSweep } from "../inventory/item-registration.js";
import {
  buildAttackOptionsDto,
  buildAttacksDto,
  buildAttackRolls,
  newCalculatedAttackRow,
  newManualAttackRow,
  newUnarmedAttackRow,
  newWeaponAttackRow,
  buildUnarmedPreview,
  hasUnarmedStrikeRow,
  newSpellAttackRow,
  weaponsWithoutRows,
  planAutoAttackInsertEdits,
  planAutoUnarmedInsertEdits,
  planInsertAttackEdits,
  planItemAttackRemovalEdits,
  planMoveAttackEdits,
  planRemoveAttackEdits,
  planRewriteAttackEdits,
  planRewriteAllAttackEdits,
  type AttackDto,
  type AttackOptionsDto,
} from "../attacks/attacks.js";
import { computeStatistics, initiativeAdvantageSources } from "../statistics/calculator.js";
import { randomUuid } from "../platform.js";
import {
  buildSpellcastingDto,
  buildSpellBrowseDto,
  GRANTED_CASTER_KEY,
  type SpellcasterDto,
  type SpellBrowseDto,
} from "../magic/dto.js";
import { additionalSpellPool, dmGrantSource, isGeneratedSpellProxyId } from "../magic/granted-spells.js";
import { spellInfo } from "../magic/spelllist.js";
import { missingGrantDiagnostics } from "../content/missing-grants.js";
import { contentOrigin } from "../custom/placement.js";
import type { ParsedElement } from "../content/parser.js";
import { MAX_ALIAS_NAME, MAX_ALIAS_NOTE, planSpellAliasEdits, readSpellAliasBlock } from "../magic/spell-aliases.js";
import {
  planSetPrepared,
  planAddAdditionalSpell,
  planRefreshSpellEntries,
  planRemoveAdditionalSpell,
  planSetCompanionName,
} from "../magic/planners.js";
import {
  buildCompanionDto,
  buildMagicAttackOptions,
  reconcileMagic,
  type CompanionDto,
  type MagicAttackSpellOptionDto,
} from "../magic/reconcile.js";
import { featureSpellCasters } from "../magic/feature-casters.js";
import {
  planGrantedElementEdits,
  planGrantedFeatEdits,
  planGrantedAbilityScoreEdits,
  buildDmGrantsDto,
  type DmGrantsDto,
} from "../extras/grants.js";
import { buildAppearanceSuggestions, type AppearanceSuggestionsDto } from "../extras/appearance.js";
import type {
  ChoiceIdentityReportDto,
  CustomContentDto,
  CustomDiagnosticDto,
  CustomDraftEntryDto,
  CustomItemPreviewDto,
  CustomSpellPreviewDto,
  MissingGrantDto,
  PromotedCustomElementDto,
  ResourcesDto,
  TrackerDef,
  ApplyPlayCostsRequest,
  ApplyPlayCostsResult,
  PlaySheetDto,
} from "@forge-cb/api";
import { CharacterCustomContent } from "../custom/character-content.js";
import { CharacterResources } from "../resources/character-resources.js";
import { compileCustomElement } from "../custom/compile.js";
import { isCustomItemDraft, isCustomSpellDraft } from "../custom/schema.js";
import { readCustomEntry } from "../custom/validate.js";

import { buildPlaySheet } from "../play/play-sheet.js";
export interface CharacterStore {
  get(id: string): CharacterState | undefined;
  set(state: CharacterState): void;
  delete(id: string): void;
}

export interface CharacterImportEvent {
  mode: "xml";
  id: string;
  state: CharacterState;
  parseMs: number;
  hydrationMs: number;
}

export interface CharacterServiceOptions {
  /** Random source for hit die rolls (inject a seeded RNG in tests). */
  rng?: () => number;
  /** Fired after an xml import installs (load-diagnostics wiring). */
  onImport?: (event: CharacterImportEvent) => void;
}

export interface DelevelOptions {
  mode: "last" | "class";
  classId?: string;
}

export interface DelevelResult {
  /** The character projected to the client-facing detail DTO. */
  character: CharacterDetail;
  progression: Progression;
  /** The removed level's history entry (with className), or null after an undo. */
  removedLevel: (Progression["levelHistory"][number] & { className: string }) | null;
  requiredRepicks: SelectionRule[];
  canUndo: boolean;
}

export interface SetHitPointRollOptions {
  classId: string;
  classLevel: number;
  value: number;
}

export interface SetCharacterOptionOptions {
  optionId: string;
  enabled: boolean;
}

export class InMemoryCharacterStore implements CharacterStore {
  private readonly states = new Map<string, CharacterState>();

  get(id: string): CharacterState | undefined {
    return this.states.get(id);
  }

  set(state: CharacterState): void {
    this.states.set(state.id, state);
  }

  delete(id: string): void {
    this.states.delete(id);
  }
}

export interface CharacterDetails {
  name?: string;
  playerName?: string;
  gender?: string;
  age?: string;
  height?: string;
  weight?: string;
  eyes?: string;
  skin?: string;
  hair?: string;
  experience?: number;
  backstory?: string;
  additionalFeatures?: string;
  allies?: string;
  organisationName?: string;
  notes1?: string;
  notes2?: string;
}

const escapeXml = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const toCdata = (value: string): string => `<![CDATA[${value.replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;

interface TextEdit {
  start: number;
  end: number;
  replacement: string;
}

/**
 * Replaces the text region of each target node with the new value, keeping the
 * node's original form (CDATA regions stay CDATA, plain text is XML-escaped).
 * Edits are applied from the end of the string backwards so the source offsets
 * stay valid, then the result is re-parsed for a fresh offset map.
 */
function withTextEdits(
  document: Dnd5eDocument,
  edits: Array<{ node: Dnd5eNode; value: string }>,
): Dnd5eDocument {
  if (edits.length === 0) return document;
  const replacements: TextEdit[] = edits.map(({ node, value }) => {
    const end = node.closeStart ?? node.openEnd;
    const region = node.raw.slice(node.openEnd - node.start, end - node.start);
    const replacement = region.includes("<![CDATA[") ? toCdata(value) : escapeXml(value);
    return { start: node.openEnd, end, replacement };
  });
  let raw = document.raw;
  for (const edit of replacements.sort((a, b) => b.start - a.start)) {
    raw = raw.slice(0, edit.start) + edit.replacement + raw.slice(edit.end);
  }
  return parseDnd5e(raw);
}

/** Rewrites the <abilities> open tag's available-points attribute, adding it when absent. */
function withAvailablePoints(document: Dnd5eDocument, remaining: number): Dnd5eDocument {
  const node = document.root.build.abilities?.node;
  if (!node) return document;
  const openTag = document.raw.slice(node.start, node.openEnd);
  const attribute = `available-points="${remaining}"`;
  const replacement = /\savailable-points="[^"]*"/.test(openTag)
    ? openTag.replace(/\savailable-points="[^"]*"/, ` ${attribute}`)
    : openTag.replace(/^<abilities\b/, `<abilities ${attribute}`);
  if (replacement === openTag) return document;
  return parseDnd5e(document.raw.slice(0, node.start) + replacement + document.raw.slice(node.openEnd));
}

/** Adds a <generationOption> to the information block of a file that has none. */
function withGenerationOption(document: Dnd5eDocument, value: number): Dnd5eDocument {
  const information = document.root.information.node;
  if (!information || information.closeStart === null || child(information, "generationOption")) return document;
  const raw = document.raw;
  const line = raw.includes("\r\n") ? "\r\n" : "\n";
  let indentStart = information.closeStart;
  while (indentStart > 0 && (raw[indentStart - 1] === "\t" || raw[indentStart - 1] === " ")) indentStart--;
  const indent = raw.slice(indentStart, information.closeStart);
  const insertion = `\t<generationOption>${value}</generationOption>${line}${indent}`;
  return parseDnd5e(raw.slice(0, information.closeStart) + insertion + raw.slice(information.closeStart));
}

function noteByColumn(notes: Dnd5eNode, column: string): Dnd5eNode | null {
  for (const note of childElements(notes, "note")) {
    if (getAttr(note, "column") === column) return note;
  }
  return null;
}

/**
 * Emits the .dnd5e source for a fresh character, mirroring tst.dnd5e's layout
 * (CRLF, tab indentation, comment banners, node forms). Structure follows the
 * fixture template exactly.
 */
export function createDocument(state: CharacterState): string {
  const name = escapeXml(state.name);
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<character version="1.0.3" preview="false">',
    "\t<!-- Aurora - https://www.aurorabuilder.com -->",
    "\t<!-- information -->",
    "\t<information>",
    "\t\t<group>",
    "\t\t</group>",
    // The <generationOption> enum: 0 Roll3D6, 1 Roll4D6DiscardLowest, 2 Array, 3 Points.
    // Fresh characters start at 2 — the "scores assigned directly" bucket —
    // so the ability editor opens in Custom until a method is applied.
    "\t\t<generationOption>2</generationOption>",
    "\t</information>",
    "\t<!-- display data -->",
    '\t<display-properties favorite="false">',
    `\t\t<name>${name}</name>`,
    "\t\t<race>",
    "\t\t</race>",
    "\t\t<class>",
    "\t\t</class>",
    "\t\t<archetype>",
    "\t\t</archetype>",
    "\t\t<background>",
    "\t\t</background>",
    "\t\t<level>1</level>",
    "\t\t<portrait>",
    "\t\t\t<companion>",
    "\t\t\t</companion>",
    "\t\t\t<local>",
    "\t\t\t</local>",
    "\t\t\t<base64><![CDATA[]]></base64>",
    "\t\t</portrait>",
    "\t</display-properties>",
    '\t<ruleset mode="all" />',
    "\t<!-- build data -->",
    "\t<build>",
    "\t\t<input>",
    `\t\t\t<name>${name}</name>`,
    "\t\t\t<gender>Male</gender>",
    "\t\t\t<player-name>Player One</player-name>",
    "\t\t\t<experience>0</experience>",
    "\t\t\t<attacks>",
    "\t\t\t\t<description><![CDATA[]]></description>",
    "\t\t\t</attacks>",
    "\t\t\t<backstory><![CDATA[]]></backstory>",
    "\t\t\t<background-trinket>",
    "\t\t\t</background-trinket>",
    "\t\t\t<background-traits>",
    "\t\t\t</background-traits>",
    "\t\t\t<background-ideals>",
    "\t\t\t</background-ideals>",
    "\t\t\t<background-bonds>",
    "\t\t\t</background-bonds>",
    "\t\t\t<background-flaws>",
    "\t\t\t</background-flaws>",
    "\t\t\t<background>",
    '\t\t\t\t<feature name="">',
    "\t\t\t\t\t<description><![CDATA[]]></description>",
    "\t\t\t\t</feature>",
    "\t\t\t</background>",
    "\t\t\t<organization>",
    "\t\t\t\t<name>",
    "\t\t\t\t</name>",
    "\t\t\t\t<symbol>",
    "\t\t\t\t</symbol>",
    "\t\t\t\t<allies><![CDATA[]]></allies>",
    "\t\t\t</organization>",
    "\t\t\t<additional-features><![CDATA[]]></additional-features>",
    "\t\t\t<currency>",
    "\t\t\t\t<copper>0</copper>",
    "\t\t\t\t<silver>0</silver>",
    "\t\t\t\t<electrum>0</electrum>",
    "\t\t\t\t<gold>0</gold>",
    "\t\t\t\t<platinum>0</platinum>",
    "\t\t\t\t<equipment><![CDATA[]]></equipment>",
    "\t\t\t\t<treasure><![CDATA[]]></treasure>",
    "\t\t\t</currency>",
    "\t\t\t<notes>",
    '\t\t\t\t<note column="left">',
    "\t\t\t\t</note>",
    '\t\t\t\t<note column="right">',
    "\t\t\t\t</note>",
    "\t\t\t</notes>",
    "\t\t\t<quest>",
    "\t\t\t</quest>",
    "\t\t</input>",
    "\t\t<appearance>",
    "\t\t\t<portrait>",
    "\t\t\t</portrait>",
    "\t\t\t<age>",
    "\t\t\t</age>",
    "\t\t\t<height>",
    "\t\t\t</height>",
    "\t\t\t<weight>",
    "\t\t\t</weight>",
    "\t\t\t<eyes>",
    "\t\t\t</eyes>",
    "\t\t\t<skin>",
    "\t\t\t</skin>",
    "\t\t\t<hair>",
    "\t\t\t</hair>",
    "\t\t</appearance>",
    '\t\t<abilities available-points="15">',
    "\t\t\t<strength>10</strength>",
    "\t\t\t<dexterity>10</dexterity>",
    "\t\t\t<constitution>10</constitution>",
    "\t\t\t<intelligence>10</intelligence>",
    "\t\t\t<wisdom>10</wisdom>",
    "\t\t\t<charisma>10</charisma>",
    "\t\t</abilities>",
    '\t\t<elements level-count="1" registered-count="3">',
    '\t\t\t<element type="Option" name="Multiclassing" id="ID_INTERNAL_OPTION_ALLOW_MULTICLASSING" />',
    '\t\t\t<element type="Option" name="Feats" id="ID_INTERNAL_OPTION_ALLOW_FEATS" />',
    '\t\t\t<element type="Level" name="1" id="ID_LEVEL_1">',
    '\t\t\t\t<element type="Race" name="Race" requiredLevel="1" checksum="1597ef76" registered="" />',
    '\t\t\t\t<element type="Class" name="Class" requiredLevel="1" checksum="33a7b15b" registered="" />',
    '\t\t\t\t<element type="Background" name="Background" requiredLevel="1" checksum="6a621392" registered="" />',
    '\t\t\t\t<element type="Alignment" name="Alignment" requiredLevel="1" checksum="c9ac49d5" registered="" />',
    '\t\t\t\t<element type="Deity" name="Deity" requiredLevel="1" checksum="989cce4c" registered="" />',
    '\t\t\t\t<element type="Grants" name="Base" id="ID_INTERNAL_GRANTS_CHARACTER_BASE" />',
    '\t\t\t\t<element type="Grants" name="Spellcasting Base" id="ID_INTERNAL_GRANTS_SPELLCASTING_BASE" />',
    '\t\t\t\t<element type="Grants" name="Base Armor Class" id="ID_INTERNAL_GRANTS_ARMOR_CLASS_BASE" />',
    '\t\t\t\t<element type="Grants" name="Dexterity Modifier" id="ID_INTERNAL_GRANTS_ARMOR_CLASS_DEXTERITY_MODIFIER" />',
    '\t\t\t\t<element type="Grants" name="Constitution Modifier" id="ID_INTERNAL_GRANTS_HP_CONSTITUTION_MODIFIER" />',
    "\t\t\t</element>",
    "\t\t</elements>",
    "\t\t<defenses>",
    "\t\t\t<conditional>",
    "\t\t\t</conditional>",
    "\t\t</defenses>",
    '\t\t<companion name="">',
    "\t\t\t<attributes>",
    "\t\t\t\t<strength>10</strength>",
    "\t\t\t\t<dexterity>10</dexterity>",
    "\t\t\t\t<constitution>10</constitution>",
    "\t\t\t\t<intelligence>10</intelligence>",
    "\t\t\t\t<wisdom>10</wisdom>",
    "\t\t\t\t<charisma>10</charisma>",
    "\t\t\t</attributes>",
    "\t\t\t<saves>",
    '\t\t\t\t<save ability="strength">0</save>',
    '\t\t\t\t<save ability="dexterity">0</save>',
    '\t\t\t\t<save ability="constitution">0</save>',
    '\t\t\t\t<save ability="intelligence">0</save>',
    '\t\t\t\t<save ability="wisdom">0</save>',
    '\t\t\t\t<save ability="charisma">0</save>',
    "\t\t\t</saves>",
    "\t\t\t<skills>",
    '\t\t\t\t<skill name="Acrobatics">0</skill>',
    '\t\t\t\t<skill name="Animal Handling">0</skill>',
    '\t\t\t\t<skill name="Arcana">0</skill>',
    '\t\t\t\t<skill name="Athletics">0</skill>',
    '\t\t\t\t<skill name="Deception">0</skill>',
    '\t\t\t\t<skill name="History">0</skill>',
    '\t\t\t\t<skill name="Insight">0</skill>',
    '\t\t\t\t<skill name="Intimidation">0</skill>',
    '\t\t\t\t<skill name="Investigation">0</skill>',
    '\t\t\t\t<skill name="Medicine">0</skill>',
    '\t\t\t\t<skill name="Nature">0</skill>',
    '\t\t\t\t<skill name="Perception">0</skill>',
    '\t\t\t\t<skill name="Performance">0</skill>',
    '\t\t\t\t<skill name="Persuasion">0</skill>',
    '\t\t\t\t<skill name="Religion">0</skill>',
    '\t\t\t\t<skill name="Sleight of Hand">0</skill>',
    '\t\t\t\t<skill name="Stealth">0</skill>',
    '\t\t\t\t<skill name="Survival">0</skill>',
    "\t\t\t</skills>",
    '\t\t\t<portrait location="local">',
    "\t\t\t</portrait>",
    "\t\t</companion>",
    "\t\t<equipment>",
    '\t\t\t<storage name="#1" />',
    '\t\t\t<storage name="#2" />',
    "\t\t</equipment>",
    '\t\t<sum element-count="8">',
    '\t\t\t<element type="Level" id="ID_LEVEL_1" />',
    '\t\t\t<element type="Grants" id="ID_INTERNAL_GRANTS_CHARACTER_BASE" />',
    '\t\t\t<element type="Grants" id="ID_INTERNAL_GRANTS_SPELLCASTING_BASE" />',
    '\t\t\t<element type="Grants" id="ID_INTERNAL_GRANTS_ARMOR_CLASS_BASE" />',
    '\t\t\t<element type="Grants" id="ID_INTERNAL_GRANTS_ARMOR_CLASS_DEXTERITY_MODIFIER" />',
    '\t\t\t<element type="Grants" id="ID_INTERNAL_GRANTS_HP_CONSTITUTION_MODIFIER" />',
    '\t\t\t<element type="Option" id="ID_INTERNAL_OPTION_ALLOW_MULTICLASSING" />',
    '\t\t\t<element type="Option" id="ID_INTERNAL_OPTION_ALLOW_FEATS" />',
    "\t\t</sum>",
    "\t\t<magic />",
    "\t</build>",
    "\t<!-- restricted sources -->",
    "\t<sources>",
    "\t\t<restricted />",
    "\t</sources>",
    "</character>",
  ];
  return lines.join("\r\n");
}

/**
 * Requirement sweeps per mutation. Real content settles in one or two; the
 * bound only exists so mutually exclusive homebrew cannot spin.
 */
const MAX_RULE_RECONCILE_PASSES = 8;

/** A choice reported by a source change: the chosen element's name and type. */
export interface NamedSelection {
  name: string;
  type: string;
}

/** What applying a source restriction removed from, or kept on, the character. */
export interface SourceEditResult {
  /** Spell names only; the original field, kept for older clients. */
  removedSpellNames: string[];
  /** Every cleared choice, spells included (type "Spell"). */
  removedSelections: NamedSelection[];
  /** Class picks from a disabled book, kept because clearing one deletes its levels. */
  keptSelections: NamedSelection[];
}

/** Selection types a source change keeps rather than clears. */
const KEPT_SELECTION_TYPES: ReadonlySet<string> = new Set(["Class", "Multiclass"]);

/**
 * Every filled selection wrapper in tree order (parents before the choices
 * they grant). List wrappers register a list index rather than an element id,
 * so they never resolve to restricted content.
 */
function filledSelectionRules(state: CharacterState): SelectionRule[] {
  const rules: SelectionRule[] = [];
  const walk = (nodes: readonly RegisteredElement[], path: number[]): void => {
    nodes.forEach((node, index) => {
      const here = [...path, index];
      const registered = node.registered ?? "";
      if (node.requiredLevel !== undefined && registered !== "" && node.isList !== true) {
        rules.push({
          identifier: state.selectionRuleIds?.get(here.join(".")) ?? "",
          type: node.type,
          name: node.name,
          requiredLevel: node.requiredLevel,
          hasSelection: true,
          selectedElementIds: [registered],
          path: here,
        });
      }
      walk(node.children, here);
    });
  };
  walk(state.elements, []);
  return rules;
}

/**
 * Every selection wrapper keyed by tree path, alongside a signature that
 * survives the tree shifting around it: the chain of elements it hangs under
 * plus the wrapper's own identity. Two wrappers that are the same rule before
 * and after a sweep share a signature even if their sibling index moved.
 */
function wrapperSignatures(state: CharacterState): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string, number>();
  const walk = (nodes: readonly RegisteredElement[], path: number[], trail: string): void => {
    nodes.forEach((node, index) => {
      const here = [...path, index];
      const own =
        node.checksum !== undefined && node.checksum !== ""
          ? node.checksum
          : `${node.type}|${node.name}|${node.requiredLevel ?? ""}`;
      if (node.requiredLevel !== undefined) {
        const base = `${trail}/${own}`;
        const ordinal = seen.get(base) ?? 0;
        seen.set(base, ordinal + 1);
        out.set(here.join("."), `${base}#${ordinal}`);
      }
      walk(node.children, here, `${trail}/${node.id || node.registered || own}`);
    });
  };
  walk(state.elements, [], "");
  return out;
}

/**
 * Carries selection-rule identifiers from `before` onto the equivalent rules in
 * `after`. A rule the sweep removed loses its identifier; one that merely
 * shifted position keeps it, so an identifier a caller is holding still names
 * the rule it named before.
 */
function rekeySelectionRuleIds(before: CharacterState, after: CharacterState): Map<string, string> {
  const identifiers = before.selectionRuleIds ?? new Map<string, string>();
  if (identifiers.size === 0) return new Map();
  const beforeSignatures = wrapperSignatures(before);
  const bySignature = new Map<string, string>();
  for (const [pathKey, identifier] of identifiers) {
    const signature = beforeSignatures.get(pathKey);
    if (signature !== undefined) bySignature.set(signature, identifier);
  }
  const out = new Map<string, string>();
  for (const [pathKey, signature] of wrapperSignatures(after)) {
    const identifier = bySignature.get(signature);
    if (identifier !== undefined) out.set(pathKey, identifier);
  }
  return out;
}

export class CharacterService {
  private readonly store: CharacterStore;
  private readonly documents = new Map<string, Dnd5eDocument>();
  /** What opening a file made of it, and the file's own text: the export of a character nobody has changed. */
  private readonly openedFrom = new Map<string, { opened: string; text: string }>();
  private readonly library: ElementLibrary | undefined;
  private readonly rng: () => number;
  private readonly onImport: ((event: CharacterImportEvent) => void) | undefined;

  /** The character's own custom content (drafts in the file, elements in the library). */
  private readonly custom: CharacterCustomContent;
  private readonly resources: CharacterResources;

  constructor(store?: CharacterStore, library?: ElementLibrary, options: CharacterServiceOptions = {}) {
    this.store = store ?? new InMemoryCharacterStore();
    this.library = library;
    this.rng = options.rng ?? Math.random;
    this.onImport = options.onImport;
    this.custom = new CharacterCustomContent({
      library,
      snapshot: (id) => this.require(id),
      characterIds: () => [...this.documents.keys()],
      loadedState: (id) => this.store.get(id),
      applyRegionEdits: (id, edits) => this.applyRegionEdits(id, edits),
      addGrantedElement: (id, request) => this.addGrantedElement(id, request),
      removeGrantedElement: (id, request) => this.removeGrantedElement(id, request),
      setSelection: (id, ruleIdentifier, selectionId) => this.setSelection(id, ruleIdentifier, selectionId),
      addItem: (id, options) => this.addItem(id, options),
      removeItem: (id, identifier, amount) => this.removeItem(id, identifier, amount),
      setItemDetails: (id, identifier, details) => this.setItemDetails(id, identifier, details),
      refreshItemRecords: (id, elementId, previousName) => this.refreshItemRecords(id, elementId, previousName),
      addGrantedSpell: (id, request) => this.addGrantedSpell(id, request),
      removeGrantedSpell: (id, request) => this.removeGrantedSpell(id, request),
      clearSpellPicks: (id, spellId) => this.clearSpellPicks(id, spellId),
      refreshSpellEntries: (id, spellId) => this.refreshSpellEntries(id, spellId),
    });
    this.resources = new CharacterResources({
      library,
      snapshot: (id) => this.require(id),
      applyRegionEdits: (id, edits) => this.applyRegionEdits(id, edits),
    });
  }

  /** Re-maps state from an edited document, carrying per-session state over. */
  private remap(document: Dnd5eDocument, previous: CharacterState, id: string): CharacterState {
    const state = mapToState(document, id);
    state.selectionRuleIds = new Map(previous.selectionRuleIds ?? []);
    state.magicCasterIds = new Map(previous.magicCasterIds ?? []);
    state.levelRegistrations = previous.levelRegistrations ?? [];
    state.delevelSnapshot = previous.delevelSnapshot ?? null;
    return state;
  }

  /** Applies region edits, re-maps state and merges session updates. */
  private applyPlan(
    id: string,
    state: CharacterState,
    document: Dnd5eDocument,
    edits: RawEdit[],
    mutate?: (next: CharacterState) => void,
  ): CharacterState {
    const updated = parseDnd5e(applyRawEdits(document.raw, edits));
    const next = this.remap(updated, state, id);
    if (mutate) mutate(next);
    this.store.set(next);
    this.documents.set(id, updated);
    return next;
  }

  /**
   * Applies region edits like applyPlan, then re-derives the magic region
   * (caster blocks, slots, spell attributes) from the character and edits it
   * again when the serialized block no longer matches. Magic-changing
   * mutations (spell selections, level-ups, delevels) share this path so the
   * exported <magic> region stays consistent after every mutation.
   */
  private applyWithMagicReconcile(
    id: string,
    state: CharacterState,
    document: Dnd5eDocument,
    edits: RawEdit[],
    mutate?: (next: CharacterState) => void,
  ): CharacterState {
    if (this.library === undefined) return this.applyPlan(id, state, document, edits, mutate);
    const updated = parseDnd5e(applyRawEdits(document.raw, edits));
    const next = this.remap(updated, state, id);
    if (mutate) mutate(next);
    // Rules settle first so the caster blocks are derived from the finished
    // element tree: a spell select can itself be requirement-gated.
    const settled = this.settleRegistrationRules(id, updated, next, state);
    return this.reconcileMagicRegion(id, settled.document, settled.state);
  }

  /**
   * Applies region edits like applyPlan, then settles requirement-gated rules.
   * Mutations that change the registered set without touching spellcasting ---
   * toggling an optional rule, equipping an optional-class-feature item, a DM
   * grant — run through here so a rule whose requirements just flipped (a
   * race's ability-score choice switched off by a 2024 background, a language
   * pick list switched on by an optional rule) appears or disappears in the same
   * operation. Spell-affecting mutations use applyWithMagicReconcile, which
   * settles rules too.
   */
  private applyWithRuleReconcile(
    id: string,
    state: CharacterState,
    document: Dnd5eDocument,
    edits: RawEdit[],
    mutate?: (next: CharacterState) => void,
  ): CharacterState {
    if (this.library === undefined) return this.applyPlan(id, state, document, edits, mutate);
    const updated = parseDnd5e(applyRawEdits(document.raw, edits));
    const next = this.remap(updated, state, id);
    if (mutate) mutate(next);
    const settled = this.settleRegistrationRules(id, updated, next, state);
    // A grant or optional rule can give the character Martial Arts, so this
    // path shares the attack pass too. The store still holds the pre-mutation
    // state here, which is the "before" the unarmed transition is read from.
    return this.reconcileAttackRows(id, settled.document, settled.state);
  }

  /**
   * Applies an inventory plan: the planner's own edits, then the item
   * registration sweep, then the settle path every registering mutation
   * shares. An item's grants can pull in requirement-gated rules, spells and
   * choices exactly as a DM-granted feat does, so equipping or attuning one
   * has to settle rules, re-derive the magic region and re-key the selection
   * identifiers in the same operation.
   */
  private applyInventoryPlan(
    id: string,
    state: CharacterState,
    document: Dnd5eDocument,
    edits: RawEdit[],
  ): CharacterState {
    if (this.library === undefined) return this.applyPlan(id, state, document, edits);
    let current = parseDnd5e(applyRawEdits(document.raw, edits));
    let next = this.remap(current, state, id);
    const sweep = planItemRegistrationSweep(current, next, this.library);
    if (sweep.changed) {
      current = parseDnd5e(applyRawEdits(current.raw, sweep.edits));
      next = this.remap(current, next, id);
    }
    const settled = this.settleRegistrationRules(id, current, next, state);
    return this.reconcileMagicRegion(id, settled.document, settled.state);
  }

  /**
   * Re-runs the requirement sweep until it stops changing anything. A sweep can
   * enable rules that the previous one’s removals unblocked, so one pass is not
   * always enough; the bound and the repeat check keep mutually exclusive
   * homebrew content from looping forever, leaving the last settled document in
   * place rather than throwing.
   */
  private settleRegistrationRules(
    id: string,
    document: Dnd5eDocument,
    state: CharacterState,
    /** The pre-mutation state, whose paths the caller's rule identifiers name. */
    before: CharacterState,
  ): { document: Dnd5eDocument; state: CharacterState } {
    const seen = new Set<string>();
    let currentDocument = document;
    let currentState = state;
    let settled = false;
    for (let pass = 0; pass < MAX_RULE_RECONCILE_PASSES; pass++) {
      const plan = reconcileRegistrationRules(currentDocument, currentState, this.library!);
      if (!plan.changed) break;
      const signature = plan.flips
        .map((flip) => `${flip.kind}|${flip.ownerId}|${flip.key}`)
        .sort()
        .join("\n");
      if (seen.has(signature)) break;
      seen.add(signature);
      currentDocument = parseDnd5e(applyRawEdits(currentDocument.raw, plan.edits));
      currentState = this.remap(currentDocument, currentState, id);
      settled = true;
    }
    // Selection-rule identifiers are keyed by tree path, so a sweep that adds or
    // removes a wrapper would otherwise rebind an identifier the caller is still
    // holding to a different rule. Re-key them onto the rules they still name;
    // identifiers for rules the sweep removed fall away.
    if (settled) currentState.selectionRuleIds = rekeySelectionRuleIds(before, currentState);
    return { document: currentDocument, state: currentState };
  }

  /** Stores the state, re-deriving the magic region when it drifted. */
  private reconcileMagicRegion(id: string, document: Dnd5eDocument, state: CharacterState): CharacterState {
    const statistics = this.magicStatistics(state);
    const magicPlan = reconcileMagic(document, state, this.library!, statistics);
    // The magic region never feeds `martial arts:dice`, so these statistics
    // still answer the attack pass's Martial Arts question after a rewrite.
    if (!magicPlan.changed) return this.reconcileAttackRows(id, document, state, statistics);
    const reconciled = parseDnd5e(applyRawEdits(document.raw, magicPlan.edits));
    return this.reconcileAttackRows(id, reconciled, this.remap(reconciled, state, id), statistics);
  }

  /**
   * Stores the state, refreshing stored attack rows whose resolution drifted.
   * In-app views re-derive rows on read, but the exported file carries the
   * attributes as written, so a level-up that grows a cantrip's damage has to
   * land in the document too. Runs after the magic region settles because spell
   * rows resolve against the reconciled caster blocks.
   *
   * A mutation that gives the character Martial Arts also appends the unarmed
   * strike row here, in the same stored step (one undo). The store still holds
   * the pre-mutation state at this point, which is what makes the absent-to-
   * present transition detectable; imports and snapshot loads never reach
   * this path, so they stay byte-identical.
   */
  private reconcileAttackRows(
    id: string,
    document: Dnd5eDocument,
    state: CharacterState,
    statistics?: Record<string, number>,
  ): CharacterState {
    const unarmedEdits = planAutoUnarmedInsertEdits(this.store.get(id), state, document, this.library!, statistics);
    if (unarmedEdits.length > 0) {
      document = parseDnd5e(applyRawEdits(document.raw, unarmedEdits));
      state = this.remap(document, state, id);
    }
    const edits = planRewriteAllAttackEdits(state, document, this.library!);
    if (edits.length === 0) {
      this.store.set(state);
      this.documents.set(id, document);
      return state;
    }
    const refreshed = parseDnd5e(applyRawEdits(document.raw, edits));
    const refreshedState = this.remap(refreshed, state, id);
    this.store.set(refreshedState);
    this.documents.set(id, refreshed);
    return refreshedState;
  }

  private require(id: string): { state: CharacterState; document: Dnd5eDocument } {
    const state = this.store.get(id);
    const document = this.documents.get(id);
    if (state === undefined || document === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    return { state, document };
  }

  /** The character's current document (magic region planners consume it). */
  documentOf(id: string): Dnd5eDocument {
    return this.require(id).document;
  }

  /** The content library (magic projections consume it). */
  get libraryOf(): ElementLibrary | undefined {
    return this.library;
  }

  /**
   * Creates a fresh level-1 character. The storage id is the character name
   * (the client keeps a single slot; the harness keys by name).
   */
  createCharacter(name: string): CharacterState {
    const id = name;
    const template = emptyCharacterState(id);
    template.name = name;
    const document = parseDnd5e(createDocument(template));
    const state = mapToState(document, id);
    this.store.set(state);
    this.documents.set(id, document);
    // A character created over an earlier one of the same name starts without its custom content.
    this.custom.forget(id);
    return state;
  }

  importCharacterXml(id: string, xmlText: string): CharacterState {
    const parseStart = performance.now();
    // Characters saved before the current grant model carry a <dm-grants>
    // block plus synthesized registrations; migrate them into the current
    // representation and replay the grants after the import lands.
    const legacy = this.library !== undefined ? extractLegacyDmGrants(xmlText) : null;
    let document: Dnd5eDocument;
    try {
      document = parseDnd5e(legacy?.cleanedXml ?? xmlText);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      throw engineError("content-invalid", `invalid character xml for '${id}': ${message}`);
    }
    const parseMs = Math.max(0, performance.now() - parseStart);
    const hydrationStart = performance.now();
    // The character's own custom content must resolve before its tree is read.
    this.custom.syncPack(id, document);
    const state = mapToState(document, id);
    const hydrationMs = Math.max(0, performance.now() - hydrationStart);
    this.store.set(state);
    this.documents.set(id, document);
    if (legacy !== null) this.replayLegacyDmGrants(id, legacy);
    this.sweepItemRegistrations(id);
    if (this.library !== undefined) {
      this.fillStrandedClasses(id);
      const current = this.require(id);
      const owed = reconcileRegistrationRules(current.document, current.state, this.library, true);
      if (owed.changed) {
        const updated = parseDnd5e(applyRawEdits(current.document.raw, owed.edits));
        this.reconcileMagicRegion(id, updated, this.remap(updated, current.state, id));
      }
      const opened = this.require(id);
      opened.state.levelRegistrations = reconstructLevelRegistrations(opened.state, opened.document, this.library);
      if (legacy === null) this.openedFrom.set(id, { opened: opened.document.raw, text: document.raw });
    }
    const imported = this.getCharacter(id);
    this.onImport?.({ mode: "xml", id, state: imported, parseMs, hydrationMs });
    return imported;
  }

  /**
   * Brings an imported character's item registrations into the current shape.
   * A file written before items owned their own subtrees carries an active
   * item as a flat run of sum entries; the sweep gives it its node so the
   * senses, spells and choices it grants reach the tree-reading surfaces. A
   * file that already agrees produces no edits and is left byte-identical.
   */
  private sweepItemRegistrations(id: string): void {
    if (this.library === undefined) return;
    const state = this.store.get(id);
    const document = this.documents.get(id);
    if (state === undefined || document === undefined) return;
    const sweep = planItemRegistrationSweep(document, state, this.library);
    if (!sweep.changed) return;
    const updated = parseDnd5e(applyRawEdits(document.raw, sweep.edits));
    this.store.set(this.remap(updated, state, id));
    this.documents.set(id, updated);
  }

  /**
   * Replays migrated legacy DM grants through the current planners. Each
   * grant is best-effort: content packs can change between sessions, and a
   * grant whose element no longer resolves must not fail the whole import.
   */
  private replayLegacyDmGrants(id: string, legacy: LegacyDmGrants): void {
    for (const featId of legacy.feats) {
      try {
        this.addGrantedFeat(id, { featId });
        const choice = legacy.featChoices.get(featId);
        if (choice !== undefined) {
          const state = this.getCharacter(id);
          const featIndex = state.elements.findIndex((node) => node.id === featId);
          if (featIndex >= 0) {
            for (const rule of pendingSelectionRules(state)) {
              if (rule.path[0] !== featIndex) continue;
              try {
                this.setSelection(id, rule.identifier, choice);
                break;
              } catch {
                // The recorded choice does not fit this rule; leave it pending.
              }
            }
          }
        }
      } catch {
        // Unresolvable grant (content changed); the import itself stands.
      }
    }
    if (legacy.asis.length > 0) {
      try {
        this.addGrantedAbilityScore(id, { abilityElementIds: legacy.asis });
      } catch {
        // Unresolvable grant (content changed); the import itself stands.
      }
    }
    for (const spell of legacy.spells) {
      try {
        this.addGrantedSpell(id, { spellId: spell.id });
      } catch {
        // Unresolvable grant (content changed); the import itself stands.
      }
    }
  }

  /**
   * Installs a snapshot-restored document+state pair atomically. The state is
   * authoritative: no re-mapping and no level-registration reconstruction.
   */
  installSnapshot(id: string, document: Dnd5eDocument, state: CharacterState): void {
    if (state.id !== id) {
      throw engineError("invalid-argument", `snapshot state id '${state.id}' does not match '${id}'`);
    }
    this.store.set(state);
    this.documents.set(id, document);
    this.custom.syncPack(id, document);
  }

  getCharacter(id: string): CharacterState {
    const state = this.store.get(id);
    if (state === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    return state;
  }

  /** The client-facing detail projection of the character. */
  getCharacterDetail(id: string): CharacterDetail {
    const { state } = this.require(id);
    return buildCharacterDetail(state, this.library);
  }

  /** The optional rules DTO list (pinned shape). */
  getOptionalRules(id: string): OptionalRuleDto[] {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for optional rules");
    }
    return getOptionalRules(state, this.library);
  }

  /** The character adjustments DTO list (pinned shape). */
  getCharacterAdjustments(id: string): CharacterAdjustmentDto[] {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for adjustments");
    }
    return getCharacterAdjustments(state, this.library);
  }

  /** The character controls list (option:/item: keys with enabled state). */
  getCharacterControls(id: string): CharacterControlDto[] {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for controls");
    }
    return getCharacterControls(state, this.library);
  }

  /**
   * Toggles a character control: keys start with "option:" (optional rules)
   * or "item:" (adjustments), matching the controls surface.
   */
  setCharacterControl(id: string, control: { key: string; enabled: boolean }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for controls");
    }
    if (control.key.startsWith("option:")) {
      return this.setCharacterOption(id, { optionId: control.key.slice("option:".length), enabled: control.enabled });
    }
    if (control.key.startsWith("item:")) {
      const itemId = control.key.slice("item:".length);
      // A control item is on by either representation it owns — a top-level
      // node of the elements tree, or a carried equipment record — so the
      // no-op check has to consider both, or switching a carried one off does
      // nothing. A copy an inventory item's registration granted is not one
      // of them: the character can still take the control on in its own right.
      if (control.enabled === hasOwnControlRegistration(state, this.library, itemId)) return state;
      const edits = planItemEdits(state, document, this.library, itemId, control.enabled);
      return this.applyWithRuleReconcile(id, state, document, edits);
    }
    throw engineError("invalid-argument", "character control keys must start with option: or item:");
  }

  /** The ruleset-mode view (classification counts, incompatible wrappers). */
  getRulesetMode(id: string): RulesetModeDto {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for ruleset modes");
    }
    return getRulesetMode(state, this.library);
  }

  /** Switches the ruleset mode, repairing/removing incompatible selections. */
  setRulesetMode(id: string, mode: string): RulesetChangeResult {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for ruleset modes");
    }
    if (mode !== "2014" && mode !== "2024" && mode !== "all") {
      throw engineError("invalid-argument", `unsupported ruleset mode '${mode}'`);
    }
    if (state.rulesetMode === mode) {
      return { mode, repaired: [], removed: [], unresolved: [] };
    }
    if (mode === "all") {
      const edits = planRulesetTagEdit(document, "all");
      return this.applyRulesetPlan(id, state, document, edits, "all");
    }
    const library = this.library;
    const change = computeRulesetChange(state, library, mode);
    const moves = secondClasses(state).flatMap((second) => {
      const found = change.repaired.find((item) => item.previousElementId === second.wrapper.registered);
      return found === undefined ? [] : [{ ...second, to: found.newElementId! }];
    });
    this.orPutBack(id, () => {
      const settle = this.moveClasses(id, moves, mode);
      const { state: moved, document: current } = this.require(id);
      this.applyRulesetPlan(id, moved, current, planRulesetModeEdits(moved, current, library, mode), mode);
      for (const { choice, elementId } of settle()) {
        const previous = library.byId.get(choice.registered)?.identity;
        const next = elementId === null ? undefined : library.byId.get(elementId)?.identity;
        const item = {
          ruleName: choice.name,
          ruleType: choice.type,
          previousElementId: choice.registered,
          previousElementName: previous?.name ?? choice.registered,
          previousSource: previous?.source ?? "",
          newElementId: next?.id ?? null,
          newElementName: next?.name ?? null,
          newSource: next?.source ?? null,
        };
        if (next !== undefined) change.repaired.push(item);
        else {
          change.removed.push(item);
          change.unresolved.push(item);
        }
      }
      // The records name the classes of the other rules.
      const { state: switched, document: written } = this.require(id);
      this.store.set({ ...switched, levelRegistrations: reconstructLevelRegistrations(switched, written, library) });
    });
    return change;
  }

  /** Runs an operation of several steps, putting the character back as it was when one of them fails. */
  private orPutBack<T>(id: string, run: () => T): T {
    const { state, document } = this.require(id);
    try {
      return run();
    } catch (cause) {
      this.store.set(state);
      this.documents.set(id, document);
      throw cause;
    }
  }

  /**
   * Turns second classes into others: hands their levels over at once, and
   * gives back the step that fills them with what the new classes give at each
   * level and makes the choices in them again. That step returns the choices
   * that changed (`elementId`) or found no place (null).
   */
  private moveClasses(
    id: string,
    moves: readonly (SecondClass & { to: string })[],
    mode: string,
  ): () => Array<{ choice: WrapperSnapshot; elementId: string | null }> {
    const library = this.library!;
    const choices = wrapperSnapshots(this.getCharacter(id)).filter(
      ({ registered, path }) => registered !== "" && path.length > 2 && moves.some((move) => move.path.every((step, depth) => path[depth] === step)),
    );
    for (const move of moves) {
      const { state, document } = this.require(id);
      this.applyPlan(id, state, document, planMoveClassEdits(state, document, move, move.to));
    }
    return () => {
      if (moves.length === 0) return [];
      for (const level of this.getCharacter(id).levelHistory) {
        if (!level.isMulticlass || !moves.some((move) => move.to === level.classId)) continue;
        const { state, document } = this.require(id);
        this.applyPlan(id, state, document, planClassLevelEdits(state, document, library, level));
      }
      const filled = this.require(id);
      this.applyWithMagicReconcile(id, filled.state, filled.document, []);
      const outcome = new Map(choices.map((choice) => {
        const element = library.byId.get(choice.registered);
        const other = element === undefined || mode === "all" || [mode, "shared"].includes(rulesetOf(library, choice.registered))
          ? choice.registered
          : rulesetAlternative(library, element.identity.type, element.identity.name, mode as "2014" | "2024")?.identity.id ?? null;
        return [choice, other] as const;
      }));
      const wanted = new Map(choices.flatMap((choice) => {
        const other = outcome.get(choice);
        return other ? [[{ ...choice, registered: other }, choice] as const] : [];
      }));
      const missed = carrySelections([...wanted.keys()], library, () => this.getCharacter(id), (rule, element) => {
        this.setSelection(id, rule, element);
      });
      for (const choice of missed) outcome.set(wanted.get(choice)!, null);
      return [...outcome].flatMap(([choice, elementId]) => (elementId === choice.registered ? [] : [{ choice, elementId }]));
    };
  }

  /** Gives back the second classes that a rules switch in an earlier version emptied. */
  private fillStrandedClasses(id: string): void {
    const state = this.getCharacter(id);
    const moves = secondClasses(state).flatMap((second) => {
      const to = strandedClass(state, this.library!, second);
      return to === undefined ? [] : [{ ...second, to }];
    });
    if (moves.length === 0) return;
    try {
      this.orPutBack(id, () => this.moveClasses(id, moves, state.rulesetMode)());
    } catch {
      // The class cannot be built from the content there is; the import itself stands.
    }
  }

  private applyRulesetPlan(
    id: string,
    state: CharacterState,
    document: Dnd5eDocument,
    edits: RawEdit[],
    mode: string,
  ): RulesetChangeResult {
    const updated = parseDnd5e(applyRawEdits(document.raw, edits));
    const next = this.remap(updated, state, id);
    next.rulesetMode = mode;
    this.store.set(next);
    this.documents.set(id, updated);
    return { mode, repaired: [], removed: [], unresolved: [] };
  }

  deleteCharacter(id: string): void {
    this.store.delete(id);
    this.documents.delete(id);
    this.openedFrom.delete(id);
    this.custom.forget(id);
  }

  exportCharacterXml(id: string): string {
    const document = this.documents.get(id);
    if (document === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    const source = this.openedFrom.get(id);
    return source?.opened === document.raw ? source.text : document.serialize();
  }

  updateDetails(id: string, details: CharacterDetails): CharacterState {
    const state = this.store.get(id);
    const document = this.documents.get(id);
    if (state === undefined || document === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    const edits: Array<{ node: Dnd5eNode; value: string }> = [];
    const add = (node: Dnd5eNode | null, value: string | undefined): void => {
      if (node !== null && value !== undefined) edits.push({ node, value });
    };

    const input = document.root.build.input?.node ?? null;
    const inputName = input ? child(input, "name") : null;
    const displayNode = document.root.displayProperties.node;
    const displayName = displayNode ? child(displayNode, "name") : null;
    if (details.name !== undefined) {
      add(inputName, details.name);
      add(displayName, details.name);
    }
    if (input) {
      add(child(input, "player-name"), details.playerName);
      add(child(input, "gender"), details.gender);
      add(child(input, "experience"), details.experience === undefined ? undefined : String(details.experience));
      add(child(input, "backstory"), details.backstory);
      add(child(input, "additional-features"), details.additionalFeatures);
      const organization = child(input, "organization");
      if (organization) {
        add(child(organization, "name"), details.organisationName);
        add(child(organization, "allies"), details.allies);
      }
      const notes = child(input, "notes");
      if (notes) {
        add(noteByColumn(notes, "left"), details.notes1);
        add(noteByColumn(notes, "right"), details.notes2);
      }
    }
    const appearance = document.root.build.appearance?.node ?? null;
    if (appearance) {
      add(child(appearance, "age"), details.age);
      add(child(appearance, "height"), details.height);
      add(child(appearance, "weight"), details.weight);
      add(child(appearance, "eyes"), details.eyes);
      add(child(appearance, "skin"), details.skin);
      add(child(appearance, "hair"), details.hair);
    }

    const updated = withTextEdits(document, edits);
    const updatedState = this.remap(updated, state, id);
    this.store.set(updatedState);
    this.documents.set(id, updated);
    return updatedState;
  }

  /**
   * The format only carries <base64> when a portrait was stored, so imported
   * documents routinely carry <portrait> without it (or omit the block
   * entirely); whatever is missing is created before the write.
   */
  private ensurePortraitNodes(document: Dnd5eDocument): Dnd5eDocument {
    const display = document.root.displayProperties;
    if (display.node === null) {
      throw engineError("invalid-argument", "character has no display-properties region");
    }
    const expanded =
      "<portrait>\r\n\t\t\t<companion><![CDATA[]]></companion>\r\n\t\t\t<local>\r\n\t\t\t</local>\r\n\t\t\t<base64><![CDATA[]]></base64>\r\n\t\t</portrait>";
    let portrait = display.portrait();
    if (portrait === null) {
      const insertAt = display.node.closeStart ?? display.node.end;
      document = parseDnd5e(document.raw.slice(0, insertAt) + `\t${expanded}\r\n\t` + document.raw.slice(insertAt));
      portrait = document.root.displayProperties.portrait()!;
    } else if (portrait.node.closeStart == null) {
      // A self-closing <portrait /> has no interior to insert into.
      document = parseDnd5e(document.raw.slice(0, portrait.node.start) + expanded + document.raw.slice(portrait.node.end));
      portrait = document.root.displayProperties.portrait()!;
    }
    const NODES = {
      companion: "\t<companion><![CDATA[]]></companion>\r\n\t\t",
      local: "\t<local>\r\n\t\t\t</local>\r\n\t\t",
      base64: "\t<base64><![CDATA[]]></base64>\r\n\t\t",
    } as const;
    for (const name of ["companion", "local", "base64"] as const) {
      if (child(portrait.node, name) !== null) continue;
      const insertAt = portrait.node.closeStart!;
      document = parseDnd5e(document.raw.slice(0, insertAt) + NODES[name] + document.raw.slice(insertAt));
      portrait = document.root.displayProperties.portrait()!;
    }
    return document;
  }

  setPortrait(id: string, base64: string): CharacterState {
    const state = this.store.get(id);
    const stored = this.documents.get(id);
    if (state === undefined || stored === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    const document = this.ensurePortraitNodes(stored);
    const portrait = document.root.displayProperties.portrait()!;
    const base64Node = child(portrait.node, "base64")!;
    const localNode = child(portrait.node, "local")!;
    // Readers of the format rehydrate the portrait only when BOTH <local> and
    // <base64> are non-blank, so a filename is stamped alongside the bytes.
    const local = base64 === "" ? "" : `${id}-portrait.png`;
    const updated = withTextEdits(document, [
      { node: base64Node, value: base64 },
      { node: localNode, value: local },
    ]);
    const updatedState = this.remap(updated, state, id);
    this.store.set(updatedState);
    this.documents.set(id, updated);
    return updatedState;
  }

  removePortrait(id: string): CharacterState {
    return this.setPortrait(id, "");
  }

  /**
   * The companion portrait rides in the portrait region's own <companion>
   * slot, so it travels with the character through export, import, and cloud
   * sync exactly as the character's own portrait does.
   */
  setCompanionPortrait(id: string, base64: string): CharacterState {
    const state = this.store.get(id);
    const stored = this.documents.get(id);
    if (state === undefined || stored === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    const document = this.ensurePortraitNodes(stored);
    const portrait = document.root.displayProperties.portrait()!;
    const companionNode = child(portrait.node, "companion")!;
    const updated = withTextEdits(document, [{ node: companionNode, value: base64 }]);
    const updatedState = this.remap(updated, state, id);
    this.store.set(updatedState);
    this.documents.set(id, updated);
    return updatedState;
  }

  removeCompanionPortrait(id: string): CharacterState {
    return this.setCompanionPortrait(id, "");
  }

  setAbilities(id: string, scores: AbilityScores, generationOption?: number): CharacterState {
    const state = this.store.get(id);
    const document = this.documents.get(id);
    if (state === undefined || document === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    if (generationOption !== undefined && (!Number.isInteger(generationOption) || generationOption < 0)) {
      throw engineError("invalid-argument", `generation option '${generationOption}' must be a non-negative integer`);
    }
    const abilities = document.root.build.abilities?.node ?? null;
    const edits: Array<{ node: Dnd5eNode; value: string }> = [];
    for (const ability of ABILITIES) {
      const node = abilities ? child(abilities, ability) : null;
      if (node) edits.push({ node, value: String(scores[ability]) });
    }
    if (generationOption !== undefined) {
      const information = document.root.information.node;
      const node = information ? child(information, "generationOption") : null;
      if (node) edits.push({ node, value: String(generationOption) });
    }
    let updated = withAvailablePoints(withTextEdits(document, edits), pointBuyRemaining(scores));
    if (generationOption !== undefined) updated = withGenerationOption(updated, generationOption);
    const updatedState = this.remap(updated, state, id);
    this.store.set(updatedState);
    this.documents.set(id, updated);
    return updatedState;
  }

  /**
   * Registers a selection into the pending rule identified by its
   * session-stable identifier, editing the document and re-mapping state.
   * Requires a content library (constructor-injected).
   */
  setSelection(id: string, ruleIdentifier: string, selectionId: string, number?: number): CharacterState {
    const state = this.store.get(id);
    const document = this.documents.get(id);
    if (state === undefined || document === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for selections");
    }
    const rule = selectionRuleFor(state, ruleIdentifier);
    if (!rule) throw engineError("not-found", `selection rule '${ruleIdentifier}' not found`);
    if (rule.type === "Multiclass" && state.levelHistory[state.levelHistory.length - 1]?.isPending === true) {
      if (!selectionOptions(state, this.library, rule).some((option) => option.id === selectionId)) {
        throw engineError("invalid-argument", `element '${selectionId}' is not eligible for rule 'Multiclass'`);
      }
      const plan = planStartMulticlassEdits(state, document, this.library, selectionId, this.rng);
      const pendingRecord = state.levelRegistrations[state.levelRegistrations.length - 1];
      return this.applyWithMagicReconcile(id, state, document, plan.edits, (next) => {
        const addedElementIds = [
          ...(pendingRecord?.addedElementIds ?? []),
          ...plan.record.addedElementIds,
        ].filter((elementId, index, ids) => ids.indexOf(elementId) === index);
        next.levelRegistrations = [
          ...state.levelRegistrations.slice(0, -1),
          { ...plan.record, addedElementIds },
        ];
      });
    }
    // Re-picking an already-resolved multiclass: the generic wrapper-edit path
    // (below) only rewrites the Multiclass wrapper's own `registered` id, but
    // the ancestor Level wrapper's `class` attribute — which drives every
    // downstream read of "what class is this level" — lives outside that
    // wrapper's byte region and never gets touched, so the class silently
    // never changes. Route through the same delevel+restart
    // primitives a fresh pick uses so both attributes update atomically.
    if (rule.type === "Multiclass" && rule.hasSelection) {
      return this.changeMulticlassSelection(id, state, document, rule, selectionId);
    }
    // The class these levels name is not in the library, so the choice stands
    // empty: the levels go to the one picked now.
    const empty = rule.type === "Multiclass" && secondClasses(state).find(({ path }) => path.join(".") === rule.path.join("."));
    if (empty) {
      if (!selectionOptions(state, this.library, rule).some((option) => option.id === selectionId)) {
        throw engineError("invalid-argument", `element '${selectionId}' is not eligible for rule 'Multiclass'`);
      }
      return this.orPutBack(id, () => {
        this.moveClasses(id, [{ ...empty, to: selectionId }], state.rulesetMode)();
        const { state: next, document: written } = this.require(id);
        const known = { ...next, levelRegistrations: reconstructLevelRegistrations(next, written, this.library!) };
        this.store.set(known);
        return known;
      });
    }
    // Adjacent same-name wrappers form one numbered selection group.
    const targetRule = selectionRuleForSlot(state, ruleIdentifier, number, this.library);
    if (!targetRule) throw engineError("not-found", `selection rule '${ruleIdentifier}' not found`);
    const edits = planSelectionEdits(document, state, this.library, targetRule, selectionId, number);
    const rndhpEdit =
      rule.type === "Class" && this.library.byId.get(selectionId)
        ? planClassRndhpEdit(document, state, this.library.byId.get(selectionId)!, this.rng)
        : null;
    const selectionEdits = rndhpEdit ? [...edits, rndhpEdit] : edits;
    // Companion selections write the default name into the build <companion>
    // node (captured: the export after companion select carries
    // name="Steel Defender"), so the second pass runs after the selection
    // registers the companion element.
    if (rule.type === "Companion" && this.library.byId.get(selectionId) !== undefined) {
      const updated = parseDnd5e(applyRawEdits(document.raw, selectionEdits));
      const afterSelect = this.remap(updated, state, id);
      const namePlan = planSetCompanionName(
        updated,
        afterSelect,
        this.library,
        this.library.byId.get(selectionId)!.identity.name,
      );
      const withName = parseDnd5e(applyRawEdits(updated.raw, namePlan.edits));
      const withNameState = this.remap(withName, afterSelect, id);
      withNameState.companion.name = namePlan.name;
      return this.reconcileMagicRegion(id, withName, withNameState);
    }
    // Spell-rule selections build the caster blocks on a fresh build; the
    // shared path also re-derives them for replacements.
    return this.applyWithMagicReconcile(id, state, document, selectionEdits);
  }

  /** Clears one selection slot and reconciles dependent grants in the same edit. */
  clearSelection(id: string, ruleIdentifier: string, number?: number): CharacterState {
    const state = this.store.get(id);
    const document = this.documents.get(id);
    if (state === undefined || document === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for selections");
    }
    const rule = selectionRuleForSlot(state, ruleIdentifier, number, this.library);
    if (!rule) throw engineError("not-found", `selection rule '${ruleIdentifier}' not found`);
    if (!rule.hasSelection) return state;
    if (rule.type === "Multiclass") {
      return this.removeMulticlassSelection(id, state, document, rule);
    }
    const edits = planSelectionEdits(document, state, this.library, rule, null, number);
    return this.applyWithMagicReconcile(id, state, document, edits);
  }

  /**
   * Swaps an already-resolved multiclass start for a different class variant.
   * Composed from the well-tested delevel and start-multiclass primitives
   * (remove the starting level, then start it again with the new class)
   * rather than the generic selection-edit path, which only patches the
   * Multiclass wrapper itself and both corrupts overlapping regions and
   * leaves the ancestor Level wrapper's `class` attribute stale.
   */
  private changeMulticlassSelection(
    id: string,
    state: CharacterState,
    document: Dnd5eDocument,
    rule: SelectionRule,
    selectionId: string,
  ): CharacterState {
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for selections");
    }
    const fromClassId = rule.selectedElementIds[0];
    if (!fromClassId) throw engineError("not-found", "selection rule 'Multiclass' has no current selection");
    if (fromClassId === selectionId) return state;
    if (!selectionOptions(state, this.library, rule).some((option) => option.id === selectionId)) {
      throw engineError("invalid-argument", `element '${selectionId}' is not eligible for rule 'Multiclass'`);
    }
    this.requireRemovableMulticlassStart(state, fromClassId);
    // planStartMulticlassEdits converts whichever level wrapper is currently
    // last into a multiclass start, so it's only safe to call on a freshly
    // appended pending wrapper (planNewMulticlassEdits's job) — never
    // directly on the state straight out of delevel, or it would clobber
    // whatever real level content is now last instead.
    const delevelPlan = planDelevelEdits(state, document, this.library, { mode: "last" });
    const afterRemove = parseDnd5e(applyRawEdits(document.raw, delevelPlan.edits));
    const stateAfterRemove = this.remap(afterRemove, state, id);
    stateAfterRemove.levelRegistrations = state.levelRegistrations.slice(0, -1);
    const newPlan = planNewMulticlassEdits(stateAfterRemove, afterRemove, this.library);
    const afterNew = parseDnd5e(applyRawEdits(afterRemove.raw, newPlan.edits));
    const stateAfterNew = this.remap(afterNew, stateAfterRemove, id);
    stateAfterNew.levelRegistrations = [...stateAfterRemove.levelRegistrations, newPlan.record];
    const startPlan = planStartMulticlassEdits(stateAfterNew, afterNew, this.library, selectionId, this.rng);
    const updated = parseDnd5e(applyRawEdits(afterNew.raw, startPlan.edits));
    const next = this.remap(updated, stateAfterNew, id);
    next.levelRegistrations = [...stateAfterRemove.levelRegistrations, startPlan.record];
    return this.reconcileMagicRegion(id, updated, next);
  }

  /** Removes an already-resolved multiclass start (the delevel equivalent of "unpick"). */
  private removeMulticlassSelection(
    id: string,
    state: CharacterState,
    document: Dnd5eDocument,
    rule: SelectionRule,
  ): CharacterState {
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for selections");
    }
    const classId = rule.selectedElementIds[0];
    if (!classId) return state;
    this.requireRemovableMulticlassStart(state, classId);
    const plan = planDelevelEdits(state, document, this.library, { mode: "last" });
    return this.applyWithMagicReconcile(id, state, document, plan.edits, (mapped) => {
      mapped.levelRegistrations = plan.snapshot.levelRegistrations.slice(0, -1);
      mapped.delevelSnapshot = plan.snapshot;
    });
  }

  /**
   * A multiclass start can only be changed or removed while it is still the
   * character's most recent level: the delevel primitive it's composed from
   * only ever removes the last level wrapper.
   */
  private requireRemovableMulticlassStart(state: CharacterState, classId: string): void {
    const lastEntry = state.levelHistory[state.levelHistory.length - 1];
    const record = state.levelRegistrations[state.levelRegistrations.length - 1];
    const matches = (entry: { classId: string; isMulticlass: boolean; isClassStart: boolean } | undefined): boolean =>
      entry !== undefined && entry.classId === classId && entry.isMulticlass && entry.isClassStart;
    if (!matches(lastEntry) || !matches(record)) {
      throw engineError(
        "invalid-argument",
        "changing or removing this multiclass selection requires it to still be the character's most recent level — level up or remove later levels first",
      );
    }
  }

  /**
   * Applies a source-restriction edit and removes the character's choices
   * from the newly disabled books in the same operation: every filled
   * selection whose chosen element is now restricted is cleared (its granted
   * subtree goes with it), and spells the character can no longer use are
   * dropped from the magic region. Class and multiclass picks are kept —
   * clearing one would delete every level in that class — and reported.
   */
  applySourceEdits(id: string, edits: RawEdit[]): SourceEditResult {
    const { state: before, document: original } = this.require(id);
    if (this.library === undefined) {
      this.applyRegionEdits(id, edits);
      return { removedSpellNames: [], removedSelections: [], keptSelections: [] };
    }
    const library = this.library;
    let document = parseDnd5e(applyRawEdits(original.raw, edits));
    let state = this.remap(document, before, id);
    const removedSpells = new Set<string>();
    const removed = new Map<string, NamedSelection>();
    const note = (elementId: string): NamedSelection => {
      const element = library.byId.get(elementId);
      const entry = { name: element?.identity.name ?? elementId, type: element?.identity.type ?? "" };
      removed.set(`${entry.type}\u0000${entry.name}`, entry);
      if (entry.type === "Spell") removedSpells.add(entry.name);
      return entry;
    };
    // Spells keep their established rule (also out of the character's ruleset);
    // every other choice is removed only for a disabled book.
    const disallowed = (elementId: string): boolean => {
      const element = library.byId.get(elementId);
      if (element === undefined) return false;
      return element.identity.type === "Spell"
        ? !isContentAllowedForCharacter(state, library, element)
        : isSourceRestricted(state, library, element.identity.source);
    };
    const restrictedRules = (): SelectionRule[] =>
      filledSelectionRules(state).filter((rule) => rule.selectedElementIds.some(disallowed));
    for (;;) {
      // Tree order: a parent choice clears before the choices it granted.
      const rule = restrictedRules().find((candidate) => !KEPT_SELECTION_TYPES.has(candidate.type));
      if (rule === undefined) break;
      for (const elementId of rule.selectedElementIds) note(elementId);
      const plan = planSelectionEdits(document, state, library, rule, null);
      document = parseDnd5e(applyRawEdits(document.raw, plan));
      state = this.remap(document, state, id);
    }
    const removals: RawEdit[] = [];
    const walk = (node: Dnd5eNode): void => {
      const spellId = getAttr(node, "id") ?? "";
      if (library.byId.get(spellId)?.identity.type === "Spell" && disallowed(spellId)
        && (node.name === "spell" || getAttr(node, "type") === "Spell")) {
        note(spellId);
        removals.push({ start: node.start, end: node.end, replacement: "" });
        return;
      }
      for (const nested of childElements(node)) walk(nested);
    };
    walk(document.root.node);
    document = parseDnd5e(applyRawEdits(document.raw, removals));
    state = this.remap(document, state, id);
    const settled = this.settleRegistrationRules(id, document, state, before);
    // Preparation-only removals also remove dormant serialized full-list entries.
    const final = this.reconcileMagicRegion(id, settled.document, settled.state);
    const kept = new Map<string, NamedSelection>();
    for (const rule of filledSelectionRules(final)) {
      if (!KEPT_SELECTION_TYPES.has(rule.type)) continue;
      for (const elementId of rule.selectedElementIds) {
        const element = library.byId.get(elementId);
        if (element === undefined || !isSourceRestricted(final, library, element.identity.source)) continue;
        kept.set(elementId, { name: element.identity.name, type: element.identity.type });
      }
    }
    const byName = (left: NamedSelection, right: NamedSelection): number =>
      left.name.localeCompare(right.name, "en", { sensitivity: "base" }) || left.type.localeCompare(right.type);
    return {
      removedSpellNames: [...removedSpells].sort(),
      removedSelections: [...removed.values()].sort(byName),
      keptSelections: [...kept.values()].sort(byName),
    };
  }

  /** Applies raw byte-range edits to the document and re-maps state. */
  applyRegionEdits(id: string, edits: RawEdit[]): CharacterState {
    const state = this.store.get(id);
    const document = this.documents.get(id);
    if (state === undefined || document === undefined) {
      throw engineError("not-found", `character '${id}' not found`);
    }
    const updated = parseDnd5e(applyRawEdits(document.raw, edits));
    const updatedState = this.remap(updated, state, id);
    this.store.set(updatedState);
    this.documents.set(id, updated);
    return updatedState;
  }

  /** Levels up the main class. */
  levelUp(id: string): CharacterState {
    return this.levelUpMode(id, { mode: "main" });
  }

  /** Adds a main level, creates a multiclass choice, or advances an existing multiclass. */
  levelUpMode(
    id: string,
    opts: { mode: "main" | "new-multiclass" | "multiclass"; classId?: string },
  ): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for leveling");
    }
    const multiclassId = opts.classId ?? "";
    const plan =
      opts.mode === "main"
        ? planLevelUpEdits(state, document, this.library)
        : opts.mode === "new-multiclass"
          ? planNewMulticlassEdits(state, document, this.library)
          : planLevelUpMulticlassEdits(state, document, this.library, multiclassId);
    const healEdits = planHealDegenerateRollsEdits(state, document, this.library, this.rng);
    return this.applyWithMagicReconcile(id, state, document, [...plan.edits, ...healEdits], (next) => {
      next.levelRegistrations = [...(state.levelRegistrations ?? []), plan.record];
    });
  }

  /**
   * Advances the main class repeatedly until the character stands at `level`.
   *
   * One call so the transport records a single undo step; a failure part-way
   * puts the pre-operation document back rather than storing a character that
   * is half-way up the ladder.
   */
  levelUpTo(id: string, opts: { level: number }): CharacterState {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for leveling");
    }
    const target = opts.level;
    if (!Number.isInteger(target)) {
      throw engineError("invalid-argument", "target level must be a whole number");
    }
    if (target > MAX_LEVEL) {
      throw engineError("invalid-argument", `target level ${target} is above the maximum character level of ${MAX_LEVEL}`);
    }
    if (target <= state.level) {
      throw engineError("invalid-argument", `target level ${target} must be above the current level ${state.level}`);
    }
    if (!buildProgression(state, this.library).hasMainClass) {
      throw engineError("conflict", "choose a class before levelling up to a target level");
    }
    return this.orPutBack(id, () => {
      for (let remaining = target - state.level; remaining > 0; remaining -= 1) {
        const before = this.require(id).state.level;
        this.levelUpMode(id, { mode: "main" });
        if (this.require(id).state.level <= before) {
          throw engineError("conflict", `levelling up stalled at level ${before}`);
        }
      }
      return this.require(id).state;
    });
  }

  /** Removes the last level (convenience form of delevel). */
  levelDown(id: string): CharacterDetail {
    return this.delevel(id, { mode: "last" }).character;
  }

  /** Removes a level and reports invalidated selections for re-picking. */
  delevel(id: string, opts: DelevelOptions): DelevelResult {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for leveling");
    }
    const target = resolveDelevelTarget(state, this.library, opts);
    if (target.totalLevel <= 1) throw engineError("invalid-argument", "cannot delevel below level 1");
    if (target.totalLevel < state.level) return this.delevelWithReplay(id, target);
    const plan = planDelevelEdits(state, document, this.library, { mode: "last" });
    const next = this.applyWithMagicReconcile(id, state, document, plan.edits, (mapped) => {
      mapped.levelRegistrations = plan.snapshot.levelRegistrations.slice(0, -1);
      mapped.delevelSnapshot = plan.snapshot;
    });
    return this.delevelResult(next, target, plan.requiredRepicks);
  }

  /**
   * Removes a level with levels above it: unwinds down to it, replays the rest
   * and puts back the choices and hit point rolls that survive. The document
   * only ever grows at its end, so this is the only way to reach an earlier
   * level — and it is what makes "lower this class" work while another class
   * holds the newest level.
   */
  private delevelWithReplay(id: string, target: LevelHistoryEntry): DelevelResult {
    const library = this.library!;
    const { state, document } = this.require(id);
    const snapshot: DelevelSnapshot = {
      documentRaw: document.raw,
      levelRegistrations: state.levelRegistrations,
      removedLevel: target.totalLevel,
      invalidatedWrappers: [],
    };
    const laterLevels = state.levelHistory.filter((entry) => entry.totalLevel > target.totalLevel);
    const choices = wrapperSnapshots(state);
    const rolls = state.hitPointRolls;
    const experience = state.experience;
    // A half-unwound character must never be stored.
    return this.orPutBack(id, () => {
      while (this.require(id).state.level >= target.totalLevel) this.popLastLevel(id);
      for (const level of laterLevels) this.replayLevel(id, level);
      const unrestored = restoreSelections(
        choices,
        library,
        () => this.getCharacter(id),
        (ruleIdentifier, selectionId) => {
          this.setSelection(id, ruleIdentifier, selectionId);
        },
      );
      this.restoreHitPointRolls(id, rolls);
      // The removed level's threshold minus the level-up increment: experience
      // is capped only when it was high enough to have earned the level back.
      const capped = Math.max(0, xpForLevel(target.totalLevel) - 50);
      if (experience > capped) this.updateDetails(id, { experience: capped });
      const next = this.require(id).state;
      next.delevelSnapshot = snapshot;
      this.store.set(next);
      return this.delevelResult(next, target, repickRules(next, unrestored));
    });
  }

  /** Takes back the newest level, dropping its registration record with it. */
  private popLastLevel(id: string): void {
    const { state, document } = this.require(id);
    const plan = planDelevelEdits(state, document, this.library!, { mode: "last" });
    this.applyWithMagicReconcile(id, state, document, plan.edits, (mapped) => {
      mapped.levelRegistrations = plan.snapshot.levelRegistrations.slice(0, -1);
      mapped.delevelSnapshot = null;
    });
  }

  /** Adds back one level of the history, in the form it was originally taken. */
  private replayLevel(id: string, level: LevelHistoryEntry): void {
    if (level.isPending) {
      this.levelUpMode(id, { mode: "new-multiclass" });
      return;
    }
    if (!level.isMulticlass) {
      this.levelUpMode(id, { mode: "main" });
      return;
    }
    if (!level.isClassStart) {
      this.levelUpMode(id, { mode: "multiclass", classId: level.classId });
      return;
    }
    this.levelUpMode(id, { mode: "new-multiclass" });
    const rule = pendingSelectionRules(this.getCharacter(id)).find((candidate) => candidate.type === "Multiclass");
    if (rule === undefined) {
      throw engineError("conflict", `the multiclass choice for level ${level.totalLevel} was not created`);
    }
    this.setSelection(id, rule.identifier, level.classId);
  }

  /** Puts back the pre-rolled hit points a replayed class start re-rolled. */
  private restoreHitPointRolls(id: string, rolls: Record<string, number[]>): void {
    for (const [classId, values] of Object.entries(rolls)) {
      values.forEach((value, index) => {
        if (this.require(id).state.hitPointRolls[classId]?.[index] === value) return;
        try {
          this.setHitPointRoll(id, { classId, classLevel: index + 1, value });
        } catch {
          // The class no longer reaches that level, or the roll is not editable.
        }
      });
    }
  }

  private delevelResult(
    state: CharacterState,
    removed: LevelHistoryEntry,
    requiredRepicks: SelectionRule[],
  ): DelevelResult {
    const library = this.library!;
    return {
      character: buildCharacterDetail(state, library),
      progression: buildProgression(state, library),
      removedLevel: {
        ...removed,
        className:
          library.byId.get(removed.classId)?.identity.name ??
          classElementForMulticlass(library, removed.classId)?.identity.name ??
          "",
      },
      requiredRepicks,
      canUndo: true,
    };
  }

  /** Restores the character to its pre-delevel state (undo response shape). */
  undoDelevel(id: string): DelevelResult {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for leveling");
    }
    const edits = planUndoDelevelEdits(state, document);
    const snapshot = state.delevelSnapshot!;
    const next = this.applyWithMagicReconcile(id, state, document, edits, (mapped) => {
      mapped.levelRegistrations = snapshot.levelRegistrations;
      mapped.delevelSnapshot = null;
    });
    return {
      character: buildCharacterDetail(next, this.library),
      progression: buildProgression(next, this.library),
      removedLevel: null,
      requiredRepicks: [],
      canUndo: false,
    };
  }

  /** Replaces the pre-rolled hit point value of (class, classLevel). */
  setHitPointRoll(id: string, opts: SetHitPointRollOptions): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for hit point rolls");
    }
    const edits = planSetHitPointRollEdits(state, document, this.library, opts.classId, opts.classLevel, opts.value);
    return this.applyPlan(id, state, document, edits);
  }

  /** The derived progression view of the character. */
  getProgression(id: string): Progression {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for progression");
    }
    return buildProgression(state, this.library);
  }

  /** Starts multiclassing into the variant at the current total level. */
  startMulticlass(id: string, multiclassId: string): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for multiclassing");
    }
    if (state.level > 1 && !state.levelHistory.at(-1)?.isPending) {
      // Converting an already-added class level must remove its feature and
      // selection nodes too. Build every intermediate document locally so a
      // rejected target leaves the character unchanged.
      const removal = planDelevelEdits(state, document, this.library, { mode: "last" });
      const removed = parseDnd5e(applyRawEdits(document.raw, removal.edits));
      const lowered = this.remap(removed, state, id);
      lowered.levelRegistrations = state.levelRegistrations.slice(0, -1);
      const pending = planNewMulticlassEdits(lowered, removed, this.library);
      const pendingDocument = parseDnd5e(applyRawEdits(removed.raw, pending.edits));
      const pendingState = this.remap(pendingDocument, lowered, id);
      pendingState.levelRegistrations = [...lowered.levelRegistrations, pending.record];
      const start = planStartMulticlassEdits(pendingState, pendingDocument, this.library, multiclassId, this.rng);
      const updated = parseDnd5e(applyRawEdits(pendingDocument.raw, start.edits));
      const next = this.remap(updated, pendingState, id);
      next.levelRegistrations = [...lowered.levelRegistrations, start.record];
      return this.reconcileMagicRegion(id, updated, next);
    }
    const plan = planStartMulticlassEdits(state, document, this.library, multiclassId, this.rng);
    // The plan rewrites whichever level wrapper is currently last, so that
    // level's registration record is replaced rather than added to — the level
    // belongs to the new class now, and two records for one level leave the
    // history and the records disagreeing about what the newest level is.
    const records = state.levelRegistrations ?? [];
    const previous = records[records.length - 1];
    return this.applyWithMagicReconcile(id, state, document, plan.edits, (next) => {
      if (previous === undefined || previous.totalLevel !== plan.record.totalLevel) {
        next.levelRegistrations = [...records, plan.record];
        return;
      }
      const addedElementIds = [...previous.addedElementIds, ...plan.record.addedElementIds].filter(
        (elementId, index, ids) => ids.indexOf(elementId) === index,
      );
      next.levelRegistrations = [...records.slice(0, -1), { ...plan.record, addedElementIds }];
    });
  }

  /** Enables/disables an optional rule (registers/unregisters its Option element). */
  setCharacterOption(id: string, opts: SetCharacterOptionOptions): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for options");
    }
    const option = this.library.byId.get(opts.optionId);
    if (!option || option.identity.type !== "Option") {
      throw engineError("not-found", `option '${opts.optionId}' not found`);
    }
    const has = state.options.has(opts.optionId);
    if (opts.enabled === has) return state;
    const edits = planOptionEdits(state, document, opts.optionId, option.identity.name, opts.enabled);
    return this.applyWithRuleReconcile(id, state, document, edits);
  }

  /** The computed "attunement:max" statistic (base 3, raised by content stat rules). */
  private attunementMax(state: CharacterState, library: ElementLibrary): number {
    return computeStatistics(state, library)["attunement:max"] ?? 3;
  }

  /** The inventory DTO, its attunement ceiling sourced from computed statistics. */
  private inventoryDto(state: CharacterState, library: ElementLibrary): InventoryDto {
    return buildInventoryDto(state, library, this.attunementMax(state, library));
  }

  /** The inventory DTO (pinned shape). */
  getInventory(id: string): InventoryDto {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    return this.inventoryDto(state, this.library);
  }

  /** Adds an item (auto-adorned and auto-equipped per the item rules). */
  addItem(id: string, options: AddItemOptions): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const plan = planAddItemEdits(state, document, this.library, options);
    const edits = [...plan.edits];
    if (plan.equippedLocation !== null) {
      edits.push(
        ...planAutoAttackInsertEdits(state, document, this.library, {
          identifier: plan.identifier,
          itemId: plan.baseId,
          adorners: plan.adornerId !== null ? [plan.adornerId] : [],
        }),
      );
    }
    const next = this.applyInventoryPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library);
  }

  /**
   * Removes `amount` units of an item (the whole stack when omitted). A partial
   * amount only lowers the stored amount, so the record keeps its equip state,
   * registrations and attack row; removing the whole stack drops the record
   * and its automatic attack row.
   */
  removeItem(id: string, identifier: string, amount?: number): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const item = state.items.find((i) => i.identifier === identifier);
    if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
    const removeAmount = amount ?? item.amount;
    if (!Number.isInteger(removeAmount) || removeAmount < 1 || removeAmount > item.amount) {
      throw engineError("invalid-argument", `invalid remove amount '${amount}'`);
    }
    const edits =
      removeAmount < item.amount
        ? planSetItemAmountEdits(document, identifier, item.amount - removeAmount)
        : [...planRemoveItemEdits(state, document, this.library, identifier), ...planItemAttackRemovalEdits(document, identifier)];
    const next = this.applyInventoryPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library);
  }

  /** Sets a stored record's amount (a positive integer; registrations do not change). */
  setItemAmount(id: string, identifier: string, amount: number): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const item = state.items.find((i) => i.identifier === identifier);
    if (!item) throw engineError("not-found", `inventory item '${identifier}' not found`);
    if (item.amount === amount) return this.inventoryDto(state, this.library);
    const edits = planSetItemAmountEdits(document, identifier, amount);
    const next = this.applyInventoryPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library);
  }

  /** Equips/unequips an item at a location key ("none" unequips). */
  equipItem(id: string, identifier: string, location: string): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const edits = [...planEquipItemEdits(state, document, this.library, identifier, location)];
    if (location !== "none") {
      const item = state.items.find((i) => i.identifier === identifier);
      if (item) {
        edits.push(...planAutoAttackInsertEdits(state, document, this.library, item));
      }
    }
    const next = this.applyInventoryPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library);
  }

  /** Assigns/clears an item's storage container ("" or null carries it on the character again). */
  setItemStorage(id: string, identifier: string, storage: string | null, amount?: number): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const edits = planSetItemStorageEdits(state, document, this.library, identifier, storage, amount);
    const next = this.applyInventoryPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library);
  }

  /** Attunes/un-attunes an item (bounded by the computed attunement:max). */
  attuneItem(id: string, identifier: string, attuned: boolean): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const maxAttunedItemCount = this.attunementMax(state, this.library);
    const edits = planAttuneItemEdits(state, document, this.library, identifier, attuned, maxAttunedItemCount);
    const next = this.applyInventoryPlan(id, state, document, edits);
    return buildInventoryDto(next, this.library, maxAttunedItemCount);
  }

  /** Replaces the character's coinage. */
  setCoins(id: string, coins: Coinage): InventoryDto {
    const { state, document } = this.require(id);
    const edits = planSetCoinsEdits(document, coins);
    const next = this.applyPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library!);
  }

  /**
   * Extracts one unit of an item's contents (packs) into new inventory items,
   * crediting the pack's extra gold and fixed items and appending the selected
   * candidate for each choice (`selections` maps a choice label to an item id).
   */
  extractItem(
    id: string,
    identifier: string,
    selections?: Readonly<Record<string, string>>,
    options?: ExtractItemOptions,
  ): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const plan = planExtractItemEdits(state, document, this.library, identifier, selections, options);
    // Wear the unpacked armor the way adding it would: body armor, then a
    // shield, each only into a location that is still free. Every equip is
    // planned against the document the previous step produced (two sum
    // rewrites in one batch would overlap), and nothing is stored in between.
    let current = parseDnd5e(applyRawEdits(document.raw, plan.edits));
    let currentState = this.remap(current, state, id);
    for (const { identifier: record, location } of extractedArmorToWear(this.library, plan.added)) {
      if (!isEquipLocationFree(currentState, location)) continue;
      const equipEdits = planEquipItemEdits(currentState, current, this.library, record, location);
      current = parseDnd5e(applyRawEdits(current.raw, equipEdits));
      currentState = this.remap(current, currentState, id);
    }
    // One whole-document edit hands the combined result to the shared
    // inventory path against the pre-extraction state, so the sweep, rule
    // settle and magic reconcile run once and the store sees one change (one
    // undo step), exactly as for a single add.
    const combined = { start: 0, end: document.raw.length, replacement: current.raw };
    const next = this.applyInventoryPlan(id, state, document, [combined]);
    return this.inventoryDto(next, this.library);
  }

  /**
   * Sets whether a record prints an item card (`card`) and whether its
   * description goes into the inventory notes (`sidebar`). Presentation only:
   * registrations, equip and attunement state never change.
   */
  setItemPresentation(id: string, request: { identifier: string } & ItemPresentation): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const edits = planSetItemPresentationEdits(document, state, request.identifier, {
      ...(request.card === undefined ? {} : { card: request.card }),
      ...(request.sidebar === undefined ? {} : { sidebar: request.sidebar }),
    });
    const next = edits.length === 0 ? state : this.applyPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library);
  }

  /**
   * Sets a record's own name and notes. Presentation only: the record keeps its
   * element, its rules and its registrations. The record's automatic attack row
   * follows the new name unless the player typed a row name by hand; an
   * explicit row name stays exactly as it was.
   */
  setItemDetails(id: string, identifier: string, details: ItemDetails): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const edits = planSetItemDetailsEdits(document, state, identifier, details);
    if (edits.length === 0) return this.inventoryDto(state, this.library);
    const row = state.attacks.find((candidate) => candidate.kind === "weapon" && candidate.identifier === identifier);
    const previousName = row === undefined
      ? undefined
      : buildAttacksDto(state, this.library).find((candidate) => candidate.id === row.id)?.generated?.name;
    let current = parseDnd5e(applyRawEdits(document.raw, edits));
    let next = this.remap(current, state, id);
    if (row !== undefined && (row.name === "" || row.name === previousName)) {
      // The stored row name was the generated one, so it follows the record's name.
      const renamed = next.attacks.find((candidate) => candidate.id === row.id);
      if (renamed !== undefined) {
        renamed.name = "";
        const rowEdits = planRewriteAttackEdits(next, current, this.library, renamed);
        current = parseDnd5e(applyRawEdits(current.raw, rowEdits));
        next = this.remap(current, next, id);
      }
    }
    const combined = { start: 0, end: document.raw.length, replacement: current.raw };
    return this.inventoryDto(this.applyInventoryPlan(id, state, document, [combined]), this.library);
  }

  /**
   * Brings the records of an edited custom item up to date, in one stored step.
   * The old definition's registrations are stripped and registered again from
   * the new one (equipped and attuned state are untouched), the names the file
   * stores beside the element id follow the new name, and an automatic attack
   * row that still carries the old generated name takes the new one.
   */
  private refreshItemRecords(id: string, elementId: string, previousName: string): void {
    const { state, document } = this.require(id);
    const library = this.library;
    if (library === undefined) return;
    const element = library.byId.get(elementId);
    if (element === undefined) return;
    let current = document;
    let next = state;
    const apply = (edits: RawEdit[]): void => {
      if (edits.length === 0) return;
      current = parseDnd5e(applyRawEdits(current.raw, edits));
      next = this.remap(current, next, id);
    };
    apply(planItemRegistrationSweep(current, next, library, new Set([elementId])).edits);
    apply(planItemNameSyncEdits(current, next, elementId, element.identity.name));
    const named = next.attacks.filter((row) => {
      if (row.kind !== "weapon") return false;
      const record = next.items.find((item) => item.identifier === row.identifier);
      return record !== undefined && record.adorners.includes(elementId) && (row.name === "" || row.name === previousName);
    });
    for (const row of named) {
      row.name = "";
      apply(planRewriteAttackEdits(next, current, library, row));
    }
    const combined = { start: 0, end: document.raw.length, replacement: current.raw };
    this.applyInventoryPlan(id, state, document, [combined]);
  }

  /** Applies one item-card choice to every carried record (see `planSetItemCardsEdits`). */
  setItemCards(id: string, request: { policy: ItemCardsPolicy }): InventoryDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    const edits = planSetItemCardsEdits(document, state, this.library, request.policy);
    const next = edits.length === 0 ? state : this.applyPlan(id, state, document, edits);
    return this.inventoryDto(next, this.library);
  }

  /** The base-item options of a magic item (weapon/armor setter targets). */
  getItemBaseOptions(id: string, itemId: string): ItemBaseOptionsDto {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for inventory");
    }
    return itemBaseOptions(this.library, itemId, state);
  }

  /** The attacks DTO: automatic weapon rows plus manual/calculated/spell rows. */
  getAttacks(id: string): AttackDto[] {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for attacks");
    }
    this.ensureMagicCasterIds(state);
    return buildAttacksDto(state, this.library);
  }

  // ---- magic --------------------------------------------------------------

  private magicStatistics(state: CharacterState): Record<string, number> {
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for spellcasting");
    }
    return computeStatistics(state, this.library) as unknown as Record<string, number>;
  }

  private ensureMagicCasterIds(state: CharacterState): void {
    for (const caster of state.magic?.casters ?? []) {
      if (!state.magicCasterIds.has(caster.name)) {
        state.magicCasterIds.set(caster.name, randomUuid());
      }
    }
    // Additional spells project their own block whenever no class list carries
    // them, which likewise has no caster name to key an id by.
    if (this.library === undefined) return;
    if (additionalSpellPool(state, this.library).length > 0 && !state.magicCasterIds.has(GRANTED_CASTER_KEY)) {
      state.magicCasterIds.set(GRANTED_CASTER_KEY, randomUuid());
    }
    // Feature casters (Magic Initiate and friends) exist without a `<magic>`
    // region, so their ids are seeded outside the block above. Generated
    // "Additional ... Spell" proxies are additional spells, not features.
    for (const caster of featureSpellCasters(state, this.library)) {
      if (isGeneratedSpellProxyId(caster.elementId)) continue;
      if (!state.magicCasterIds.has(caster.key)) {
        state.magicCasterIds.set(caster.key, randomUuid());
      }
    }
  }

  /** Brings the magic region's lines for a custom spell up to date after it was renamed or re-levelled. */
  private refreshSpellEntries(id: string, spellId: string): void {
    const { state, document } = this.require(id);
    if (this.library === undefined) return;
    const edits = planRefreshSpellEntries(document, state, this.library, spellId);
    if (edits.length > 0) this.applyWithMagicReconcile(id, state, document, edits);
  }

  /**
   * Takes back every pick of this spell made through a spell selection rule, so
   * deleting a custom spell never leaves a rule registered to an element that no
   * longer exists.
   */
  private clearSpellPicks(id: string, spellId: string): void {
    for (let guard = 0; guard < 50; guard++) {
      const { state } = this.require(id);
      // Rule identifiers are minted on demand; asking for the pending rules mints every one.
      pendingSelectionRules(state);
      let found: string | undefined;
      const walk = (nodes: readonly RegisteredElement[], path: readonly number[]): void => {
        nodes.forEach((node, index) => {
          const here = [...path, index];
          if (found === undefined && node.requiredLevel !== undefined && node.type === "Spell" && node.registered === spellId) {
            found = state.selectionRuleIds.get(here.join("."));
          }
          if (found === undefined) walk(node.children, here);
        });
      };
      walk(state.elements, []);
      if (found === undefined) return;
      this.clearSelection(id, found);
    }
  }

  /** The spellcasting DTO (casters in document order). */
  getSpellcasting(id: string): SpellcasterDto[] {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for spellcasting");
    }
    this.ensureMagicCasterIds(state);
    return buildSpellcastingDto(state, this.library, this.magicStatistics(state), state.magicCasterIds);
  }

  /** Toggles a spell's prepared flag (plans the raw edit, re-maps, returns the DTO). */
  setPrepared(id: string, casterId: string, request: { spellId: string; prepared: boolean }): SpellcasterDto[] {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for spellcasting");
    }
    if (request.spellId === undefined || request.spellId === null) {
      throw engineError("invalid-argument", "The SpellId field is required.");
    }
    const plan = planSetPrepared(document, state, this.library, casterId, request.spellId, request.prepared);
    const next = this.applyPlan(id, state, document, plan.edits);
    this.ensureMagicCasterIds(next);
    return buildSpellcastingDto(next, this.library, this.magicStatistics(next), next.magicCasterIds);
  }

  /**
   * Sets this character's own name and note for a spell (see `spell-aliases.ts`).
   * The aliases live in the builder block of the file; the magic region and the
   * stored attack rows are re-derived afterwards so a spell attack row prints the
   * new name in an export as well as on screen.
   */
  setSpellAlias(id: string, spellId: string, request: { name?: string; note?: string }): SpellcasterDto[] {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for spellcasting");
    }
    if (spellInfo(this.library, spellId) === null) {
      throw engineError("not-found", `spell '${spellId}' not found`);
    }
    const read = readSpellAliasBlock(document);
    // Rewriting a block that cannot be read would destroy whatever it still says.
    if (read.unreadable) throw engineError("conflict", "the spell alias block is not valid JSON; it was not changed");
    const current = read.aliases[spellId] ?? { name: "", note: "" };
    const name = request.name === undefined ? current.name : request.name.replace(/\s+/g, " ").trim();
    const note = request.note === undefined ? current.note : request.note.trim();
    if (name.length > MAX_ALIAS_NAME) {
      throw engineError("invalid-argument", `The name is at most ${MAX_ALIAS_NAME} characters.`);
    }
    if (note.length > MAX_ALIAS_NOTE) {
      throw engineError("invalid-argument", `The note is at most ${MAX_ALIAS_NOTE} characters.`);
    }
    const stored: Record<string, unknown> = { ...read.stored };
    if (name === "" && note === "") delete stored[spellId];
    else stored[spellId] = { name, note };
    const edits = planSpellAliasEdits(document, stored);
    const next = edits.length === 0 ? state : this.applyWithMagicReconcile(id, state, document, edits);
    this.ensureMagicCasterIds(next);
    return buildSpellcastingDto(next, this.library, this.magicStatistics(next), next.magicCasterIds);
  }

  /** Everything the character can roll and use at the table, as data (see `play/play-sheet.ts`). */
  getPlaySheet(id: string): PlaySheetDto {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for the play sheet");
    }
    const library = this.library;
    this.ensureMagicCasterIds(state);
    const magicStatistics = this.magicStatistics(state);
    return buildPlaySheet({
      state,
      library,
      statistics: computeStatistics(state, library) as unknown as Record<string, number>,
      rulesetMode: getRulesetMode(state, library).mode,
      initiativeAdvantageSources: initiativeAdvantageSources(state, library).map((source) => source.name),
      attackRolls: buildAttackRolls(state, library),
      spellcasters: buildSpellcastingDto(state, library, magicStatistics, state.magicCasterIds),
      spellOptions: buildMagicAttackOptions(state, library, magicStatistics, state.magicCasterIds).spells,
      inventory: this.inventoryDto(state, library),
      resources: this.resources.view(state),
      progression: buildProgression(state, library),
    });
  }

  /**
   * Applies the document-held costs of one play action: item amounts and
   * tracker uses. Every cost is checked before anything is written, so the
   * action is paid for in full or not at all. Slot and hit-die costs are
   * client-held play state and are skipped.
   */
  applyPlayCosts(id: string, request: ApplyPlayCostsRequest): ApplyPlayCostsResult {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for play costs");
    }
    const costs = Array.isArray(request?.costs) ? request.costs : [];
    const itemSpend = new Map<string, number>();
    const trackerSpend = new Map<string, number>();
    for (const cost of costs) {
      if (cost.kind !== "item" && cost.kind !== "ammunition" && cost.kind !== "tracker") continue;
      if (!Number.isInteger(cost.amount) || cost.amount < 1) {
        throw engineError("invalid-argument", `invalid cost amount '${cost.amount}'`);
      }
      if (cost.kind === "tracker") trackerSpend.set(cost.trackerId, (trackerSpend.get(cost.trackerId) ?? 0) + cost.amount);
      else itemSpend.set(cost.identifier, (itemSpend.get(cost.identifier) ?? 0) + cost.amount);
    }
    for (const [identifier, amount] of itemSpend) {
      const item = state.items.find((entry) => entry.identifier === identifier);
      if (item === undefined) throw engineError("not-found", `inventory item '${identifier}' not found`);
      if (item.amount < amount) throw engineError("conflict", `Only ${item.amount} of ${item.name} left.`);
    }
    const trackers = trackerSpend.size === 0 ? [] : this.resources.view(state).trackers;
    for (const [trackerId, amount] of trackerSpend) {
      const tracker = trackers.find((entry) => entry.id === trackerId);
      if (tracker === undefined) throw engineError("not-found", `tracker '${trackerId}' not found`);
      if (tracker.remaining < amount) throw engineError("conflict", `No uses of ${tracker.label} left.`);
    }
    for (const [identifier, amount] of itemSpend) {
      const item = this.require(id).state.items.find((entry) => entry.identifier === identifier)!;
      // Only the last unit removes the record (and with it a weapon's attack row).
      if (item.amount > amount) this.setItemAmount(id, identifier, item.amount - amount);
      else this.removeItem(id, identifier);
    }
    for (const [trackerId, amount] of trackerSpend) {
      const tracker = trackers.find((entry) => entry.id === trackerId)!;
      this.resources.setUsed(id, { trackerId, used: tracker.used + amount });
    }
    return { actionId: String(request?.actionId ?? ""), applied: itemSpend.size + trackerSpend.size };
  }

  /** The character's trackers (what is spent of each) and the switches that gate custom modifiers. */
  getResources(id: string): ResourcesDto {
    return this.resources.get(id);
  }

  setTrackerUsed(id: string, request: { trackerId: string; used: number }): ResourcesDto {
    return this.resources.setUsed(id, request);
  }

  /** Tracks a tracker or stops tracking it; what is spent is kept. */
  setTrackerTracked(id: string, request: { trackerId: string; tracked: boolean }): ResourcesDto {
    return this.resources.setTracked(id, request);
  }

  setResourceSwitch(id: string, request: { name: string; on: boolean }): ResourcesDto {
    const result = this.resources.setSwitch(id, request);
    // A grant gated on the switch registers or leaves with it, like any rule whose
    // requirements just flipped. Nothing is rewritten when no rule names the switch.
    const { state, document } = this.require(id);
    const settled = this.settleRegistrationRules(id, document, state, state);
    if (settled.document === document) return result;
    this.reconcileMagicRegion(id, settled.document, settled.state);
    return this.resources.get(id);
  }

  /** A short rest refills short-rest trackers; a long rest also refills long rest, dawn and day ones. */
  restCharacter(id: string, request: { kind: "short" | "long" }): ResourcesDto {
    return this.resources.rest(id, request);
  }

  saveManualTracker(id: string, request: { tracker: TrackerDef }): ResourcesDto {
    return this.resources.saveManual(id, request);
  }

  deleteManualTracker(id: string, request: { trackerId: string }): ResourcesDto {
    return this.resources.deleteManual(id, request);
  }

  /** The spell-browse DTO for a Spell rule. */
  getSpellBrowse(id: string, ruleId: string): SpellBrowseDto {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for spellcasting");
    }
    return buildSpellBrowseDto(state, this.library, ruleId);
  }

  /** Grants a spell into `<magic><additional>` (matching fixture serialization). */
  addGrantedSpell(id: string, request: { spellId: string; caster?: string | null }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for spellcasting");
    }
    const existing = state.magic?.additional.some((spell) => spell.id === request.spellId) ?? false;
    if (existing) {
      throw engineError("conflict", `Spell '${request.spellId}' is already granted.`);
    }
    // The grant names the caster that casts it; the entry's source carries the name
    // (see `grantCasterOf`), so the file stays a plain `<additional>` entry.
    const caster = request.caster === undefined || request.caster === null || request.caster === "" ? null : request.caster;
    if (caster !== null && !(state.magic?.casters ?? []).some((block) => block.name === caster)) {
      throw engineError("invalid-argument", `This character has no '${caster}' spellcasting to cast the spell with.`);
    }
    const info = spellInfo(this.library, request.spellId);
    const source = info === null || caster === null ? null : dmGrantSource(info.name, caster);
    const plan = planAddAdditionalSpell(document, state, this.library, request.spellId, source);
    return this.applyPlan(id, state, document, plan.edits);
  }

  /** Removes a granted spell from `<magic><additional>` (DM-grant source only). */
  removeGrantedSpell(id: string, request: { spellId: string }): CharacterState {
    const { state, document } = this.require(id);
    const plan = planRemoveAdditionalSpell(document, state, request.spellId);
    return this.applyPlan(id, state, document, plan.edits);
  }

  /** The companion projection; null when the character has no companion. */
  getCompanion(id: string): CompanionDto | null {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for companions");
    }
    return buildCompanionDto(state, this.library, this.magicStatistics(state));
  }

  /** Renames the companion (trimmed; empty reverts to the default name). */
  setCompanionName(id: string, request: { name: string }): CompanionDto {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for companions");
    }
    const plan = planSetCompanionName(document, state, this.library, request.name);
    const next = this.applyPlan(id, state, document, plan.edits, (updated) => {
      updated.companion.name = plan.name;
    });
    return buildCompanionDto(next, this.library, this.magicStatistics(next))!;
  }

  // ---- DM grants + appearance -------------------------------------------------

  /** Grants a feat element into the character's registrations. */
  addGrantedFeat(id: string, request: { featId: string }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for grants");
    }
    const edits = planGrantedFeatEdits(document, state, this.library, request.featId, "add");
    return this.applyWithRuleReconcile(id, state, document, edits);
  }

  /** Removes a granted feat element. */
  removeGrantedFeat(id: string, request: { featId: string }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for grants");
    }
    const edits = planGrantedFeatEdits(document, state, this.library, request.featId, "remove");
    return this.applyWithRuleReconcile(id, state, document, edits);
  }

  /** Grants ability-score elements (all-or-nothing). */
  addGrantedAbilityScore(id: string, request: { abilityElementIds: string[] }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for grants");
    }
    const edits = planGrantedAbilityScoreEdits(document, state, this.library, request.abilityElementIds, "add");
    return this.applyWithRuleReconcile(id, state, document, edits);
  }

  /** Removes a granted ability-score element. */
  removeGrantedAbilityScore(id: string, request: { abilityElementId: string }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for grants");
    }
    const edits = planGrantedAbilityScoreEdits(document, state, this.library, [request.abilityElementId], "remove");
    return this.applyWithRuleReconcile(id, state, document, edits);
  }

  /**
   * Grants any feature-type element (a book's, a homebrew collection's, or the
   * character's own pack) at the top level. `addGrantedFeat` and
   * `addGrantedAbilityScore` are the same operation with a narrower type check.
   */
  addGrantedElement(id: string, request: { elementId: string }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for grants");
    }
    const edits = planGrantedElementEdits(document, state, this.library, request.elementId, "add");
    return this.applyWithRuleReconcile(id, state, document, edits);
  }

  /** Removes a granted feature element. */
  removeGrantedElement(id: string, request: { elementId: string }): CharacterState {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for grants");
    }
    const edits = planGrantedElementEdits(document, state, this.library, request.elementId, "remove");
    return this.applyWithRuleReconcile(id, state, document, edits);
  }

  // ---- custom content -----------------------------------------------------------

  /** The ids of the characters currently loaded. */
  characterIds(): string[] {
    return [...this.documents.keys()];
  }

  /** The character's own pack: its drafts and what the engine knows of each. */
  getCustomContent(id: string): CustomContentDto {
    return this.custom.list(id);
  }

  /** Creates or updates a custom draft: stored in the file, compiled, installed and granted. */
  saveCustomDraft(
    id: string,
    request: { draft: unknown; grant?: boolean; amount?: number; notes?: string; caster?: string },
  ): { entry: CustomDraftEntryDto; diagnostics: CustomDiagnosticDto[] } {
    return this.custom.save(id, request);
  }

  /** Removes a custom draft: ungrants it, drops its stored copy and its installed element. */
  deleteCustomDraft(id: string, request: { draftId: string }): void {
    const declared = this.require(id).state.resources.declared;
    this.custom.remove(id, request);
    this.resources.forgetOwner(id, request.draftId, declared);
  }

  /**
   * What the character holds that resolves to nothing: rules of its custom and
   * homebrew elements that name content no loaded pack defines, and DM-granted
   * spells the library lacks. Book elements are not checked; a bundled subset may
   * leave out content its books mention, and that is not the player's to fix.
   */
  getMissingGrants(id: string): MissingGrantDto[] {
    const { state } = this.require(id);
    const library = this.library;
    if (library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for custom content");
    }
    const held: ParsedElement[] = [];
    const seen = new Set<string>();
    for (const entry of state.sum.elements) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      const element = library.byId.get(entry.id);
      if (element !== undefined && contentOrigin(library, entry.id) !== "book") held.push(element);
    }
    const out: MissingGrantDto[] = missingGrantDiagnostics(library, held).map((finding) => ({
      elementId: finding.elementId ?? "",
      elementName: finding.elementName ?? "",
      missingId: finding.missingId ?? "",
      missingType: finding.missingType ?? null,
      message: finding.message,
    }));
    for (const spell of state.magic?.additional ?? []) {
      if (spellInfo(library, spell.id) !== null || library.byId.has(spell.id)) continue;
      out.push({
        elementId: "",
        elementName: spell.name,
        missingId: spell.id,
        missingType: "Spell",
        message: `${spell.name} (${spell.id}) was granted to the character, but no loaded content defines it`,
      });
    }
    return out;
  }

  /** A draft in the shape the client's homebrew store keeps, for copying into a collection. */
  promoteCustomDraft(id: string, request: { draftId: string; source: string }): PromotedCustomElementDto {
    return this.custom.promote(id, request);
  }

  /** The choices a proposed draft would change the identity of, and the picks under them. */
  getChoiceIdentityImpact(id: string, request: { draft: unknown }): ChoiceIdentityReportDto {
    return this.custom.impact(id, request);
  }

  /** The picks losing a pack element's choice identity would clear, from the element's two draft versions. */
  getPackChoiceImpact(request: { before: unknown; after: unknown }): ChoiceIdentityReportDto {
    return this.custom.packImpact(request);
  }

  /**
   * What an item draft would give this character, without saving it. The draft
   * is added to a scratch copy of the character, wielded and attuned, and its
   * weapon row read back, so the numbers are the ones the real add would print.
   * The scratch copy is discarded before this returns.
   */
  previewCustomItem(id: string, request: { draft: unknown }): CustomItemPreviewDto {
    const { document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for custom content");
    }
    const draft = readCustomEntry(request.draft);
    compileCustomElement(draft);
    if (!isCustomItemDraft(draft) || draft.template !== "weapon") return { attack: null };
    const scratchId = `${id}::item-preview`;
    const scratch = new CharacterService(undefined, this.library, { rng: this.rng });
    try {
      scratch.importCharacterXml(scratchId, document.raw);
      // A stored copy of this item is replaced, not edited, so the preview is of a fresh record.
      if (scratch.getCustomContent(scratchId).entries.some((entry) => entry.elementId === draft.id)) {
        scratch.deleteCustomDraft(scratchId, { draftId: draft.id });
      }
      scratch.saveCustomDraft(scratchId, { draft });
      const record = scratch.getCharacter(scratchId).items.find((item) => item.adorners.includes(draft.id));
      if (record === undefined) return { attack: null };
      if (draft.attunement === true) {
        // Attunement slots are the character's to run out of; the preview makes room for the item.
        for (const other of scratch.getInventory(scratchId).items) {
          if (other.isAttuned && other.identifier !== record.identifier) scratch.attuneItem(scratchId, other.identifier, false);
        }
        scratch.attuneItem(scratchId, record.identifier, true);
      }
      const row = scratch.getCharacter(scratchId).attacks.find((attack) => attack.identifier === record.identifier);
      const attack = row === undefined ? undefined : scratch.getAttacks(scratchId).find((entry) => entry.id === row.id);
      return {
        attack:
          attack === undefined
            ? null
            : { name: attack.name, range: attack.range, bonus: attack.bonus, damage: attack.damage, description: attack.description },
      };
    } finally {
      scratch.deleteCharacter(scratchId);
    }
  }

  /**
   * What a spell draft would give this character, without saving it. The draft
   * is saved to a scratch copy of the character, granted to `caster`, and its
   * row read back from the attack options, so the numbers are the ones the real
   * save would print. The scratch copy is discarded before this returns.
   */
  previewCustomSpell(id: string, request: { draft: unknown; caster?: string }): CustomSpellPreviewDto {
    const { document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for custom content");
    }
    const draft = readCustomEntry(request.draft);
    compileCustomElement(draft);
    if (!isCustomSpellDraft(draft)) return { attack: null };
    const scratchId = `${id}::spell-preview`;
    const scratch = new CharacterService(undefined, this.library, { rng: this.rng });
    try {
      scratch.importCharacterXml(scratchId, document.raw);
      // A stored copy of this spell is replaced, not edited, so the preview is of a fresh grant.
      if (scratch.getCustomContent(scratchId).entries.some((entry) => entry.elementId === draft.id)) {
        scratch.deleteCustomDraft(scratchId, { draftId: draft.id });
      }
      const caster = request.caster === undefined || request.caster === "" ? undefined : request.caster;
      scratch.saveCustomDraft(scratchId, { draft, ...(caster === undefined ? {} : { caster }) });
      const option = (scratch.getAttackOptions(scratchId).spells as MagicAttackSpellOptionDto[]).find(
        (candidate) => candidate.spellId === draft.id,
      );
      return {
        attack:
          option === undefined
            ? null
            : { casterName: option.casterName, bonus: option.bonus, damage: option.damage, range: option.range, warning: option.warning },
      };
    } finally {
      scratch.deleteCharacter(scratchId);
    }
  }

  /** The DM grants list (granted spells, feats, ability scores and other features). */
  getDmGrants(id: string): DmGrantsDto {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for grants");
    }
    return buildDmGrantsDto(state, this.library);
  }

  /** The seeded appearance suggestions (int32 seed; null for defaults). */
  getAppearanceSuggestions(id: string, seed: number | null | undefined): AppearanceSuggestionsDto {
    const { state } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for appearance suggestions");
    }
    return buildAppearanceSuggestions(state, this.library, seed);
  }

  /** The attack options DTO (ability list; casters/spells land with spellcasting). */
  getAttackOptions(id: string): AttackOptionsDto {
    const { state } = this.require(id);
    const base = buildAttackOptionsDto();
    if (this.library === undefined) return base;
    base.unarmed = buildUnarmedPreview(state, this.library);
    base.weapons = weaponsWithoutRows(state, this.library);
    const statistics = computeStatistics(state, this.library);
    // The magic rows carry per-caster session identifiers; assign them here
    // too so a fresh import projects UUIDs before getSpellcasting ever runs.
    this.ensureMagicCasterIds(state);
    const magic = buildMagicAttackOptions(
      state,
      this.library,
      statistics as unknown as Record<string, number>,
      state.magicCasterIds,
    );
    return { ...base, casters: magic.casters, spells: magic.spells };
  }

  /** Creates a weapon, unarmed, manual, calculated, or linked spell attack row. */
  createAttack(id: string, body: Record<string, unknown>): AttackDto[] {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for attacks");
    }
    if (
      body.mode !== "manual" &&
      body.mode !== "calculated" &&
      body.mode !== "spell" &&
      body.mode !== "unarmed" &&
      body.mode !== "weapon"
    ) {
      throw engineError("invalid-argument", `Unsupported attack mode '${String(body.mode)}'.`);
    }
    let row;
    if (body.mode === "weapon") {
      // An owned weapon that has never been equipped has no automatic row.
      // The duplicate guard matches the equip path's, so the two cannot
      // disagree about whether a row already exists for the item.
      const identifier = String(body.identifier ?? "");
      const item = state.items.find((candidate) => candidate.identifier === identifier);
      if (item === undefined) throw engineError("not-found", `item '${identifier}' not found`);
      const base = elementById(this.library, item.itemId);
      if (base === undefined || base.identity.type !== "Weapon") {
        throw engineError("invalid-argument", "Only a weapon can be added as an attack.");
      }
      if (state.attacks.some((candidate) => candidate.identifier === item.identifier)) {
        throw engineError("conflict", "This weapon already has an attack row.");
      }
      row = newWeaponAttackRow(state, this.library, item);
    } else if (body.mode === "unarmed") {
      // One unarmed strike row per character: the automatic Martial Arts row
      // uses the same test, so a hand-added row cannot double it either.
      if (hasUnarmedStrikeRow(state)) {
        throw engineError("conflict", "You already have an Unarmed Strike attack.");
      }
      row = newUnarmedAttackRow(String(body.damageDice ?? ""));
      row.name = String(body.name ?? "");
      row.range = String(body.range ?? "");
      row.description = String(body.description ?? "");
    } else if (body.mode === "spell") {
      this.ensureMagicCasterIds(state);
      const options = buildMagicAttackOptions(
        state,
        this.library,
        computeStatistics(state, this.library) as unknown as Record<string, number>,
        state.magicCasterIds,
      );
      const option = options.spells.find(
        (candidate) =>
          candidate.casterIdentifier === String(body.casterIdentifier ?? "") &&
          candidate.spellId === String(body.spellId ?? ""),
      );
      if (option === undefined) {
        throw engineError("invalid-argument", "Choose a known attack spell.");
      }
      row = newSpellAttackRow(body, option);
    } else {
      const name = body.name;
      if (name === undefined || String(name).trim() === "") {
        throw engineError("invalid-argument", "Attack name is required.");
      }
      row = body.mode === "manual" ? newManualAttackRow(body) : newCalculatedAttackRow(body);
    }
    const edits = planInsertAttackEdits(state, document, this.library, row, false);
    const next = this.applyPlan(id, state, document, edits);
    return buildAttacksDto(next, this.library);
  }

  /** Partially updates an attack row (display fields, ability override, calculation). */
  updateAttack(id: string, attackId: string, body: Record<string, unknown>): AttackDto[] {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for attacks");
    }
    const row = state.attacks.find((a) => a.id === attackId);
    if (!row) throw engineError("not-found", `attack '${attackId}' not found`);
    const updated: typeof row = {
      ...row,
      calculation: row.calculation === null ? null : { ...row.calculation },
      spell: row.spell === undefined
        ? undefined
        : { ...row.spell, overriddenFields: [...row.spell.overriddenFields] },
    };
    if (row.kind === "spell" && updated.spell !== undefined) {
      const resetFields = new Set(
        Array.isArray(body.resetFields)
          ? body.resetFields.map((field) => String(field))
          : [],
      );
      const fields = [
        ["name", "name"],
        ["range", "range"],
        ["bonus", "attack"],
        ["damage", "damage"],
        ["description", "description"],
      ] as const;
      for (const [requestField, stateField] of fields) {
        const shouldReset = resetFields.has(requestField) || body[requestField] === null;
        if (shouldReset) {
          updated.spell.overriddenFields = updated.spell.overriddenFields.filter(
            (field) => field !== requestField,
          );
        } else if (body[requestField] !== undefined) {
          updated[stateField] = String(body[requestField]);
          if (!updated.spell.overriddenFields.includes(requestField)) {
            updated.spell.overriddenFields.push(requestField);
          }
        }
      }
    } else if (row.kind === "weapon" || row.kind === "unarmed") {
      const hasField = (field: string): boolean => Object.prototype.hasOwnProperty.call(body, field);
      const updateDisplayOverride = (requestField: "name" | "range" | "description"): void => {
        if (!hasField(requestField)) return;
        const value = body[requestField];
        // Nullable values are control data from the editor: clear the stored
        // override so the attack resolver supplies the current generated value.
        if (value === null || value === undefined) {
          updated[requestField] = "";
        } else {
          updated[requestField] = String(value);
        }
      };
      updateDisplayOverride("name");
      updateDisplayOverride("range");
      updateDisplayOverride("description");
      // A weapon's bonus and damage are regenerated on every pass, so a typed
      // value is kept only by marking it explicitly; null (or resetFields)
      // drops the mark and the resolver supplies the generated value again.
      // Unarmed bonus and damage are always derived and are not editable.
      if (row.kind === "weapon") {
        const resetFields = new Set(
          Array.isArray(body.resetFields) ? body.resetFields.map((field) => String(field)) : [],
        );
        const marked = new Set(row.overriddenFields ?? []);
        for (const [requestField, stateField] of [["bonus", "attack"], ["damage", "damage"]] as const) {
          const value = body[requestField];
          if (resetFields.has(requestField) || (hasField(requestField) && (value === null || value === undefined))) {
            marked.delete(requestField);
          } else if (hasField(requestField)) {
            updated[stateField] = String(value);
            marked.add(requestField);
          }
        }
        const overriddenFields = (["bonus", "damage"] as const).filter((field) => marked.has(field));
        if (overriddenFields.length > 0) updated.overriddenFields = overriddenFields;
        else delete updated.overriddenFields;
      }
      if (body.abilityMode !== undefined) {
        updated.abilityMode = String(body.abilityMode);
        if (String(body.abilityMode) === "default") updated.ability = "";
      }
      if (body.abilityName !== undefined) {
        updated.ability = String(body.abilityName);
        updated.abilityMode = "explicit";
      }
      // The unarmed damage die is stored on its own so the ability modifier
      // keeps recomputing; clearing it restores the content-derived die.
      if (row.kind === "unarmed" && hasField("damageDice")) {
        const dice = body.damageDice;
        updated.unarmed = { dice: dice === null || dice === undefined ? "" : String(dice) };
      }
    } else if (row.calculation !== null) {
      if (body.name !== undefined) updated.name = String(body.name);
      if (body.range !== undefined) updated.range = String(body.range);
      if (body.description !== undefined) updated.description = String(body.description);
      const calc = updated.calculation!;
      if (body.calculationSource !== undefined) calc.source = String(body.calculationSource);
      if (body.abilityName !== undefined) {
        calc.ability = String(body.abilityName);
        updated.ability = String(body.abilityName);
      }
      if (body.useProficiency !== undefined) calc.useProficiency = body.useProficiency === true;
      if (body.attackMiscBonus !== undefined) calc.attackMiscBonus = Number(body.attackMiscBonus);
      if (body.damageDice !== undefined) calc.damageDice = String(body.damageDice);
      if (body.addAbilityToDamage !== undefined) calc.addAbilityToDamage = body.addAbilityToDamage === true;
      if (body.damageMiscBonus !== undefined) calc.damageMiscBonus = Number(body.damageMiscBonus);
      if (body.damageType !== undefined) calc.damageType = String(body.damageType);
      if (body.casterIdentifier !== undefined) calc.casterIdentifier = String(body.casterIdentifier);
    } else {
      if (body.name !== undefined) updated.name = String(body.name);
      if (body.range !== undefined) updated.range = String(body.range);
      if (body.bonus !== undefined) updated.attack = String(body.bonus);
      if (body.damage !== undefined) updated.damage = String(body.damage);
      if (body.description !== undefined) updated.description = String(body.description);
    }
    const edits = planRewriteAttackEdits(state, document, this.library, updated);
    const next = this.applyPlan(id, state, document, edits);
    return buildAttacksDto(next, this.library);
  }

  /** Hides/shows an attack row (sheet positions renumber around hidden rows). */
  setAttackVisibility(id: string, attackId: string, isDisplayed: boolean): AttackDto[] {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for attacks");
    }
    const row = state.attacks.find((a) => a.id === attackId);
    if (!row) throw engineError("not-found", `attack '${attackId}' not found`);
    const updated = { ...row, displayed: isDisplayed };
    const edits = planRewriteAttackEdits(state, document, this.library, updated);
    const next = this.applyPlan(id, state, document, edits);
    return buildAttacksDto(next, this.library);
  }

  /** Moves an attack row up/down in the stored list (edge moves are no-ops). */
  moveAttack(id: string, attackId: string, direction: "up" | "down"): AttackDto[] {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for attacks");
    }
    const edits = planMoveAttackEdits(document, attackId, direction);
    const next = this.applyPlan(id, state, document, edits);
    return buildAttacksDto(next, this.library);
  }

  /** Deletes an attack row (an equipped weapon's automatic row is rejected). */
  deleteAttack(id: string, attackId: string): AttackDto[] {
    const { state, document } = this.require(id);
    if (this.library === undefined) {
      throw engineError("invalid-argument", "character service requires a content library for attacks");
    }
    const row = state.attacks.find((a) => a.id === attackId);
    if (!row) throw engineError("not-found", `attack '${attackId}' not found`);
    if (row.kind === "weapon") {
      const item = state.items.find((i) => i.identifier === row.identifier);
      if (item !== undefined && item.equipped) {
        throw engineError("conflict", "An automatic attack cannot be deleted while its weapon is equipped.");
      }
    }
    const edits = planRemoveAttackEdits(document, attackId);
    const next = this.applyPlan(id, state, document, edits);
    return buildAttacksDto(next, this.library);
  }
}
