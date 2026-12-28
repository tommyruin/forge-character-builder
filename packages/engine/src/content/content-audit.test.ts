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
  grantsOfNothing,
  hiddenFrom2024,
  mistakenEditions,
  optionsLeftOut,
  requirementsOnNothing,
  settingsNamingNothing,
  unreadableRequirements,
  unreadContent,
} from "../testing/content-audit.js";
import { importedLibrary, shippedLibrary } from "../testing/player-library.js";
import type { ElementLibrary } from "./library.js";

/** Findings that stand, by the reason they do. */
type Reviewed = Readonly<Record<string, readonly string[]>>;

const TO_FIX = "a fault of ours, to be fixed";
const THEIRS = "a slip of the repository's own, which only it can put right";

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

const NATURES_SANCTUARY = "ID_WOTC_PHB_ARCHETYPE_FEATURE_CIRCLE_LAND_NATURES_SANCTUARY | <descr>";

const UNREAD: ReadonlyArray<Reviewed> = [
  { [TO_FIX]: [NATURES_SANCTUARY] },
  {
    [TO_FIX]: [
      NATURES_SANCTUARY,
      "ID_WOTC_UA20190228_COMPANION_ACTION_HOMUNCULUS_ACIDIC_SPITTLE | <setter>",
      "ID_WOTC_UA20190228_COMPANION_ACTION_HOMUNCULUS_ALCHEMICAL_SALVE | <setter>",
      "ID_WOTC_UA20190514_COMPANION_ACTION_IRON_DEFENDER_BITE | <setter>",
      "ID_WOTC_UA20190514_COMPANION_ACTION_IRON_DEFENDER_REPAIR | <setter>",
      "ID_WOTC_UA20190514_COMPANION_REACTION_IRON_DEFENDER_DEFENSIVE_POUNCH | <setter>",
      "ID_WOTC_UA20200326_MAGIC_ITEM_BARRIER_TATTOO_RARE | max",
      "ID_WOTC_UA_ARCHETYPE_FEATURE_SCHOOL_INVENTION_TOOLS_INVENTOR | <p>",
      "ID_WOTC_SCAG_ARCHETYPE_FEATURE_ARCANA_DOMAIN_ARCANE_MASTERY | prepared",
    ],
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

const CHOICES_WITH_NOTHING: ReadonlyArray<Reviewed> = [
  { [TO_FIX]: [
      "ID_WOTC_PHB24_CLASS_FEATURE_ELDRITCH_INVOCATION_PACT_OF_THE_TOME | Spell | 1,Ritual",
      "ID_WOTC_PHB_CLASS_FEATURE_ELDRITCH_INVOCATION_BOOK_OF_ANCIENT_SECRETS | Spell | 1,Ritual",
    ] },
  {
    [TO_FIX]: [
      "ID_PHB_FEAT_RITUAL_CASTER_BARD | Spell | Ritual,1,Bard",
      "ID_PHB_FEAT_RITUAL_CASTER_CLERIC | Spell | Ritual,1,Cleric",
      "ID_PHB_FEAT_RITUAL_CASTER_DRUID | Spell | Ritual,1,Druid",
      "ID_PHB_FEAT_RITUAL_CASTER_SORCERER | Spell | Ritual,1,Sorcerer",
      "ID_PHB_FEAT_RITUAL_CASTER_WARLOCK | Spell | Ritual,1,Warlock",
      "ID_PHB_FEAT_RITUAL_CASTER_WIZARD | Spell | Ritual,1,Wizard",
      "ID_WOTC_ARCHETYPEFEATURE_RANGER_RANGERS_COMPANION | Companion | Beast,(Tiny||Small||Medium),(1/4||1/8||0)",
      "ID_WOTC_PHB24_CLASS_FEATURE_ELDRITCH_INVOCATION_PACT_OF_THE_TOME | Spell | 1,Ritual",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB24_FEAT_RITUAL_CASTER | Spell | Ritual,1",
      "ID_WOTC_PHB_CLASS_FEATURE_ELDRITCH_INVOCATION_BOOK_OF_ANCIENT_SECRETS | Spell | 1,Ritual",
      "ID_WOTC_PSK_FEAT_QUICKSMITHING | Spell | Ritual,1",
    ],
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
    [THEIRS]: [
      // It carries the id of the 2024 Adamantine Ammunition, which is lost.
      "ID_WOTC_DMG24_MAGIC_ITEM_AMMUNITION_ADAMANTINE | Walloping Ammunition",
      // The 2024 Dungeon Master's Guide has it under Xanathar's id and book.
      "ID_WOTC_XGTE_MAGIC_ITEM_STAFF_OF_FLOWERS | Staff of Flowers",
    ],
  },
];

const SETTINGS_NAMING_NOTHING: ReadonlyArray<Reviewed> = [
  {},
  {
    [TO_FIX]: [
      "ID_WOTC_BAM_COMPANION_CHWINGA_ASTRONAUT | traits | ID_WOTC_BAM_COMPANION_TRAIT_CHWINGA_ASTRONAUT_EVASION",
      "ID_WOTC_BAM_COMPANION_SPACE_GUPPY | traits | ID_WOTC_BAM_COMPANION_TRAIT_SPACE_GUPPY_AIR_ENVELOPE",
      "ID_WOTC_BAM_COMPANION_SPACE_MOLLYMAWK | traits | ID_WOTC_BAM_COMPANION_TRAIT_SPACE_MOLLYMAWK_HOLD_BREATH",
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
  { "not a book": ["Core"], [TO_FIX]: ["Dungeon Master’s Guide (2024)"] },
];

const HIDDEN_FROM_2024: ReadonlyArray<Reviewed> = [
  { [TO_FIX]: [
      "ID_LANGUAGE_COMMON",
      "ID_LANGUAGE_DWARVISH",
      "ID_LANGUAGE_ELVISH",
      "ID_LANGUAGE_GIANT",
      "ID_LANGUAGE_GNOMISH",
      "ID_LANGUAGE_GOBLIN",
      "ID_LANGUAGE_HALFLING",
      "ID_LANGUAGE_ORC",
    ] },
  {},
];

/** The bundled library's own list is in bundled-missing-grants.test.ts. */
const GRANTS_OF_NOTHING: Reviewed = {
  [TO_FIX]: [
    "ID_UA20161121_ARCHETYPE_CLERIC_PROTECTION_DOMAIN",
    "ID_WOTC_DMG24_MAGIC_ITEM_ARMOR_OF_VULNERABILITY_PIERCING",
    "ID_WOTC_MTOF_RACIAL_TRAIT_GITHYANKI_GITHYANKI_PSIONICS",
    "ID_WOTC_MTOF_RACIAL_TRAIT_GITHZERAI_GITHZERAI_PSIONICS",
    "ID_WOTC_PHB24_ARCHETYPE_FEATURE_WARLOCK_CELESTIAL_PATRON_RADIANT_SOUL",
    "ID_WOTC_PHB24_ARCHETYPE_FEATURE_WARLOCK_GREAT_OLD_ONE_PATRON_THOUGHT_SHIELD",
    "ID_WOTC_PSI_RACIAL_TRAIT_SIREN_SIRENS_SONG",
    "ID_WOTC_PSK_FEAT_SERVO_CRAFTING",
    "ID_WOTC_UA20160404_ARCHETYPE_FIGHTER_MONSTER_HUNTER",
    "ID_WOTC_UA20161121_ARCHETYPE_FEATURE_PROTECTION_DOMAIN_DOMAIN_SPELLS",
    "ID_WOTC_UA20161205_ARCHETYPE_FIGHTER_KNIGHT",
    "ID_WOTC_UA20161205_ARCHETYPE_FIGHTER_SHARPSHOOTER",
    "ID_WOTC_UA20161219_ARCHETYPE_OATH_OF_TREACHERY",
    "ID_WOTC_UA20170424_FEAT_CRITTER_FRIEND",
    "ID_WOTC_UA20171113_RACIAL_TRAIT_GRUGACH_WEAPON_TRAINING",
    "ID_WOTC_UA20171113_SUB_RACE_GRUGACH",
  ],
};

const REQUIREMENTS_ON_NOTHING: Reviewed = {
  [TO_FIX]: [
    "ID_ARCHETYPE_FEATURE_BATTLE_MASTER_COMBAT_SUPERIORITY",
    "ID_INTERNAL_FEATURE_PHB24_REPLACEMENT_PALADIN_AURA_EXPANSION",
    "ID_INTERNAL_FEATURE_PHB24_REPLACEMENT_PALADIN_EPIC_BOON",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_DRUID_LAND_CIRCLE_OF_LAND_SPELLS_POLAR",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_DRUID_LAND_CIRCLE_OF_LAND_SPELLS_TEMPERATE",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_DRUID_LAND_CIRCLE_OF_LAND_SPELLS_TROPICAL",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_PALADIN_SUBCLASS",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_ACID",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_COLD",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_FIRE",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_LIGHTNING",
    "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_SORCERER_DRACONIC_SORCERY_ELEMENTAL_AFFINITY_POISON",
    "ID_INTERNAL_PROFICIENCY_TOOL_PROFICIENCY_THIEVES_TOOLS",
    "ID_KBP_DMBD_CLASS_FEATURE_ANTIPALADIN_IMPROVED_UNHOLY_SMITE",
    "ID_KBP_DMBD_CLASS_FEATURE_ANTIPALADIN_UNHOLY_SMITE",
    "ID_PHB_SPELL_ARCANA_EYE",
    "ID_WOCT_PSA_BACKGROUND_FEATURE_DISSENTER_SHELTER_OF_DISSENTERS",
    "ID_WOTC_DMG24_ADJUSTED_ABILITY_SCORE_DECREASE_DEXTERIY",
    "ID_WOTC_DMG_ADJUSTED_ABILITY_SCORE_DECREASE_DEXTERIY",
    "ID_WOTC_PHB24_SPELL_ARCANA_EYE",
    "ID_WOTC_PHB_CLASS_FEATURE_ELDRITCH_INVOCATION_ELDRITCH_SPEAR",
    "ID_WOTC_UA20170313_MULTICLASS_MYSTIC",
    "ID_WOTC_WGTE_GRANTS_DARKMARKED",
  ],
};

const OPTIONS_LEFT_OUT: Reviewed = {
  [TO_FIX]: [
    "Language | Standard||Exotic | ID_LANGUAGE_ABYSSAL",
    "Language | Standard||Exotic | ID_LANGUAGE_CELESTIAL",
    "Language | Standard||Exotic | ID_LANGUAGE_DEEP_SPEECH",
    "Language | Standard||Exotic | ID_LANGUAGE_DRACONIC",
    "Language | Standard||Exotic | ID_LANGUAGE_INFERNAL",
    "Language | Standard||Exotic | ID_LANGUAGE_PRIMORDIAL",
    "Language | Standard||Exotic | ID_LANGUAGE_SYLVAN",
    "Language | Standard||Exotic | ID_LANGUAGE_UNDERCOMMON",
    "Proficiency | Simple||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_DICE_SET",
    "Proficiency | Simple||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_DRAGONCHESS_SET",
    "Proficiency | Simple||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_PLAYING_CARD_SET",
    "Proficiency | Simple||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_THREE_DRAGON_ANTE_SET",
    "Proficiency | Skill||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_DICE_SET",
    "Proficiency | Skill||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_DRAGONCHESS_SET",
    "Proficiency | Skill||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_PLAYING_CARD_SET",
    "Proficiency | Skill||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_THREE_DRAGON_ANTE_SET",
    "Proficiency | Weapon||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_DICE_SET",
    "Proficiency | Weapon||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_DRAGONCHESS_SET",
    "Proficiency | Weapon||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_PLAYING_CARD_SET",
    "Proficiency | Weapon||Tool | ID_PROFICIENCY_GAMING_SET_PROFICIENCY_THREE_DRAGON_ANTE_SET",
  ],
};

/** The filter of a choice that only an optional rule from another book opens, and that book's import tags the languages. */
const OPENED_BY_AN_IMPORT = "Language | Custom Race Language | ";

describe.each(LIBRARIES.map(([name, load], index) => ({ name, load, index })))("in $name", ({ load, index }) => {
  it("every tag and attribute is read", async () => {
    expect(unexpected(unreadContent(await load()), UNREAD[index]!)).toEqual(NOTHING_UNEXPECTED);
  }, 60_000);

  it("every choice has something to choose", async () => {
    expect(unexpected(choicesWithNothing(await load()), CHOICES_WITH_NOTHING[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("offers 2024 characters every element that both editions share", async () => {
    expect(unexpected(hiddenFrom2024(await load()), HIDDEN_FROM_2024[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("every requirement can be read", async () => {
    expect(unreadableRequirements(await load())).toEqual([]);
  });

  it("no entry takes the place of another", async () => {
    expect(unexpected(definedTwice(await load()), DEFINED_TWICE[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("what a setting names and a description shows is there", async () => {
    const library = await load();
    expect(unexpected(settingsNamingNothing(library), SETTINGS_NAMING_NOTHING[index]!)).toEqual(NOTHING_UNEXPECTED);
    expect(unexpected(descriptionsShowingNothing(library), DESCRIPTIONS_SHOWING_NOTHING[index]!)).toEqual(NOTHING_UNEXPECTED);
  });

  it("every book gives its feats, spells and proficiencies an item, and its edition is recognised", async () => {
    const library = await load();
    expect(unexpected(booksWithoutACode(library), BOOKS_WITHOUT_A_CODE[index]!)).toEqual(NOTHING_UNEXPECTED);
    expect(mistakenEditions(library)).toEqual([]);
  });
});

describe("after an import", () => {
  it("every grant finds its element", async () => {
    expect(unexpected(grantsOfNothing(await importedLibrary()), GRANTS_OF_NOTHING)).toEqual(NOTHING_UNEXPECTED);
  });

  // The bundled content also names options from books it does not hold, so only
  // the library with every book can tell a missing book from a misspelt id.
  it("every id a requirement names is defined", async () => {
    expect(unexpected(requirementsOnNothing(await importedLibrary()), REQUIREMENTS_ON_NOTHING)).toEqual(NOTHING_UNEXPECTED);
  });

  it("the bundled choices offer what the repository's tags would", async () => {
    const found = optionsLeftOut(await shippedLibrary(), await importedLibrary())
      .filter((line) => !line.startsWith(OPENED_BY_AN_IMPORT));
    expect(unexpected(found, OPTIONS_LEFT_OUT)).toEqual(NOTHING_UNEXPECTED);
  });
});
