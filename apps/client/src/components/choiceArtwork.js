// Keep the illustration independent of the selected rule, its source and its
// accessible name. Only names within the same kind of choice are comparable.
function words(label) {
  return String(label ?? '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/**
 * @param {string} fallback
 * @param {Array<[string, string[], string[]?]>} entries Artwork, names, optional built-in IDs.
 */
function catalogue(fallback, entries) {
  const ids = new Map();
  const names = new Map();
  let longest = 0;
  for (const [motif, aliases, ruleIds = []] of entries) {
    for (const id of ruleIds) ids.set(id, motif);
    for (const alias of aliases) {
      const tokens = words(alias);
      names.set(tokens.join(' '), motif);
      longest = Math.max(longest, tokens.length);
    }
  }
  return { fallback, ids, names, longest };
}

const catalogues = new Map([
  ['Race', catalogue('griffin-shield', [
    ['eagle-head', ['aarakocra', 'aven']],
    ['angel-wings', ['aasimar']],
    ['metal-golem-head', ['autognome']],
    ['centaur', ['centaur']],
    ['duality-mask', ['changeling']],
    ['resting-vampire', ['dhampir', 'vampire']],
    ['spiked-dragon-head', ['dragonborn', 'dragon born'], ['ID_RACE_DRAGONBORN', 'ID_WOTC_PHB24_RACE_DRAGONBORN']],
    ['dwarf-face', ['dwarf', 'duergar'], ['ID_SRD_RACE_DWARF', 'ID_WOTC_PHB24_RACE_DWARF']],
    ['woman-elf-face', ['elf', 'eladrin', 'drow', 'shadar kai', 'shadarkai'], ['ID_RACE_ELF', 'ID_WOTC_PHB24_RACE_ELF']],
    ['fairy-wings', ['fairy', 'fey folk']],
    ['giant', ['firbolg', 'goliath'], ['ID_WOTC_PHB24_RACE_GOLIATH']],
    ['magic-swirl', ['genasi']],
    ['tornado', ['air genasi']],
    ['stone-pile', ['earth genasi']],
    ['fire-silhouette', ['fire genasi']],
    ['wave-crest', ['water genasi']],
    ['psychic-waves', ['gith', 'githyanki', 'githzerai', 'kalashtar']],
    ['mushroom-house', ['gnome', 'svirfneblin'], ['ID_RACE_GNOME', 'ID_WOTC_PHB24_RACE_GNOME']],
    ['steelwing-emblem', ['glitchling']],
    ['goblin-head', ['goblin', 'hobgoblin', 'bugbear', 'verdan']],
    ['frog', ['grung']],
    ['monkey', ['hadozee']],
    ['elf-ear', ['half elf', 'halfelf'], ['ID_RACE_HALFELF']],
    ['orc-head', ['half orc', 'halforc', 'orc'], ['ID_RACE_HALFORC', 'ID_WOTC_PHB24_RACE_ORC']],
    ['hobbit-door', ['halfling'], ['ID_RACE_HALFLING', 'ID_WOTC_PHB24_RACE_HALFLING']],
    ['rabbit-head', ['harengon', 'rabbitfolk']],
    ['crown-of-thorns', ['hexblood']],
    ['closed-barbute', ['human'], ['ID_RACE_HUMAN', 'ID_WOTC_PHB24_RACE_HUMAN']],
    ['knapsack', ['kender']],
    ['raven', ['kenku']],
    ['anubis', ['khenra']],
    ['horned-reptile', ['kobold']],
    ['grapple', ['kor']],
    ['lion', ['leonin']],
    ['lizardman', ['lizardfolk', 'viashino']],
    ['fish-scales', ['locathah']],
    ['elephant-head', ['loxodon']],
    ['mermaid', ['merfolk', 'siren']],
    ['minotaur', ['minotaur']],
    ['cobra', ['naga', 'yuan ti', 'yuanti']],
    ['owl', ['owlfolk', 'owlin']],
    ['slime', ['plasmoid']],
    ['tombstone', ['reborn']],
    ['pan-flute', ['satyr']],
    ['moon-claws', ['shifter', 'werewolf']],
    ['dna1', ['simic hybrid']],
    ['tiger-head', ['tabaxi']],
    ['praying-mantis', ['thri kreen', 'thrikreen']],
    ['devil-mask', ['tiefling'], ['ID_RACE_TIEFLING', 'ID_WOTC_PHB24_RACE_TIEFLING']],
    ['tortoise', ['tortle']],
    ['trident', ['triton']],
    ['golem-head', ['warforged']],
  ])],
  ['Class', catalogue('swords-emblem', [
    ['gear-hammer', ['artificer']],
    ['battle-axe', ['barbarian'], ['ID_WOTC_PHB24_CLASS_BARBARIAN', 'ID_WOTC_PHB_CLASS_BARBARIAN']],
    ['lyre', ['bard'], ['ID_WOTC_PHB24_CLASS_BARD', 'ID_WOTC_PHB_CLASS_BARD']],
    ['bloody-sword', ['blood hunter']],
    ['cross-shield', ['cleric'], ['ID_WOTC_PHB24_CLASS_CLERIC', 'ID_WOTC_PHB_CLASS_CLERIC']],
    ['oak-leaf', ['druid'], ['ID_WOTC_PHB24_CLASS_DRUID', 'ID_WOTC_PHB_CLASS_DRUID']],
    ['crossed-swords', ['fighter'], ['ID_WOTC_PHB24_CLASS_FIGHTER', 'ID_WOTC_PHB_CLASS_FIGHTER']],
    ['prayer-beads', ['monk'], ['ID_WOTC_PHB24_CLASS_MONK', 'ID_WOTC_PHB_CLASS_MONK']],
    ['psychic-waves', ['mystic', 'psion']],
    ['winged-sword', ['paladin'], ['ID_WOTC_PHB24_CLASS_PALADIN', 'ID_WOTC_PHB_CLASS_PALADIN']],
    ['bow-arrow', ['ranger'], ['ID_WOTC_PHB24_CLASS_RANGER', 'ID_WOTC_PHB_CLASS_RANGER']],
    ['rogue', ['rogue'], ['ID_WOTC_PHB24_CLASS_ROGUE', 'ID_WOTC_PHB_CLASS_ROGUE']],
    ['magic-palm', ['sorcerer'], ['ID_WOTC_PHB24_CLASS_SORCERER', 'ID_WOTC_PHB_CLASS_SORCERER']],
    ['warlock-hood', ['warlock'], ['ID_WOTC_PHB24_CLASS_WARLOCK', 'ID_WOTC_PHB_CLASS_WARLOCK']],
    ['spell-book', ['wizard'], ['ID_WOTC_PHB24_CLASS_WIZARD', 'ID_WOTC_PHB_CLASS_WIZARD']],
  ])],
  ['Background', catalogue('quill-ink', [
    ['prayer', ['acolyte', 'initiate'], ['ID_BACKGROUND_ACOLYTE', 'ID_WOTC_PHB24_BACKGROUND_ACOLYTE']],
    ['stone-bust', ['archaeologist']],
    ['anvil', ['artisan', 'crafter', 'blacksmith']],
    ['ringed-planet', ['astral drifter', 'wildspacer']],
    ['biceps', ['athlete']],
    ['bandit', ['bandit']],
    ['eye-target', ['bounty hunter']],
    ['caravan', ['caravan']],
    ['carnival-mask', ['charlatan', 'faceless', 'secret identity', 'witchlight hand']],
    ['robber-mask', ['criminal', 'smuggler'], ['ID_WOTC_PHB24_BACKGROUND_CRIMINAL']],
    ['cultist', ['cultist']],
    ['gear-hammer', ['engineer']],
    ['drama-masks', ['entertainer']],
    ['farmer', ['farmer']],
    ['fairy-wings', ['feylost']],
    ['fishing-pole', ['fisher', 'fisherman']],
    ['mailed-fist', ['folk hero']],
    ['rolling-dices', ['gambler']],
    ['guards', ['guard', 'city watch', 'warden']],
    ['compass', ['guide']],
    ['anchor', ['harborfolk']],
    ['ghost', ['haunted one']],
    ['campfire', ['hermit']],
    ['magnifying-glass', ['inquisitor', 'investigator']],
    ['knight-banner', ['knight']],
    ['wizard-staff', ['mage']],
    ['ship-bow', ['marine']],
    ['coins', ['merchant']],
    ['miner', ['miner']],
    ['jewel-crown', ['noble', 'aristocrat', 'courtier', 'vizier']],
    ['forest-camp', ['outlander']],
    ['pirate-flag', ['pirate']],
    ['scales', ['plaintiff']],
    ['prisoner', ['prisoner']],
    ['rune-stone', ['rune carver']],
    ['book-pile', ['sage', 'scholar', 'student', 'philosopher'], ['ID_WOTC_PHB24_BACKGROUND_SAGE']],
    ['ship-wheel', ['sailor', 'shipwright']],
    ['bubbling-flask', ['scientist', 'alchemist']],
    ['scroll-quill', ['scribe']],
    ['star-medal', ['sheriff']],
    ['crested-helmet', ['soldier', 'mercenary', 'veteran', 'legionnaire'], ['ID_WOTC_PHB24_BACKGROUND_SOLDIER']],
    ['cloak-dagger', ['spy', 'agent']],
    ['backpack', ['traveler', 'traveller', 'wayfarer', 'nomad']],
    ['dagger-rose', ['urchin']],
  ])],
]);

export function categoryEmblem(type) {
  return catalogues.get(type)?.fallback;
}

/** @param {string} type @param {{ id: string, name: string }} option */
export function choiceEmblem(type, option) {
  const catalogue = catalogues.get(type);
  if (!catalogue) return undefined;
  const { ids, names, longest } = catalogue;
  const exact = ids.get(option.id);
  if (exact) return exact;

  // Match the most specific complete phrase, e.g. Half-Elf before Elf.
  // Two equally specific families in one label are ambiguous.
  const tokens = words(option.name);
  for (let width = Math.min(longest, tokens.length); width > 0; width--) {
    let match;
    for (let start = 0; start + width <= tokens.length; start++) {
      const motif = names.get(tokens.slice(start, start + width).join(' '));
      if (!motif) continue;
      if (match && match !== motif) return undefined;
      match = motif;
    }
    if (match) return match;
  }
  return undefined;
}
