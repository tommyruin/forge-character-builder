/**
 * Slips in the public elements repository, read as what they mean. Each is an
 * id or a tag that nothing carries, written where the rule around it is plainly
 * about the one beside it here, or a count that cannot be filled in. Left alone,
 * the rule does nothing and says so to nobody: a feature is not given, a choice
 * is short of an option, a use is not tracked.
 *
 * Every entry is reviewed by hand. The stored file keeps its own text; only the
 * reading of it changes. An entry can go once the repository has put its file
 * right, though a player may still hold an older copy.
 */
const MEANT: Readonly<Record<string, string>> = {
  ID_ARCHETYPE_FEATURE_BATTLE_MASTER_COMBAT_SUPERIORITY: "ID_WOTC_PHB_ARCHETYPE_FEATURE_BATTLE_MASTER_COMBAT_SUPERIORITY",
  ID_INTERNAL_CONDITION_DAMAGE_VULNERAILITY_BLUDGEONING: "ID_INTERNAL_CONDITION_DAMAGE_VULNERABILITY_BLUDGEONING",
  ID_INTERNAL_FEATURE_PHB24_REPLACEMENT_PALADIN_AURA_EXPANSION: "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_PALADIN_AURA_EXPANSION",
  ID_INTERNAL_FEATURE_PHB24_REPLACEMENT_PALADIN_EPIC_BOON: "ID_INTERNAL_PHB24_FEATURE_REPLACEMENT_PALADIN_EPIC_BOON",
  ID_INTERNAL_PROFICIENCY_TOOL_PROFICIENCY_THIEVES_TOOLS: "ID_PROFICIENCY_TOOL_PROFICIENCY_THIEVES_TOOLS",
  ID_PHB_SPELL_ARCANA_EYE: "ID_PHB_SPELL_ARCANE_EYE",
  ID_PHB_SPELL_CONJURE_MINOR_ELEMENTAL: "ID_PHB_SPELL_CONJURE_MINOR_ELEMENTALS",
  ID_PHB_SPELL_GASEOUS_FROM: "ID_PHB_SPELL_GASEOUS_FORM",
  ID_PROFICIENCY_SKILL_ANIMAL_HANDLING: "ID_PROFICIENCY_SKILL_ANIMALHANDLING",
  ID_WOCT_PSA_BACKGROUND_FEATURE_DISSENTER_SHELTER_OF_DISSENTERS: "ID_WOTC_PSA_BACKGROUND_FEATURE_DISSENTER_SHELTER_OF_DISSENTERS",
  ID_WOTC_BAM_COMPANION_TRAIT_CHWINGA_ASTRONAUT_EVASION: "ID_WOTC_MM_COMPANION_TRAIT_CHWINGA_ASTRONAUT_EVASION",
  ID_WOTC_BAM_COMPANION_TRAIT_SPACE_GUPPY_AIR_ENVELOPE: "ID_WOTC_MM_COMPANION_TRAIT_SPACE_GUPPY_AIR_ENVELOPE",
  ID_WOTC_BAM_COMPANION_TRAIT_SPACE_MOLLYMAWK_HOLD_BREATH: "ID_WOTC_MM_COMPANION_TRAIT_SPACE_MOLLYMAWK_HOLD_BREATH",
  ID_WOTC_DMG24_ADJUSTED_ABILITY_SCORE_DECREASE_DEXTERIY: "ID_WOTC_DMG24_ADJUSTED_ABILITY_SCORE_DECREASE_DEXTERITY",
  ID_WOTC_DMG_ADJUSTED_ABILITY_SCORE_DECREASE_DEXTERIY: "ID_WOTC_DMG_ADJUSTED_ABILITY_SCORE_DECREASE_DEXTERITY",
  ID_WOTC_PHB24_SPELL_ARCANA_EYE: "ID_WOTC_PHB24_SPELL_ARCANE_EYE",
  // The invocation keeps its odd capitals: saved characters hold the id.
  ID_WOTC_PHB_CLASS_FEATURE_ELDRITCH_INVOCATION_ELDRITCH_SPEAR: "ID_WOTC_PHB_CLASS_FEATURE_ELDRITCH_INVOCATION_Eldritch_Spear",
  "Gaming sSet": "Gaming Set",
  'usage="wisdom:modifier}}/Long Rest"': 'usage="{{wisdom:modifier}}/Long Rest"',
};

/** Each slip as a whole word, so a longer id that begins like one is left alone. */
const SLIPS = new RegExp(`(?<!\\w)(?:${Object.keys(MEANT).join("|")})(?!\\w)`, "g");

/**
 * How to read the files of one library. An id that one of them does define is
 * no slip there, whoever wrote it, and is left as it stands.
 */
export function slipCorrector(texts: Iterable<string>): (text: string) => string {
  const defined = new Set<string>();
  for (const text of texts) {
    for (const [slip] of text.matchAll(SLIPS)) {
      if (new RegExp(`<element\\b[^>]*\\bid="${slip}"`).test(text)) defined.add(slip);
    }
  }
  return (text) => text.replace(SLIPS, (slip) => (defined.has(slip) ? slip : MEANT[slip]!));
}

/** The slips and what each one means, for the check that they are still needed. */
export const CORRECTIONS: ReadonlyArray<readonly [slip: string, meant: string]> = Object.entries(MEANT);
