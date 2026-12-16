/**
 * Which spellcasting row holds a DM grant. One spell id carries at most one
 * DM grant, and the projection places it on exactly one row: the class caster
 * the grant names, else the first class caster whose list already carries the
 * spell, else the "Additional Spells" block. Only that row is marked
 * `dmGrant`, so the Magic tab offers Remove there and nowhere else (a
 * Wizard's own spellbook Shield is not a grant because a Sorcerer was granted
 * the same spell).
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { ElementLibrary } from "../content/library.js";
import type { CharacterService } from "../character/service.js";
import { pendingSelectionRules } from "../selection/selection.js";
import { buildCharacter, freshService, ID, select, sharedLibrary } from "../testing/character-factory.js";
import { dmGrantSource } from "./granted-spells.js";
import { planAddAdditionalSpell, planRemoveAdditionalSpell } from "./planners.js";
import type { MagicAttackSpellOptionDto } from "./reconcile.js";

const SHIELD = "ID_PHB_SPELL_SHIELD";
const MAGIC_MISSILE = "ID_PHB_SPELL_MAGIC_MISSILE";
const BURNING_HANDS = "ID_PHB_SPELL_BURNING_HANDS";
/** On neither the Wizard nor the Sorcerer list. */
const CURE_WOUNDS = "ID_PHB_SPELL_CURE_WOUNDS";
const BLESS = "ID_PHB_SPELL_BLESS";
const DETECT_MAGIC = "ID_PHB_SPELL_DETECT_MAGIC";
const MULTICLASS_SORCERER = "ID_WOTC_PHB_MULTICLASS_SORCERER";
const MULTICLASS_CLERIC = "ID_WOTC_PHB_MULTICLASS_CLERIC";

let library: ElementLibrary;
beforeAll(async () => {
  library = await sharedLibrary();
}, 120_000);

function pickFirst(service: CharacterService, id: string, name: string, elementId: string): void {
  const rule = pendingSelectionRules(service.getCharacter(id)).find((candidate) => candidate.name === name);
  if (rule === undefined) throw new Error(`no pending rule named '${name}'`);
  service.setSelection(id, rule.identifier, elementId);
}

let counter = 0;
/**
 * Wizard 2 (2014) with `wizardSpell` in the spellbook, multiclassed into one
 * level of `multiclassId`, which learns `secondSpell` when given.
 */
function wizardMulticlass(
  multiclassId: string,
  wizardSpell: string,
  secondSpell?: { rule: string; spellId: string },
): { service: CharacterService; id: string } {
  const service = freshService(library);
  const id = `WizardMulticlass${counter++}`;
  service.createCharacter(id);
  service.setAbilities(id, { strength: 8, dexterity: 14, constitution: 14, intelligence: 16, wisdom: 14, charisma: 14 });
  select(service, id, "Race", ID.RACE_DWARF);
  select(service, id, "Sub Race", ID.SUB_RACE_HILL_DWARF);
  select(service, id, "Class", ID.CLASS_WIZARD);
  pickFirst(service, id, "Spellbook (Wizard)", wizardSpell);
  service.levelUp(id);
  service.setCharacterOption(id, { optionId: ID.OPTION_MULTICLASS, enabled: true });
  service.startMulticlass(id, multiclassId);
  service.levelUpMode(id, { mode: "multiclass", classId: multiclassId });
  if (secondSpell !== undefined) pickFirst(service, id, secondSpell.rule, secondSpell.spellId);
  return { service, id };
}

const wizardSorcerer = (wizardSpell: string, sorcererSpell: string) =>
  wizardMulticlass(MULTICLASS_SORCERER, wizardSpell, { rule: "Spell (Sorcerer)", spellId: sorcererSpell });

/** Every row carrying `spellId`, as `[caster name, dmGrant]`. */
function rowsOf(service: CharacterService, id: string, spellId: string): [string, boolean][] {
  return service
    .getSpellcasting(id)
    .flatMap((caster) =>
      caster.knownSpells
        .filter((spell) => spell.id === spellId)
        .map((spell): [string, boolean] => [caster.name, spell.dmGrant === true]),
    );
}

describe("the row that holds a DM grant", () => {
  it("is the caster the grant names, not the Wizard whose own spellbook has the spell", () => {
    const { service, id } = wizardSorcerer(SHIELD, BURNING_HANDS);
    service.addGrantedSpell(id, { spellId: SHIELD, caster: "Sorcerer" });
    expect(rowsOf(service, id, SHIELD)).toEqual([
      ["Wizard", false],
      ["Sorcerer", true],
    ]);
  });

  it("is the first class caster carrying an unnamed grant when both lists have it", () => {
    // Detect Magic is in the Wizard's spellbook and on the Cleric's full list.
    const { service, id } = wizardMulticlass(MULTICLASS_CLERIC, DETECT_MAGIC);
    service.addGrantedSpell(id, { spellId: DETECT_MAGIC });
    expect(rowsOf(service, id, DETECT_MAGIC)).toEqual([
      ["Wizard", true],
      ["Cleric", false],
    ]);
  });

  it("is the caster that carries an unnamed grant, even when it is not the first caster", () => {
    const { service, id } = wizardSorcerer(MAGIC_MISSILE, SHIELD);
    service.addGrantedSpell(id, { spellId: SHIELD });
    expect(rowsOf(service, id, SHIELD)).toEqual([["Sorcerer", true]]);
  });

  it("is the Additional Spells block for a grant no class list carries", () => {
    const { service, id } = wizardSorcerer(SHIELD, BURNING_HANDS);
    service.addGrantedSpell(id, { spellId: CURE_WOUNDS });
    expect(rowsOf(service, id, CURE_WOUNDS)).toEqual([["Additional Spells", true]]);
    // Nothing else on the character is a grant.
    const marked = service
      .getSpellcasting(id)
      .flatMap((caster) => caster.knownSpells.filter((spell) => spell.dmGrant === true).map((spell) => spell.id));
    expect(marked).toEqual([CURE_WOUNDS]);
  });

  it("is gone once the grant is removed", () => {
    const { service, id } = wizardSorcerer(SHIELD, BURNING_HANDS);
    service.addGrantedSpell(id, { spellId: SHIELD, caster: "Sorcerer" });
    service.removeGrantedSpell(id, { spellId: SHIELD });
    expect(rowsOf(service, id, SHIELD)).toEqual([["Wizard", false]]);
  });
});

describe("the attack options of a DM grant", () => {
  const optionsFor = (service: CharacterService, id: string, spellId: string): MagicAttackSpellOptionDto[] =>
    (service.getAttackOptions(id).spells as MagicAttackSpellOptionDto[]).filter((option) => option.spellId === spellId);

  it("come from the caster the grant sits on, not the first caster", () => {
    // Only the Sorcerer knows Burning Hands, so an unnamed grant of it sits on
    // the Sorcerer row; the Wizard gains no row with its own bonus and DC.
    const { service, id } = wizardSorcerer(MAGIC_MISSILE, BURNING_HANDS);
    const before = optionsFor(service, id, BURNING_HANDS);
    expect(before.map((option) => option.casterName)).toEqual(["Sorcerer"]);
    service.addGrantedSpell(id, { spellId: BURNING_HANDS });
    expect(rowsOf(service, id, BURNING_HANDS)).toEqual([["Sorcerer", true]]);
    expect(optionsFor(service, id, BURNING_HANDS)).toEqual(before);
  });
});

describe("a DM grant filed as \"Additional {caster} Spell, {name}\"", () => {
  it("is marked, listed and removable like any other", () => {
    const { service, id } = wizardSorcerer(SHIELD, BURNING_HANDS);
    service.applyRegionEdits(
      id,
      planAddAdditionalSpell(
        service.documentOf(id),
        service.getCharacter(id),
        library,
        CURE_WOUNDS,
        "Additional Wizard Spell, Cure Wounds",
      ).edits,
    );
    expect(rowsOf(service, id, CURE_WOUNDS)).toEqual([["Additional Spells", true]]);
    expect(service.getDmGrants(id)).toEqual([expect.objectContaining({ kind: "spell", id: CURE_WOUNDS })]);
    service.removeGrantedSpell(id, { spellId: CURE_WOUNDS });
    expect(rowsOf(service, id, CURE_WOUNDS)).toEqual([]);
    expect(service.exportCharacterXml(id)).not.toContain("Additional Wizard Spell, Cure Wounds");
  });
});

describe("removing a DM grant from a file that also carries a feature grant of the spell", () => {
  /** A Fighter whose `<additional>` lists a feature's Bless before the DM's Bless, as an import can. */
  function fighterWithBothBlesses(): { service: CharacterService; id: string } {
    const built = buildCharacter(library, { id: `BothBlesses${counter++}`, classId: ID.CLASS_FIGHTER });
    const { service, id } = built;
    for (const source of ["Synthetic Blessing Feature", dmGrantSource("Bless", null)]) {
      service.applyRegionEdits(
        id,
        planAddAdditionalSpell(service.documentOf(id), service.getCharacter(id), library, BLESS, source).edits,
      );
    }
    return { service, id };
  }

  it("deletes the DM line and keeps the feature's", () => {
    const { service, id } = fighterWithBothBlesses();
    const state = service.getCharacter(id);
    expect(state.magic!.additional.map((spell) => spell.source)).toEqual([
      "Synthetic Blessing Feature",
      "Additional Spell, Bless",
    ]);
    service.applyRegionEdits(id, planRemoveAdditionalSpell(service.documentOf(id), state, BLESS).edits);
    expect(service.getCharacter(id).magic!.additional.map((spell) => spell.source)).toEqual([
      "Synthetic Blessing Feature",
    ]);
    expect(service.exportCharacterXml(id)).toContain('source="Synthetic Blessing Feature"');
    expect(service.exportCharacterXml(id)).not.toContain("Additional Spell, Bless");
  });

  it("keeps the block while the feature's line remains, then refuses a second removal", () => {
    const { service, id } = fighterWithBothBlesses();
    service.removeGrantedSpell(id, { spellId: BLESS });
    expect(service.exportCharacterXml(id)).toMatch(/<additional>[\s\S]*Synthetic Blessing Feature[\s\S]*<\/additional>/);
    expect(() => service.removeGrantedSpell(id, { spellId: BLESS })).toThrow(/is not granted/i);
  });
});
