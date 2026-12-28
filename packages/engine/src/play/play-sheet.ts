/**
 * The Play sheet: every roll and usable action of a character, as data.
 *
 * A pure projection of what the engine already computes (statistics, attack
 * rows, spellcasting, inventory, resources, progression). It decides what each
 * action costs, which dice it rolls with which modifiers, and what the result
 * does; the client only evaluates the dice and keeps the fast-changing state.
 */

import type {
  PlayActionSpec,
  PlayAmmunitionOption,
  PlayCasterDto,
  PlayContribution,
  PlayDiceTerm,
  PlayEffect,
  PlayHitDieDto,
  PlaySheetDto,
  PlaySkillSpec,
  PlaySlotDto,
  PlaySlotPool,
  ResourcesDto,
  RollSpec,
  SpellcasterDto,
} from "@forge-cb/api";
import type { AttackRoll, AttackRollRow } from "../attacks/attacks.js";
import { attackRollFromText, parseDamageText } from "../attacks/attacks.js";
import type { CharacterState } from "../character/state.js";
import { elementById, type ElementLibrary } from "../content/library.js";
import type { InventoryDto } from "../inventory/inventory.js";
import { spellRollRows, type MagicAttackSpellOptionDto } from "../magic/reconcile.js";
import { AT_WILL_USAGE } from "../magic/feature-casters.js";
import type { Progression } from "../progression/progression.js";
import { PLAY_CONDITIONS, exhaustionD20Penalty } from "./conditions.js";
import { itemUse } from "./item-effects.js";
import {
  parseFreeCasts,
  parseSpellDartCount,
  parseSpellHealing,
  parseSpellPlainDamage,
  parseSpellRider,
  parseSpellTempHp,
  parseSpellUpcast,
} from "./spell-healing.js";

export interface PlaySheetInput {
  state: CharacterState;
  library: ElementLibrary;
  statistics: Readonly<Record<string, number>>;
  rulesetMode: string;
  initiativeAdvantageSources: readonly string[];
  attackRolls: readonly AttackRollRow[];
  spellcasters: readonly SpellcasterDto[];
  spellOptions: readonly MagicAttackSpellOptionDto[];
  inventory: InventoryDto;
  resources: ResourcesDto;
  progression: Progression;
}

const ABILITIES = [
  { key: "strength", name: "Strength" },
  { key: "dexterity", name: "Dexterity" },
  { key: "constitution", name: "Constitution" },
  { key: "intelligence", name: "Intelligence" },
  { key: "wisdom", name: "Wisdom" },
  { key: "charisma", name: "Charisma" },
] as const;

type AbilityKey = (typeof ABILITIES)[number]["key"];

const SKILLS: ReadonlyArray<{ name: string; ability: AbilityKey }> = [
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

const abilityName = (key: AbilityKey): string => ABILITIES.find((entry) => entry.key === key)!.name;

const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Drops zero parts (after the first, which names the roll's ability). */
function contributionsOf(parts: PlayContribution[]): PlayContribution[] {
  return parts.filter((part, index) => index === 0 || part.value !== 0);
}

const total = (parts: readonly PlayContribution[]): number => parts.reduce((sum, part) => sum + part.value, 0);

function d20Spec(
  id: string,
  label: string,
  kind: RollSpec["kind"],
  parts: PlayContribution[],
  advantageSources: readonly string[] = [],
): RollSpec {
  const contributions = contributionsOf(parts);
  return {
    id,
    label,
    kind,
    toHit: { modifier: total(contributions), contributions },
    dice: [],
    text: "",
    save: null,
    advantage: advantageSources.length > 0 ? "advantage" : null,
    advantageSources: [...advantageSources],
    notes: [],
    count: 1,
  };
}

function diceTerms(damage: AttackRoll["damage"], source: string): PlayDiceTerm[] {
  return damage.map((term) => ({
    dice: term.dice,
    bonus: term.bonus,
    type: term.type,
    contributions: term.bonus === 0 ? [] : [{ label: source, value: term.bonus }],
  }));
}

/** An attack row's roll as a spec: the d20 (or the save it forces) and its damage dice. */
function attackSpec(id: string, label: string, kind: RollSpec["kind"], roll: AttackRoll, notes: string[]): RollSpec {
  return {
    id,
    label,
    kind,
    toHit: roll.toHit === null
      ? null
      : { modifier: roll.toHit.modifier, contributions: roll.toHit.contributions.map((entry) => ({ ...entry })) },
    dice: diceTerms(roll.damage, "Damage bonus"),
    text: roll.text,
    save: roll.save === null ? null : { ...roll.save },
    advantage: null,
    advantageSources: [],
    notes,
    count: roll.count,
  };
}

function modifierOf(input: PlaySheetInput, key: AbilityKey): number {
  const score = input.statistics[`${key}:score`] ?? input.state.abilities[key];
  return input.statistics[`${key}:modifier`] ?? Math.floor((score - 10) / 2);
}

function abilitySpecs(input: PlaySheetInput): { abilities: RollSpec[]; saves: RollSpec[] } {
  const values = input.statistics;
  const abilities: RollSpec[] = [];
  const saves: RollSpec[] = [];
  for (const { key, name } of ABILITIES) {
    const modifier = modifierOf(input, key);
    abilities.push(d20Spec(`check:${key}`, name, "check", [{ label: name, value: modifier }]));
    saves.push(
      d20Spec(`save:${key}`, `${name} save`, "save", [
        { label: name, value: modifier },
        { label: "Proficiency", value: values[`${key}:save:proficiency`] ?? 0 },
        { label: "Bonuses", value: (values[`${key}:save`] ?? 0) + (values[`${key}:save:misc`] ?? 0) },
      ]),
    );
  }
  return { abilities, saves };
}

function skillSpecs(input: PlaySheetInput): PlaySkillSpec[] {
  const values = input.statistics;
  const proficiencyBonus = values["proficiency"] ?? 0;
  return SKILLS.map((skill) => {
    const key = skill.name.toLowerCase();
    const proficiency = values[`${key}:proficiency`] ?? 0;
    const spec = d20Spec(`skill:${slug(skill.name)}`, skill.name, "skill", [
      { label: abilityName(skill.ability), value: modifierOf(input, skill.ability) },
      { label: "Proficiency", value: proficiency },
      { label: "Bonuses", value: (values[key] ?? 0) + (values[`${key}:misc`] ?? 0) },
    ]);
    return {
      ...spec,
      ability: abilityName(skill.ability),
      proficient: proficiency !== 0,
      expertise: proficiencyBonus > 0 && proficiency >= proficiencyBonus * 2,
    };
  });
}

function hitDiceOf(progression: Progression): PlayHitDieDto[] {
  const byDie = new Map<string, number>();
  for (const entry of progression.classes) {
    if (entry.classId.startsWith("ID_INTERNAL_MULTICLASS")) continue;
    if (entry.hitDie === "") continue;
    byDie.set(entry.hitDie, (byDie.get(entry.hitDie) ?? 0) + entry.level);
  }
  return [...byDie.entries()].map(([die, max]) => ({ die, max }));
}

/** Pact Magic blocks, by caster name: their slots are a pool of their own. */
function pactCasterNames(state: CharacterState): Set<string> {
  return new Set(
    (state.magic?.casters ?? [])
      .filter((block) => block.source.toUpperCase().includes("PACT_MAGIC"))
      .map((block) => block.name),
  );
}

/**
 * The slot pools. Multiclass casters each carry the combined table, so the
 * shared pool is the largest count any of them reports at each level; Pact
 * Magic keeps its own slots, which return on a short rest.
 */
function slotsOf(input: PlaySheetInput, pact: ReadonlySet<string>): PlaySlotDto[] {
  const pools: Record<PlaySlotPool, number[]> = { spell: Array<number>(9).fill(0), pact: Array<number>(9).fill(0) };
  for (const caster of input.spellcasters) {
    const pool = pools[pact.has(caster.name) ? "pact" : "spell"];
    caster.slotsPerLevel.forEach((count, index) => {
      if (index < 9 && count > (pool[index] ?? 0)) pool[index] = count;
    });
  }
  const out: PlaySlotDto[] = [];
  for (const pool of ["spell", "pact"] as const) {
    pools[pool].forEach((max, index) => {
      if (max > 0) out.push({ pool, level: index + 1, max, recharge: pool === "pact" ? "short" : "long" });
    });
  }
  return out;
}

/** The spell point pool of the casters that spend points in place of slots. */
function spellPointsOf(input: PlaySheetInput): { max: number } | null {
  const max = input.spellcasters.reduce(
    (sum, caster) => sum + (caster.resource.mode === "spellPoints" ? caster.resource.maximumPoints : 0),
    0,
  );
  return max > 0 ? { max } : null;
}

function attackActions(input: PlaySheetInput): PlayActionSpec[] {
  const ammunition: PlayAmmunitionOption[] = input.inventory.items
    .filter((item) => (item.category ?? "").toLowerCase() === "ammunition")
    .map((item) => ({ identifier: item.identifier, name: item.name, amount: item.amount }));
  const out: PlayActionSpec[] = [];
  for (const row of input.attackRolls) {
    // A spell row repeats a spell the Spells list already offers, with its slot.
    if (row.kind === "spell") continue;
    const readable = row.roll.toHit !== null || row.roll.save !== null || row.roll.damage.length > 0;
    out.push({
      id: `attack:${row.id}`,
      label: row.name === "" ? "Attack" : row.name,
      kind: "attack",
      sourceId: row.id,
      elementId: input.inventory.items.find((item) => item.identifier === row.identifier)?.displayElementId ?? null,
      sustained: false,
      detail: row.range,
      costs: [],
      rolls: [attackSpec(`attack:${row.id}:roll`, row.name, "attack", row.roll, [])],
      effects: [],
      mapped: readable && row.roll.text === "",
      notes: row.isDisplayed ? [] : ["Hidden on the sheet."],
      options: row.roll.usesAmmunition && ammunition.length > 0 ? { ammunition } : {},
    });
  }
  return out;
}

/**
 * Whether a spell lasts beyond the moment it is cast. Read from its duration:
 * anything but an instantaneous (or unstated) one is cast once and then used.
 */
export function isSustained(duration: string): boolean {
  const text = duration.trim().toLowerCase();
  // A spell that lingers for a round (a bolt that marks its target, a ward
  // until the next turn) is still used once, when it is cast.
  return text !== "" && !text.startsWith("instantaneous") && !/^(1|one) round\b/.test(text);
}

const setterOf = (library: ElementLibrary, id: string, name: string): string | undefined => {
  const value = library.byId.get(id)?.setters.find((setter) => setter.name === name)?.value.trim();
  return value === undefined || value === "" ? undefined : value;
};

function spellActions(input: PlaySheetInput, slots: readonly PlaySlotDto[]): PlayActionSpec[] {
  const out: PlayActionSpec[] = [];
  const seen = new Set<string>();
  for (const caster of input.spellcasters) {
    const usesPoints = caster.resource.mode === "spellPoints";
    for (const spell of caster.knownSpells) {
      const ready = spell.level === 0 ||
        caster.kind === "feature" ||
        !caster.requiresPreparation ||
        spell.isPrepared ||
        spell.isAlwaysPrepared;
      if (!ready) continue;
      const id = `spell:${caster.identifier}:${spell.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const label = spell.alias?.name || spell.name;
      const notes: string[] = [];
      const rolls: RollSpec[] = [];
      const selfEffects: PlayEffect[] = [];
      const element = input.library.byId.get(spell.id);
      const upcast = parseSpellUpcast(element?.descriptionXml);
      const declaredScaling = setterOf(input.library, spell.id, "spell slot scaling");
      const option = input.spellOptions.find(
        (candidate) => candidate.spellId === spell.id && candidate.casterName === caster.name,
      );
      let mapped = true;
      if (option !== undefined) {
        const roll = attackRollFromText(
          option.bonus,
          option.damage,
          option.computation?.attackBonusContributions ?? null,
          option.beamCount,
        );
        const optionSpec = attackSpec(`${id}:roll`, label, roll.toHit === null ? "damage" : "spell-attack", roll, []);
        if (optionSpec.save !== null && element !== undefined) {
          const { save } = spellRollRows(element, input.state.level, spell.level);
          if (save?.halfOnSuccess === true) optionSpec.save = { ...optionSpec.save, halfOnSuccess: true };
        }
        rolls.push(optionSpec);
        if (roll.text !== "") mapped = false;
        // What a higher slot adds is applied when it is known; otherwise the
        // spell's own note about it stays on the row.
        if (declaredScaling === undefined && upcast.dice === "" && upcast.count === 0 && option.warning) notes.push(option.warning);
      }
      // Healing: stated by a setter on a spell made in the builder, read from the
      // description of a book spell.
      const declaredHealing = setterOf(input.library, spell.id, "spell healing");
      const declaredTerms = declaredHealing === undefined ? null : parseDamageText(declaredHealing);
      const proseHealing = declaredTerms === null && option === undefined
        ? parseSpellHealing(input.library.byId.get(spell.id)?.descriptionXml)
        : null;
      const healingTerms = declaredTerms !== null && declaredTerms.length > 0
        ? declaredTerms
        : proseHealing === null
          ? null
          : [{ dice: proseHealing.dice, bonus: proseHealing.flat, type: "healing" }];
      if (healingTerms !== null) {
        const addsModifier = declaredTerms !== null
          ? setterOf(input.library, spell.id, "spell modifier") === "true"
          : proseHealing?.addsModifier === true;
        const ability = ABILITIES.find((entry) => entry.name.toLowerCase() === caster.ability.toLowerCase());
        const modifier = addsModifier && ability !== undefined ? modifierOf(input, ability.key) : 0;
        rolls.push({
          id: `${id}:heal`,
          label,
          kind: "heal",
          toHit: null,
          dice: healingTerms.map((term, index) => {
            const contributions: PlayContribution[] = [];
            if (term.bonus !== 0) contributions.push({ label: spell.name, value: term.bonus });
            if (index === 0 && modifier !== 0) contributions.push({ label: caster.ability, value: modifier });
            return { dice: term.dice, bonus: total(contributions), type: "healing", contributions };
          }),
          text: "",
          save: null,
          advantage: null,
          advantageSources: [],
          notes: [],
          count: 1,
        });
      }
      // A spell with no attack, save or healing may still state dice outright:
      // damage that needs no roll to land, or temporary hit points.
      if (rolls.length === 0) {
        const description = input.library.byId.get(spell.id)?.descriptionXml;
        const temporary = parseSpellTempHp(description);
        const plain = temporary === null ? parseSpellPlainDamage(description) : null;
        const stated = temporary ?? plain;
        if (stated !== null) {
          const rollId = `${id}:${temporary !== null ? "temp" : "damage"}`;
          rolls.push({
            id: rollId,
            label,
            kind: temporary !== null ? "heal" : "damage",
            toHit: null,
            dice: [{
              dice: stated.dice,
              bonus: stated.bonus,
              type: stated.type,
              contributions: stated.bonus === 0 ? [] : [{ label: spell.name, value: stated.bonus }],
            }],
            text: "",
            save: null,
            advantage: null,
            advantageSources: [],
            notes: [],
            // Darts that always hit are each rolled.
            count: temporary !== null ? 1 : parseSpellDartCount(description),
          });
          // Only a spell cast on oneself is known to land on this character.
          if (temporary !== null && /^self\b/i.test(spell.range.trim())) selfEffects.push({ kind: "temp-hp", from: rollId });
          notes.push("Dice read from the spell text; the spell says how they apply.");
        }
      }
      // A cantrip or free spell with nothing to roll is not an action at the table.
      if (spell.level === 0 && rolls.length === 0) continue;
      // A feature that casts the spell at will without a slot (an invocation's
      // Mage Armor) has no count to track: that way of casting spends nothing.
      const atWill = spell.level > 0 && spell.usage === AT_WILL_USAGE;
      const freeCasts = spell.level === 0 || atWill ? null : parseFreeCasts(spell.usage);
      const rider = isSustained(spell.duration) && option === undefined ? parseSpellRider(element?.descriptionXml) : null;
      const pointLevels = usesPoints && spell.level > 0 && caster.resource.mode === "spellPoints"
        ? caster.resource.costs
            .filter((cost) => cost.spellLevel >= spell.level && cost.spellLevel <= Math.max(spell.level, caster.maxSpellLevel))
            .map((cost) => ({ level: cost.spellLevel, points: cost.points }))
        : [];
      const usable = spell.level === 0 || usesPoints
        ? []
        : slots
            // Any slot casts any spell the character knows, Pact Magic slots included.
            .filter((slot) => slot.level >= spell.level)
            .map((slot) => ({ pool: slot.pool, level: slot.level }));
      if (spell.usage && spell.usage !== AT_WILL_USAGE && freeCasts === null) notes.push(`Also castable without a slot: ${spell.usage}.`);
      if (spell.usageNote) notes.push(spell.usageNote);
      const perSlotLevel = declaredScaling ?? (proseHealing?.perSlotLevel || upcast.dice);
      const slotLevelStep = proseHealing?.perSlotLevel ? proseHealing.slotLevelStep : upcast.slotLevelStep;
      const castable = usable.length > 0 || pointLevels.length > 0 || freeCasts !== null || atWill;
      out.push({
        id,
        label,
        kind: "spell",
        sourceId: spell.id,
        elementId: spell.id,
        sustained: isSustained(spell.duration),
        detail: [spell.level === 0 ? "Cantrip" : `Level ${spell.level}`, caster.name, spell.range].filter((part) => part !== "").join(" · "),
        costs: [],
        rolls,
        effects: [...selfEffects, ...(spell.isConcentration ? [{ kind: "concentration" as const, label }] : [])],
        mapped,
        notes,
        options: {
          ...(spell.level > 0 ? { slots: usable, spellLevel: spell.level } : {}),
          ...(pointLevels.length > 0 ? { points: pointLevels } : {}),
          ...(freeCasts !== null ? { freeCasts } : {}),
          ...(atWill ? { atWill: true } : {}),
          ...(spell.isRitual && spell.level > 0 ? { ritual: true } : {}),
          ...(perSlotLevel && castable ? { perSlotLevel } : {}),
          ...(declaredScaling === undefined && slotLevelStep !== undefined && castable ? { slotLevelStep } : {}),
          ...(upcast.count > 0 && castable ? { perSlotCount: upcast.count } : {}),
          ...(rider !== null ? { rider } : {}),
        },
      });
    }
  }
  return out;
}

function itemActions(input: PlaySheetInput): PlayActionSpec[] {
  const out: PlayActionSpec[] = [];
  for (const item of input.inventory.items) {
    const element = elementById(input.library, item.displayElementId);
    const id = `item:${item.identifier}`;
    const use = itemUse(element, item.category, input.statistics, `${id}:roll`);
    if (use === null) continue;
    out.push({
      id,
      label: item.name,
      kind: "item",
      sourceId: item.identifier,
      elementId: item.displayElementId,
      sustained: false,
      detail: `×${item.amount}`,
      costs: use.consumes ? [{ kind: "item", identifier: item.identifier, amount: 1 }] : [],
      rolls: use.rolls.map((roll) => ({ ...roll, label: item.name })),
      effects: use.effects,
      mapped: use.mapped,
      notes: [],
      options: {},
    });
  }
  return out;
}

function featureActions(input: PlaySheetInput): PlayActionSpec[] {
  return input.resources.trackers
    .filter((tracker) => tracker.tracked && tracker.max > 0)
    .map((tracker) => ({
      id: `feature:${tracker.id}`,
      label: tracker.label,
      kind: "feature" as const,
      sourceId: tracker.id,
      elementId: tracker.sources.find((source) => source.elementId !== undefined)?.elementId ?? null,
      sustained: false,
      detail: [`${tracker.remaining} of ${tracker.max}`, tracker.rechargeLabel].filter((part) => part !== "").join(" · "),
      costs: [{ kind: "tracker" as const, trackerId: tracker.id, amount: 1 }],
      rolls: [],
      effects: [],
      mapped: true,
      notes: [],
      options: {},
    }));
}

function hitDieActions(input: PlaySheetInput, hitDice: readonly PlayHitDieDto[]): PlayActionSpec[] {
  const constitution = modifierOf(input, "constitution");
  return hitDice.map(({ die }) => {
    const id = `hit-die:${die}`;
    return {
      id,
      label: `Hit die (${die})`,
      kind: "hit-die" as const,
      sourceId: null,
      elementId: null,
      sustained: false,
      detail: "",
      costs: [{ kind: "hit-die" as const, die, amount: 1 }],
      rolls: [{
        id: `${id}:roll`,
        label: `Hit die (${die})`,
        kind: "hit-die" as const,
        toHit: null,
        dice: [{
          dice: `1${die}`,
          bonus: constitution,
          type: "healing",
          contributions: constitution === 0 ? [] : [{ label: "Constitution", value: constitution }],
        }],
        text: "",
        save: null,
        advantage: null,
        advantageSources: [],
        notes: [],
        count: 1,
      }],
      effects: [{ kind: "heal" as const, from: `${id}:roll` }],
      mapped: true,
      notes: [],
      options: {},
    };
  });
}

function restActions(): PlayActionSpec[] {
  return (["short", "long"] as const).map((rest) => ({
    id: `rest:${rest}`,
    label: rest === "short" ? "Short Rest" : "Long Rest",
    kind: "rest" as const,
    sourceId: null,
    elementId: null,
    sustained: false,
    detail: "",
    costs: [],
    rolls: [],
    effects: [{ kind: "rest" as const, rest }],
    mapped: true,
    notes: [],
    options: {},
  }));
}

export function buildPlaySheet(input: PlaySheetInput): PlaySheetDto {
  const values = input.statistics;
  const { abilities, saves } = abilitySpecs(input);
  const dexterity = modifierOf(input, "dexterity");
  const initiativeTotal = values["initiative"] ?? dexterity;
  const initiative = d20Spec(
    "initiative",
    "Initiative",
    "initiative",
    [
      { label: "Dexterity", value: dexterity },
      { label: "Bonuses", value: initiativeTotal - dexterity },
    ],
    input.initiativeAdvantageSources,
  );
  const deathSave: RollSpec = {
    id: "death-save",
    label: "Death save",
    kind: "death-save",
    toHit: { modifier: 0, contributions: [] },
    dice: [],
    text: "",
    save: { ability: "", dc: 10 },
    advantage: null,
    advantageSources: [],
    notes: [],
    count: 1,
  };
  const pact = pactCasterNames(input.state);
  const slots = slotsOf(input, pact);
  const hitDice = hitDiceOf(input.progression);
  const casters: PlayCasterDto[] = input.spellcasters.map((caster) => ({
    id: caster.identifier,
    name: caster.name,
    ability: caster.ability,
    attackModifier: caster.attackModifier,
    saveDc: caster.saveDc,
  }));
  return {
    rules: {
      mode: input.rulesetMode,
      exhaustionD20Penalty: exhaustionD20Penalty(input.rulesetMode),
      conditions: [...PLAY_CONDITIONS],
    },
    hp: { max: values["hp"] ?? 0 },
    hitDice,
    armorClass: values["ac"] ?? 10 + dexterity,
    speed: values["speed"] ?? 0,
    proficiency: values["proficiency"] ?? Math.floor((input.state.level + 7) / 4),
    initiative,
    abilities,
    saves,
    skills: skillSpecs(input),
    deathSave,
    casters,
    slots,
    spellPoints: spellPointsOf(input),
    actions: [
      ...attackActions(input),
      ...spellActions(input, slots),
      ...itemActions(input),
      ...featureActions(input),
      ...hitDieActions(input, hitDice),
      ...restActions(),
    ],
  };
}
