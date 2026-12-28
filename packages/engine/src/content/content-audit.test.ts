/**
 * Everything the content asks for is something the builder gives, on the
 * bundled library and on the one a player has after importing the whole public
 * elements repository.
 *
 * What stands is listed with the reason it does. A new finding fails the test
 * until its cause is fixed or it is reviewed the same way, and so does an
 * entry whose finding is gone.
 */

import { describe, expect, it } from "vitest";
import {
  booksWithoutACode,
  choicesWithNothing,
  definedTwice,
  descriptionsShowingNothing,
  filtersOnNothing,
  grantsOfNothing,
  hiddenFrom2024,
  itemsWithoutABase,
  mistakenEditions,
  optionsLeftOut,
  requirementsOnNothing,
  settingsNamingNothing,
  unreadableRequirements,
  unreadContent,
  unreadSpellRolls,
  untrackedUses,
} from "../testing/content-audit.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import type { ElementLibrary } from "./library.js";

/** Findings that stand, by the reason they do. */
type Reviewed = Readonly<Record<string, readonly string[]>>;

const LIBRARIES: ReadonlyArray<readonly [name: string, load: () => Promise<ElementLibrary>]> = [
  ["the bundled library", shippedLibrary],
  ["the library after an import", importedLibrary],
];

/** The findings nobody has reviewed, and the reviews nothing matches any more. */
function unexpected(found: readonly string[], reviewed: Reviewed): { unreviewed: string[]; outdated: string[] } {
  const known = new Set(Object.values(reviewed).flat());
  return {
    unreviewed: found.filter((line) => !known.has(line)).sort(),
    outdated: [...known].filter((line) => !found.includes(line)).sort(),
  };
}

const NOTHING_UNEXPECTED = { unreviewed: [], outdated: [] };

const UNREAD: ReadonlyArray<Reviewed> = [
  {},
  {
    "asks for a choice to be filled in at once; the builder leaves it to the player": [
      "ID_SCAG_BACKGROUND_CLAN_CRAFTER | default-behaviour",
      "ID_WOTC_PHB_ARCHETYPE_FEATURE_WIZARD_ILLUSION_IMPROVED_MINOR_ILLUSION | default-behaviour",
      "ID_WOTC_SCAG_ARCHETYPE_FEATURE_PURPLE_DRAGON_KNIGHT_ROYAL_ENVOY | default-behaviour",
    ],
    "written for \"bonus\", which holds the same word": [
      "ID_WOTC_TCOE_ARCHETYPE_FEATURE_RUNE_KNIGHT_RUNE_CARVER | base",
    ],
    "a resistance only while wearing heavy armour; grants do not follow worn items": [
      "ID_WOTC_UA20170320_XGTE_ARCHETYPE_FEATURE_FORGE_DOMAIN_SAINT_OF_FORGE_AND_FIRE | equipped",
    ],
  },
];

const FILTERS_ON_NOTHING: ReadonlyArray<Reviewed> = [
  {
    "an option from a book that is not bundled; the choice offers the rest": [
      "Background Feature | Optional Background Feature",
      "Race Variant | Dragonborn",
      "Race Variant | Half-Elf Variant",
      "Race Variant | Half-Orc Variant",
      "Race Variant | Human",
      "Sub Race | Tiefling",
    ],
    "asked for by a rule that only an option from another book opens": ["Language | Custom Race Language"],
  },
  {
    "these classes name their spells one by one, or have none": ["Spell | Mystic", "Spell | UA20170109 Artificer"],
  },
];

const RESTATED: Reviewed = {
  "a core file restates what the system files supply": [
    "ID_INTERNAL_ITEM_PROXY_COMPANION_SELECTION | Companion Selection",
    "ID_INTERNAL_ITEM_PROXY_FAMILIAR_SELECTION | Familiar Selection",
    "ID_INTERNAL_OPTION_ALLOW_AVERAGE_HP | Average Hit Points",
    "ID_INTERNAL_OPTION_ALLOW_FEATS | Feats",
    "ID_INTERNAL_OPTION_ALLOW_MULTICLASSING | Multiclassing",
    "ID_INTERNAL_OPTION_ALLOW_SPELL_POINTS | Spell Points",
  ],
};

const DEFINED_TWICE: ReadonlyArray<Reviewed> = [
  RESTATED,
  {
    ...RESTATED,
    "a slip of the repository's own, which only it can put right": [
      // It carries the id of the 2024 Adamantine Ammunition, which is lost.
      "ID_WOTC_DMG24_MAGIC_ITEM_AMMUNITION_ADAMANTINE | Walloping Ammunition",
      // The 2024 Dungeon Master's Guide has it under Xanathar's id and book.
      "ID_WOTC_XGTE_MAGIC_ITEM_STAFF_OF_FLOWERS | Staff of Flowers",
    ],
  },
];

const DESCRIPTIONS_SHOWING_NOTHING: ReadonlyArray<Reviewed> = [
  {
    "shows an entry of a book that is not bundled, and gains it when that book is imported": [
      "ID_DMG_INTERNAL_ITEM_PROFICIENCY_PROXY_PROFICIENCY_WEAPON_MODERN_FIREARMS_PISTOL_AUTOMATIC | ID_WOTC_DMG_PROFICIENCY_WEAPON_MODERN_FIREARMS_PISTOL_AUTOMATIC",
      "ID_DMG_INTERNAL_ITEM_PROFICIENCY_PROXY_PROFICIENCY_WEAPON_MODERN_FIREARMS_SHOTGUN | ID_WOTC_DMG_PROFICIENCY_WEAPON_MODERN_FIREARMS_SHOTGUN",
      "ID_DMG_INTERNAL_ITEM_PROFICIENCY_PROXY_PROFICIENCY_WEAPON_RENAISSANCE_FIREARMS_PISTOL | ID_WOTC_DMG_PROFICIENCY_WEAPON_RENAISSANCE_FIREARMS_PISTOL",
      "ID_UA20200713_INTERNAL_ITEM_FEAT_PROXY_FIGHTING_INITIATE | ID_WOTC_UA20200713_FEAT_FIGHTING_INITIATE",
      "ID_WOTC_DMG_MAGIC_ITEM_ORB_OF_DRAGONKIND | ID_WOTC_DMG_ARTIFACT_TABLE",
      "ID_RACE_HUMAN | ID_RACE_VARIANT_HUMAN_VARIANT",
    ],
  },
  {},
];

/** "Core" and "Internal" are the names the core files carry; neither is a book. */
const BOOKS_WITHOUT_A_CODE: ReadonlyArray<Reviewed> = [
  { "not a book": ["Core", "Internal"] },
  { "not a book": ["Core"] },
];

const REQUIREMENTS_ON_NOTHING: Reviewed = {
  "switches a feature off for a book that replaces it, and no book does yet": [
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_DRUID_LAND_CIRCLE_OF_LAND_SPELLS_POLAR",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_DRUID_LAND_CIRCLE_OF_LAND_SPELLS_TEMPERATE",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_DRUID_LAND_CIRCLE_OF_LAND_SPELLS_TROPICAL",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_PALADIN_SUBCLASS",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_ACID",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_COLD",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_FIRE",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_LIGHTNING",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_POISON",
  ],
  "an alternative from a book the repository does not hold": [
    "ID_KBP_DMBD_CLASS_FEATURE_ANTIPALADIN_IMPROVED_UNHOLY_SMITE",
    "ID_KBP_DMBD_CLASS_FEATURE_ANTIPALADIN_UNHOLY_SMITE",
    "ID_WOTC_WGTE_GRANTS_DARKMARKED",
  ],
  "the class cannot be a second class: its multiclass part is commented out": ["ID_WOTC_UA20170313_MULTICLASS_MYSTIC"],
};

const onASave = (...ids: readonly string[]): string[] => ids.map((id) => `${id} | damage on a save`);
const bothEditions = (...names: readonly string[]): string[] =>
  names.flatMap((name) => [`ID_PHB_SPELL_${name}`, `ID_WOTC_PHB24_SPELL_${name}`]);
const mystic = (...names: readonly string[]): string[] => names.map((name) => `ID_WOTC_UA20170313_SPELL_MYSTIC_${name}`);

const BUNDLED_SPELL_ROLLS: Reviewed = {
  "several saves, each with an effect of its own": onASave(
    "ID_PHB_SPELL_EARTHQUAKE",
    ...bothEditions("PRISMATIC_SPRAY", "PRISMATIC_WALL", "STORM_OF_VENGEANCE", "SYMBOL"),
  ),
  "the damage does not come from failing the save": onASave(
    ...bothEditions("BESTOW_CURSE", "DREAM", "ENLARGE_REDUCE", "GEAS", "HEAT_METAL", "WEB"),
    "ID_PHB_SPELL_FEEBLEMIND",
    "ID_WOTC_PHB24_SPELL_EARTHQUAKE",
    "ID_WOTC_PHB24_SPELL_ENSNARING_STRIKE",
    "ID_WOTC_PHB24_SPELL_PHANTASMAL_FORCE",
    "ID_WOTC_PHB24_SPELL_RAY_OF_ENFEEBLEMENT",
    "ID_WOTC_PHB24_SPELL_SEARING_SMITE",
  ),
  "the caster takes the damage": onASave(...bothEditions("CONTACT_OTHER_PLANE")),
  "the dice depend on the size of each object": ["ID_WOTC_PHB24_SPELL_ANIMATE_OBJECTS | a higher slot"],
};

/** What a spell's text rolls and the builder does not offer. */
const UNREAD_SPELL_ROLLS: ReadonlyArray<Reviewed> = [
  BUNDLED_SPELL_ROLLS,
  {
    ...BUNDLED_SPELL_ROLLS,
    "extra damage on a hit or a wound the caster causes another way": onASave(
      ...bothEditions("BLINDING_SMITE", "HAIL_OF_THORNS", "STAGGERING_SMITE", "THUNDEROUS_SMITE", "WRATHFUL_SMITE"),
      "ID_PHB_SPELL_SEARING_SMITE",
      "ID_POTA_SPELL_ELEMENTALBANE",
      "ID_WOTC_PHB24_SPELL_BANISHING_SMITE",
      "ID_WOTC_PHB24_SPELL_FOUNT_OF_MOONLIGHT",
      "ID_XGTE_SPELL_ELEMENTAL_BANE",
      "ID_XGTE_SPELL_TENSERS_TRANSFORMATION",
      ...mystic("BRUTE_FORCE", "INTELLECT_FORTRESS", "PSIONIC_WEAPON"),
    ),
    "several saves, each with an effect of its own, in the repository's books": onASave(
      "ID_POTA_SPELL_TRANSMUTEROCK",
      "ID_POTA_SPELL_WHIRLWIND",
      "ID_WOTC_EGTW_SPELL_REALITY_BREAK",
      "ID_WOTC_UA20150803_SPELL_HAYWIRE",
      "ID_WOTC_UA20220718_SPELL_SPRAY_OF_CARDS",
      "ID_XGTE_SPELL_ILLUSORY_DRAGON",
      "ID_XGTE_SPELL_TRANSMUTE_ROCK",
      "ID_XGTE_SPELL_WHIRLWIND",
      ...mystic(
        "CORROSIVE_METABOLISM", "CROWN_OF_DESPAIR", "CROWN_OF_DISGUST", "CROWN_OF_RAGE", "MASTERY_OF_FORCE",
        "MASTERY_OF_ICE", "MASTERY_OF_LIGHT_AND_DARKNESS", "MASTERY_OF_WATER", "MASTERY_OF_WEATHER",
        "MASTERY_OF_WOOD_AND_EARTH", "PSYCHIC_DISRUPTION", "PSYCHIC_INQUISITION",
      ),
    ),
    "the damage comes later, or from something else the spell does": onASave(
      "ID_PHB_SPELL_ENSNARING_STRIKE",
      "ID_PHB_SPELL_PHANTASMAL_FORCE",
      "ID_POTA_SPELL_BONESOFTHEEARTH",
      "ID_WOTC_EGTW_SPELL_RAVENOUS_VOID",
      "ID_WOTC_TCOE_SPELL_TASHAS_CAUSTIC_BREW",
      "ID_WOTC_UA20191125_SPELL_ID_INSINUATION",
      "ID_WOTC_UA20200326_SPELL_ACID_STREAM",
      "ID_XGTE_SPELL_BONES_OF_THE_EARTH",
    ),
    "the half belongs to a later save, or to what the caster regains": [
      "ID_POTA_SPELL_MAXIMILIANSEARTHENGRASP | half on a success",
      "ID_XGTE_SPELL_ENERVATION | half on a success",
      "ID_XGTE_SPELL_MAXIMILIANS_EARTHEN_GRASP | half on a success",
    ],
    "healing bought with points, one die for each": ["ID_WOTC_UA20170313_SPELL_MYSTIC_PSIONIC_RESTORATION | healing"],
  },
];

const UNTRACKED_USES: ReadonlyArray<Reviewed> = [
  {},
  {
    "comes back after a rolled number of rests, which no tracker counts": [
      "ID_WOTC_TCOE_ARCHETYPE_FEATURE_THE_GENIE_LIMITED_WISH | 1/1d4 Long Rests",
      "ID_WOTC_UA20200512_ARCHETYPE_FEATURE_GENIE_LIMITED_WISH | 1/1d4 Long Rests",
      "ID_WOTC_UA20220308_FEAT_DIVINE_COMMUNICATIONS_CHARISMA | 1/1d4 Long Rests",
      "ID_WOTC_UA20220308_FEAT_DIVINE_COMMUNICATIONS_INTELLIGENCE | 1/1d4 Long Rests",
      "ID_WOTC_UA20220308_FEAT_DIVINE_COMMUNICATIONS_WISDOM | 1/1d4 Long Rests",
      "ID_WOTC_VRGTR_ARCHETYPE_FEATURE_WARLOCK_UNDEAD_NECROTIC_HUSK | 1/1d4 Long Rests",
    ],
    "a creature's action, which is printed and not tracked": [
      "ID_WOTC_MCV1_COMPANION_ACTION_PUPPETEER_PARASITE_SUGGESTION | Bonus Action, 1/Day",
    ],
  },
];

/** Only an option from another book opens this choice, and the import that brings the book tags the languages for it. */
const OPENED_BY_AN_IMPORT = "Language | Custom Race Language | ";

describe.each(LIBRARIES.map(([name, load], index) => ({ name, load, index })))("in $name", ({ load, index }) => {
  it("every tag and attribute is read", async () => {
    expect(unexpected(unreadContent(await load()), UNREAD[index]!)).toEqual(NOTHING_UNEXPECTED);
  }, 60_000);

  it("every choice has something to choose", async () => {
    const library = await load();
    expect(choicesWithNothing(library)).toEqual([]);
    expect(unexpected(filtersOnNothing(library), FILTERS_ON_NOTHING[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("offers 2024 characters every element that both editions share", async () => {
    expect(hiddenFrom2024(await load())).toEqual([]);
  });

  it("every requirement can be read", async () => {
    expect(unreadableRequirements(await load())).toEqual([]);
  });

  it("no entry takes the place of another", async () => {
    expect(unexpected(definedTwice(await load()), DEFINED_TWICE[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("what a setting names and a description shows is there", async () => {
    const library = await load();
    expect(settingsNamingNothing(library)).toEqual([]);
    expect(unexpected(descriptionsShowingNothing(library), DESCRIPTIONS_SHOWING_NOTHING[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("every magic weapon and armour can be laid over one of its own edition", async () => {
    expect(itemsWithoutABase(await load())).toEqual([]);
  });

  it("every book gives its feats, spells and proficiencies an item, and its edition is recognised", async () => {
    const library = await load();
    expect(unexpected(booksWithoutACode(library), BOOKS_WITHOUT_A_CODE[index]!)).toEqual(NOTHING_UNEXPECTED);
    expect(mistakenEditions(library)).toEqual([]);
  });

  it("every spell offers the dice its text gives", async () => {
    expect(unexpected(unreadSpellRolls(await load()), UNREAD_SPELL_ROLLS[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("every use that a rest gives back is tracked", async () => {
    expect(unexpected(untrackedUses(await load()), UNTRACKED_USES[index]!)).toEqual(NOTHING_UNEXPECTED);
  });
});

describe("after an import", () => {
  // The bundled library's own list is in bundled-missing-grants.test.ts.
  it("every grant finds its element", async () => {
    expect(grantsOfNothing(await importedLibrary())).toEqual([]);
  });

  // The bundled content also names options from books it does not hold, so only
  // the library with every book can tell a missing book from a misspelt id.
  it("every id a requirement names is defined", async () => {
    expect(unexpected(requirementsOnNothing(await importedLibrary()), REQUIREMENTS_ON_NOTHING)).toEqual(NOTHING_UNEXPECTED);
  });

  it("the bundled choices offer what the repository's tags would", async () => {
    const found = optionsLeftOut(await shippedLibrary(), await importedLibrary())
      .filter((line) => !line.startsWith(OPENED_BY_AN_IMPORT));
    expect(found).toEqual([]);
  });
});
