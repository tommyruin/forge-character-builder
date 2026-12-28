import type { ParsedElement } from "../content/parser.js";

// Open Game Content under OGL v1.0a (licence and credits in apps/client/public/legal/index.html).
// Wizards of the Coast, System Reference Document 5.1, pp. 71–72, 369, 371–372, 384, 388 and 392.
// https://media.wizards.com/2016/downloads/DND/SRD-OGL_V5.1.pdf
// These six bundled equipment entries only have travel data. Their combat values and
// condensed action summaries are for the printed sheet, never installed as new creatures.
interface MountStats {
  name: string;
  size: "Medium" | "Large" | "Huge";
  ac: number;
  hp: string;
  speed: number;
  challenge: string;
  scores: readonly [number, number, number, number, number, number];
  features: readonly string[];
  note?: string;
}

const mounts = new Map<string, MountStats>([
  ["ID_WOTC_PHB_ITEM_CAMEL", {
    name: "Camel", size: "Large", ac: 9, hp: "15 (2d10 + 4)", speed: 50, challenge: "1/8",
    scores: [16, 8, 14, 2, 8, 5],
    features: ["Bite. +5 melee against one target within 5 ft. Deals 2 (1d4) bludgeoning."],
  }],
  // The mounts table groups donkey and mule together. Only Mule has a creature entry.
  ["ID_WOTC_PHB_ITEM_DONKEY", {
    name: "Donkey", size: "Medium", ac: 10, hp: "11 (2d8 + 2)", speed: 40, challenge: "1/8",
    scores: [14, 10, 13, 2, 10, 5],
    note: "Donkey uses Mule statistics.",
    features: [
      "Beast of Burden. Use Large size when calculating carrying capacity.",
      "Sure-Footed. Roll Strength and Dexterity saves with advantage to avoid falling prone.",
      "Hooves. +2 melee against one target within 5 ft. Deals 4 (1d4 + 2) bludgeoning.",
    ],
  }],
  ["ID_WOTC_PHB_ITEM_ELEPHANT", {
    name: "Elephant", size: "Huge", ac: 12, hp: "76 (8d12 + 24)", speed: 40, challenge: "4",
    scores: [22, 9, 17, 3, 11, 6],
    note: "Natural armour.",
    features: [
      "Trampling Charge. Move 20 ft or more in a straight line towards a creature and hit it with Gore this turn. It falls prone unless it makes a DC 12 Strength save. If prone, it can be targeted by one Stomp as a bonus action.",
      "Gore. +8 melee against one target within 5 ft. Deals 19 (3d8 + 6) piercing.",
      "Stomp. +8 melee against one prone creature within 5 ft. Deals 22 (3d10 + 6) bludgeoning.",
    ],
  }],
  ["ID_WOTC_PHB_ITEM_HORSE_DRAFT", {
    name: "Horse, Draft", size: "Large", ac: 10, hp: "19 (3d10 + 3)", speed: 40, challenge: "1/4",
    scores: [18, 10, 12, 2, 11, 7],
    features: ["Hooves. +6 melee against one target within 5 ft. Deals 9 (2d4 + 4) bludgeoning."],
  }],
  ["ID_WOTC_PHB_ITEM_HORSE_RIDING", {
    name: "Horse, Riding", size: "Large", ac: 10, hp: "13 (2d10 + 2)", speed: 60, challenge: "1/4",
    scores: [16, 10, 12, 2, 11, 7],
    features: ["Hooves. +5 melee against one target within 5 ft. Deals 8 (2d4 + 3) bludgeoning."],
  }],
  ["ID_WOTC_PHB_ITEM_WARHORSE", {
    name: "Warhorse", size: "Large", ac: 11, hp: "19 (3d10 + 3)", speed: 60, challenge: "1/2",
    scores: [18, 12, 13, 2, 12, 7],
    features: [
      "Trampling Charge. Move 20 ft or more in a straight line towards a creature and hit it with Hooves this turn. It falls prone unless it makes a DC 14 Strength save. If prone, it can be targeted by one more Hooves attack as a bonus action.",
      "Hooves. +6 melee against one target within 5 ft. Deals 11 (2d6 + 4) bludgeoning.",
    ],
  }],
]);

// An imported replacement can reuse every identity field. Match the exact manifest
// path too, never just the file name or a suffix found under imports/.
export function bundledMount2014(item: ParsedElement): MountStats | undefined {
  if (item.declaredBy !== "srd-5.1/items/items-mounts.xml" ||
      item.identity.type !== "Item" || item.identity.source !== "Player’s Handbook") return undefined;
  const stats = mounts.get(item.identity.id);
  return stats?.name === item.identity.name ? stats : undefined;
}
