/**
 * Preparing spells on a full-list caster.
 *
 * A full-list caster (cleric, druid, paladin) can prepare any spell on its
 * class list, whether or not that spell is already an entry in the character's
 * `<spells>` section. A freshly built character has an empty `<spells />`, so
 * the first preparation has to create the entry rather than update one.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { ElementLibrary } from "../content/library.js";
import { pendingSelectionRules, selectionOptions } from "../selection/selection.js";
import { buildCharacter, buildPaladin3, buildWizard4, sharedLibrary } from "../testing/character-factory.js";

const BLESS = "ID_PHB_SPELL_BLESS";

let library: ElementLibrary;

beforeAll(async () => {
  library = await sharedLibrary();
}, 120_000);

describe("preparing spells on a full-list caster", () => {
  it("starts from an empty spells section", () => {
    const { service, id } = buildPaladin3(library, "EmptySpells");
    expect(service.getCharacter(id).magic?.casters[0]?.spells).toEqual([]);
    expect(service.getSpellcasting(id)[0]!.currentPreparedCount).toBe(0);
  });

  it("prepares a class-list spell that is not yet an entry", () => {
    const { service, id } = buildPaladin3(library, "PrepareNew");
    const caster = service.getSpellcasting(id)[0]!;

    const after = service.setPrepared(id, caster.identifier, { spellId: BLESS, prepared: true });

    expect(after[0]!.currentPreparedCount).toBe(1);
    const bless = after[0]!.knownSpells.find((spell) => spell.id === BLESS)!;
    expect(bless.isPrepared).toBe(true);
  });

  it("survives a re-read and writes a complete entry to the document", () => {
    const { service, id } = buildPaladin3(library, "PrepareWrite");
    const caster = service.getSpellcasting(id)[0]!;
    service.setPrepared(id, caster.identifier, { spellId: BLESS, prepared: true });

    expect(service.getSpellcasting(id)[0]!.currentPreparedCount).toBe(1);

    // The serialized entry carries its name and level, not empty attributes.
    const xml = service.exportCharacterXml(id);
    expect(xml).toContain(`<spell name="Bless" level="1" id="${BLESS}" prepared="true" />`);
  });

  it("round-trips the prepared spell through export and import", () => {
    const { service, id } = buildPaladin3(library, "PrepareRoundTrip");
    const caster = service.getSpellcasting(id)[0]!;
    service.setPrepared(id, caster.identifier, { spellId: BLESS, prepared: true });
    const exported = service.exportCharacterXml(id);

    const reader = buildPaladin3(library, "PrepareReader").service;
    reader.importCharacterXml(id, exported);
    expect(reader.exportCharacterXml(id)).toBe(exported);
    expect(reader.getSpellcasting(id)[0]!.currentPreparedCount).toBe(1);
  });

  it("unprepares the spell again", () => {
    const { service, id } = buildPaladin3(library, "Unprepare");
    const caster = service.getSpellcasting(id)[0]!;
    service.setPrepared(id, caster.identifier, { spellId: BLESS, prepared: true });

    const after = service.setPrepared(id, caster.identifier, { spellId: BLESS, prepared: false });
    expect(after[0]!.currentPreparedCount).toBe(0);
    expect(after[0]!.knownSpells.find((spell) => spell.id === BLESS)?.isPrepared).toBe(false);
  });

  it("still rejects a spell that is not on the class list", () => {
    const { service, id } = buildPaladin3(library, "RejectUnknown");
    const caster = service.getSpellcasting(id)[0]!;
    expect(() =>
      service.setPrepared(id, caster.identifier, { spellId: "ID_PHB_SPELL_FIREBALL", prepared: true }),
    ).toThrowError(expect.objectContaining({ code: "not-found" }));
  });
});

describe("prepared spells survive an unrelated selection change", () => {
  const CLERIC = "ID_WOTC_PHB_CLASS_CLERIC";
  const SPIRITUAL_WEAPON = "ID_PHB_SPELL_SPIRITUAL_WEAPON";

  /** Resolves the first pending rule that is not a spell pick to its first option. */
  const resolveUnrelated = (service: ReturnType<typeof buildCharacter>["service"], id: string): void => {
    const state = service.getCharacter(id);
    const rule = pendingSelectionRules(state).find((candidate) => candidate.type === "Proficiency");
    if (rule === undefined) throw new Error("no unrelated pending rule");
    const option = selectionOptions(state, library, rule)[0];
    if (option === undefined) throw new Error(`no option for ${rule.name}`);
    service.setSelection(id, rule.identifier, option.id);
  };

  it("keeps a cleric's prepared spell and leaves the document bytes alone", () => {
    const { service, id } = buildCharacter(library, { id: "ClericKeep", classId: CLERIC, levels: 1 });
    const caster = service.getSpellcasting(id)[0]!;
    service.setPrepared(id, caster.identifier, { spellId: BLESS, prepared: true });
    const before = service.exportCharacterXml(id);
    const magicOf = (xml: string): string => xml.slice(xml.indexOf("<magic"), xml.indexOf("</magic>"));

    resolveUnrelated(service, id);

    const after = service.getSpellcasting(id)[0]!;
    expect(after.knownSpells.find((spell) => spell.id === BLESS)?.isPrepared).toBe(true);
    expect(after.currentPreparedCount).toBe(1);
    expect(magicOf(service.exportCharacterXml(id))).toBe(magicOf(before));
  });

  it("keeps a wizard's prepared spellbook spell", () => {
    const { service, id } = buildWizard4(library, "WizardKeep");
    // Fill the spellbook: each pending levelled spell pick takes its first unchosen option.
    for (;;) {
      const state = service.getCharacter(id);
      const rule = pendingSelectionRules(state).find(
        (candidate) => candidate.type === "Spell" && !(candidate.name ?? "").startsWith("Cantrip"),
      );
      if (rule === undefined) break;
      const chosen = new Set(service.getSpellcasting(id)[0]!.knownSpells.map((known) => known.id));
      const option = selectionOptions(state, library, rule).find((candidate) => !chosen.has(candidate.id));
      if (option === undefined) break;
      service.setSelection(id, rule.identifier, option.id);
    }
    const caster = service.getSpellcasting(id)[0]!;
    const spell = caster.knownSpells.find((known) => known.level > 0 && !known.isPrepared && !known.isAlwaysPrepared);
    if (spell === undefined) throw new Error("the wizard has no spellbook spell to prepare");
    service.setPrepared(id, caster.identifier, { spellId: spell.id, prepared: true });

    resolveUnrelated(service, id);

    const after = service.getSpellcasting(id)[0]!;
    expect(after.knownSpells.find((known) => known.id === spell.id)?.isPrepared).toBe(true);
  });

  it("drops a prepared spell above the new cap when the cleric loses a level", () => {
    const { service, id } = buildCharacter(library, { id: "ClericDelevel", classId: CLERIC, levels: 3 });
    const caster = service.getSpellcasting(id)[0]!;
    service.setPrepared(id, caster.identifier, { spellId: BLESS, prepared: true });
    service.setPrepared(id, caster.identifier, { spellId: SPIRITUAL_WEAPON, prepared: true });

    service.levelDown(id);
    service.levelDown(id);

    const after = service.getSpellcasting(id)[0]!;
    expect(after.knownSpells.find((spell) => spell.id === BLESS)?.isPrepared).toBe(true);
    expect(after.knownSpells.some((spell) => spell.id === SPIRITUAL_WEAPON)).toBe(false);
    expect(service.exportCharacterXml(id)).not.toContain(SPIRITUAL_WEAPON);
  });
});
