/**
 * Feature caster banners and slotless allowances, on synthetic elements.
 *
 * The 2024 species hang their spells off an ability choice: an element named
 * "Charisma" (or "Wisdom") chosen under the legacy or lineage, which carries
 * the trait's real name only in its `<sheet alt>`. The banner used to be the
 * element's own name, so the sheet printed "Fire Bolt [Charisma]". And an
 * invocation that casts its spell without a slot and without limit now says so.
 */

import { describe, expect, it } from "vitest";
import { createEmptyLibrary, replaceLibraryFiles, type ElementLibrary } from "../content/library.js";
import type { CharacterState, RegisteredElement } from "../character/state.js";
import { AT_WILL_USAGE, featureSpellCasters } from "./feature-casters.js";
import { featureGrantedSpells } from "./granted-spells.js";

const spell = (id: string, name: string, level: number): string =>
  `<element name="${name}" type="Spell" source="Synthetic Test" id="${id}">
    <description><p>A synthetic spell.</p></description>
    <setters><set name="level">${level}</set><set name="school">Evocation</set></setters>
  </element>`;

const feature = (
  id: string,
  name: string,
  type: string,
  body: { text?: string; sheet?: string; rules?: string },
): string =>
  `<element name="${name}" type="${type}" source="Synthetic Test" id="${id}">
    <description><p>${body.text ?? "A synthetic feature."}</p></description>
    ${body.sheet ?? "<sheet />"}
    <rules>${body.rules ?? ""}</rules>
  </element>`;

const SPARK = "ID_SYN_SPELL_SPARK";
const GLOW = "ID_SYN_SPELL_GLOW";
const WARD = "ID_SYN_SPELL_WARD";
/** Shaped like an ingest-generated "Additional ... Spell" item proxy id. */
const PROXY = "ID_SYN_INTERNAL_ITEM_GIFT_SPELL_PROXY_GLOW";

const XML = `<elements>
  ${spell(SPARK, "Spark", 0)}
  ${spell(GLOW, "Glow", 0)}
  ${spell(WARD, "Ward", 1)}
  ${feature("ID_SYN_LEGACY", "Ember Legacy", "Racial Trait", { sheet: '<sheet display="false" />' })}
  ${feature("ID_SYN_LEGACY_CHARISMA", "Charisma", "Racial Trait", {
    text: "Charisma is your spellcasting ability for this synthetic trait.",
    sheet: '<sheet alt="Ember Legacy (Cinder)"><description>Synthetic.</description></sheet>',
    rules: `<grant type="Spell" id="${SPARK}" />`,
  })}
  ${feature("ID_SYN_LINEAGE", "Grove Lineage", "Racial Trait", {})}
  ${feature("ID_SYN_LINEAGE_WISDOM", "Wisdom", "Racial Trait", {
    rules: `<grant type="Spell" id="${GLOW}" />`,
  })}
  ${feature("ID_SYN_FEAT", "Synthetic Initiate", "Feat", {})}
  ${feature("ID_SYN_FEAT_SAGE", "Sage", "Feat Feature", { rules: `<grant type="Spell" id="${GLOW}" />` })}
  ${feature("ID_SYN_WARD_AT_WILL", "Shadow Ward", "Class Feature", {
    text: "You can cast Ward on yourself at will, without expending a spell slot.",
    rules: `<grant type="Spell" id="${WARD}" />`,
  })}
  ${feature("ID_SYN_WARD_UNLIMITED", "Night Ward", "Class Feature", {
    text: "You can cast Ward on yourself without expending a spell slot.",
    rules: `<grant type="Spell" id="${WARD}" />`,
  })}
  ${feature("ID_SYN_WARD_SHORT_REST", "Dusk Ward", "Class Feature", {
    text: "You can cast Ward once without expending a spell slot, and regain that use when you finish a Short Rest.",
    rules: `<grant type="Spell" id="${WARD}" />`,
  })}
  ${feature("ID_SYN_WARD_LONG_REST", "Dawn Ward", "Class Feature", {
    text: "You can cast Ward without expending a spell slot until you finish a Long Rest.",
    rules: `<grant type="Spell" id="${WARD}" />`,
  })}
  ${feature("ID_SYN_WARD_SLOTS", "Moon Gift", "Feat", {
    text: "You can cast Ward once without a spell slot until you finish a Long Rest. You can also cast the spell using any spell slots you have.",
    rules: `<grant type="Spell" id="${WARD}" />`,
  })}
  ${feature(PROXY, "Synthetic Proxy", "Magic Item", { rules: `<grant type="Spell" id="${GLOW}" />` })}
</elements>`;

function synthLibrary(): ElementLibrary {
  const library = createEmptyLibrary();
  replaceLibraryFiles(library, new Map([["imports/synthetic-feature-casters.xml", XML]]));
  return library;
}

const node = (id: string, name: string, type: string, children: RegisteredElement[] = []): RegisteredElement => ({
  type,
  name,
  id,
  children,
});
const chosen = (registered: string, type: string, children: RegisteredElement[]): RegisteredElement => ({
  type,
  name: "",
  id: "",
  requiredLevel: 1,
  registered,
  children,
});
const granted = (id: string, name: string): RegisteredElement => node(id, name, "Spell");

/** Only the tree and the (absent) magic region are read by the feature-caster walk. */
const stateOf = (elements: RegisteredElement[]): CharacterState =>
  ({ elements, magic: null }) as unknown as CharacterState;

describe("feature caster banners", () => {
  const library = synthLibrary();

  it("names an ability choice by its own sheet alt", () => {
    const state = stateOf([
      node("ID_SYN_LEGACY", "Ember Legacy", "Racial Trait", [
        chosen("ID_SYN_LEGACY_CHARISMA", "Racial Trait", [granted(SPARK, "Spark")]),
      ]),
    ]);
    const [caster] = featureSpellCasters(state, library);
    expect(caster?.name).toBe("Ember Legacy (Cinder)");
    expect(caster?.ability).toBe("Charisma");
    expect(caster?.cantripIds).toEqual([SPARK]);
  });

  it("falls back to the element it was chosen under when the ability choice has no alt", () => {
    const state = stateOf([
      node("ID_SYN_LINEAGE", "Grove Lineage", "Racial Trait", [
        chosen("ID_SYN_LINEAGE_WISDOM", "Racial Trait", [granted(GLOW, "Glow")]),
      ]),
    ]);
    const [caster] = featureSpellCasters(state, library);
    expect(caster?.name).toBe("Grove Lineage");
    expect(caster?.ability).toBe("Wisdom");
  });

  it("still qualifies a feat's option by its feat", () => {
    const state = stateOf([
      node("ID_SYN_FEAT", "Synthetic Initiate", "Feat", [
        chosen("ID_SYN_FEAT_SAGE", "Feat Feature", [granted(GLOW, "Glow")]),
      ]),
    ]);
    expect(featureSpellCasters(state, library).map((caster) => caster.name)).toEqual(["Synthetic Initiate (Sage)"]);
  });
});

describe("slotless allowances", () => {
  const library = synthLibrary();
  const usageOf = (featureId: string, name: string): string | null | undefined => {
    const state = stateOf([node(featureId, name, "Class Feature", [granted(WARD, "Ward")])]);
    return featureSpellCasters(state, library)[0]?.usage;
  };

  it("marks a cast at will without a slot", () => {
    expect(usageOf("ID_SYN_WARD_AT_WILL", "Shadow Ward")).toBe(AT_WILL_USAGE);
    expect(AT_WILL_USAGE).toBe("At will, no slot");
  });

  it("marks a slotless cast that names no limit", () => {
    expect(usageOf("ID_SYN_WARD_UNLIMITED", "Night Ward")).toBe(AT_WILL_USAGE);
  });

  it("keeps the long-rest allowance ahead of the at-will one", () => {
    expect(usageOf("ID_SYN_WARD_LONG_REST", "Dawn Ward")).toBe("1/Long Rest");
  });

  it("claims nothing for a slotless cast limited some other way", () => {
    expect(usageOf("ID_SYN_WARD_SHORT_REST", "Dusk Ward")).toBeNull();
  });
});

describe("feature-granted spell ids", () => {
  const library = synthLibrary();

  it("counts every feature cantrip, and levelled spells only when the feature also takes slots", () => {
    const state = stateOf([
      node("ID_SYN_LEGACY", "Ember Legacy", "Racial Trait", [
        chosen("ID_SYN_LEGACY_CHARISMA", "Racial Trait", [granted(SPARK, "Spark")]),
      ]),
      // Cast by its own allowance alone: preparing it adds slot casting.
      node("ID_SYN_WARD_AT_WILL", "Shadow Ward", "Class Feature", [granted(WARD, "Ward")]),
      node(PROXY, "Synthetic Proxy", "Magic Item", [granted(GLOW, "Glow")]),
    ]);
    // The proxy's spell is a DM grant: it projects as a caster, but is not a feature's.
    expect(featureSpellCasters(state, library).map((caster) => caster.elementId)).toContain(PROXY);
    expect([...featureGrantedSpells(state, library)]).toEqual([[SPARK, "Ember Legacy (Cinder)"]]);
  });

  it("counts a levelled spell the feature also lets the character cast with slots", () => {
    const state = stateOf([node("ID_SYN_WARD_SLOTS", "Moon Gift", "Feat", [granted(WARD, "Ward")])]);
    expect(featureSpellCasters(state, library)[0]?.castsWithSlots).toBe(true);
    expect([...featureGrantedSpells(state, library)]).toEqual([[WARD, "Moon Gift"]]);
  });
});
