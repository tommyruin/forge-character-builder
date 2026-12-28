/**
 * Appearance suggestions (surface: /appearance-suggestions?seed=N).
 *
 * The color/age data and the draw layout are embedded here; content has no
 * age/eyes/skin/hair setters. A species may carry name lists and a height and
 * weight table. The picks follow these draw positions, and an unused one is
 * still drawn, so the later ones never move:
 *
 *   species:  d1 hair  d4 name  d5 clan  d6-7 height  d8-9 weight  d10 age
 *             d11 eyes  d15 skin
 *   generic:  d3 eyes  d5 name  d12 age  d15 hair  d24 skin
 */

import type { CharacterState, RegisteredElement } from "../character/state.js";
import type { ElementLibrary } from "../content/library.js";
import type { ParsedElement } from "../content/parser.js";
import { engineError } from "../errors.js";
import { SeededRandom } from "../random/seeded-random.js";

export interface AppearanceSuggestionsDto {
  name: string;
  age: string;
  height: string | null;
  weight: string | null;
  eyes: string;
  skin: string;
  hair: string;
  nameFromRace: boolean;
  ageFromRace: boolean;
  heightWeightFromRace: boolean;
  raceName: string | null;
}

/** The answer when no seed is given. */
const GENERIC_DEFAULTS: AppearanceSuggestionsDto = {
  name: "Alder Yarrow",
  age: "26",
  height: null,
  weight: null,
  eyes: "Violet",
  skin: "Tan",
  hair: "White",
  nameFromRace: false,
  ageFromRace: false,
  heightWeightFromRace: false,
  raceName: null,
};

/** Names for a species without lists of its own, put together from two halves. */
const GIVEN_NAMES = [
  "Alder", "Bettony", "Corwen", "Damson", "Edrick", "Fennimore", "Gwenna", "Hollis", "Isaura", "Joss", "Keziah", "Linnet",
  "Marlo", "Nerys", "Osbert", "Pasco", "Quilla", "Rosalba", "Senna", "Tamsin", "Ulla", "Verity", "Wystan", "Zinnia",
];
const FAMILY_NAMES = [
  "Ashdown", "Barrowby", "Cinderford", "Dunmere", "Eastlake", "Fairwether", "Greaves", "Harrowgate", "Inkpen", "Kettleby",
  "Larkspur", "Mossop", "Northcote", "Oakhanger", "Pennywhistle", "Quarrie", "Ravensdale", "Sedgewick", "Tidewell", "Yarrow",
];

/** Color lists of both layouts. */
const EYE_COLORS = ["Amber", "Blue", "Brown", "Dark Brown", "Green", "Grey", "Hazel", "Violet"];
const SKIN_TONES = ["Bronze", "Brown", "Tan", "Light", "Olive"];
const HAIR_COLORS = ["Auburn", "Black", "Blond", "Brown"];

/** The ages offered to everyone but a dwarf. */
const HUMAN_AGES = ["10", "18", "26", "59", "76", "120", "194", "350"];
/** The ages offered to a dwarf. */
const DWARF_AGES = ["40", "76", "120", "194", "350"];

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

const setterOf = (element: ParsedElement, name: string, type?: string): string | undefined =>
  element.setters.find((setter) => setter.name === name && (type === undefined || setter.attrs?.type === type))?.value;

const listOf = (names: string | undefined): string[] =>
  (names ?? "").split(",").map((name) => name.trim()).filter((name) => name !== "");

/** The registered race and sub race elements (selection-rule wrappers). */
function raceElements(state: CharacterState, library: ElementLibrary): { race: ParsedElement | null; subRace: ParsedElement | null } {
  const found = { race: null as ParsedElement | null, subRace: null as ParsedElement | null };
  const walk = (nodes: RegisteredElement[]): void => {
    for (const node of nodes) {
      if (node.requiredLevel !== undefined && node.registered && node.registered !== "") {
        if (node.type === "Race" && found.race === null) found.race = library.byId.get(node.registered) ?? null;
        if (node.type === "Sub Race" && found.subRace === null) found.subRace = library.byId.get(node.registered) ?? null;
      }
      walk(node.children);
    }
  };
  walk(state.elements);
  return found;
}

function parseHeightInches(value: string): number {
  const match = /^(\d+)'(\d+)\s*"?$/.exec(value.trim());
  if (!match) throw engineError("content-invalid", `unparseable height base '${value}'`);
  return Number(match[1]!) * 12 + Number(match[2]!);
}

function parseWeightPounds(value: string): number {
  const match = /^(\d+)\s*lb\.?$/.exec(value.trim());
  if (!match) throw engineError("content-invalid", `unparseable weight base '${value}'`);
  return Number(match[1]!);
}

function rollDice(rng: SeededRandom, modifier: string): number {
  const trimmed = modifier.trim();
  // A bare integer ("1", the ×1 weight multipliers) is a fixed value, not a
  // roll — it must not consume RNG draws or later picks shift off-sequence.
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const match = /^(\d+)d(\d+)$/.exec(trimmed);
  if (!match) throw engineError("content-invalid", `unparseable dice modifier '${modifier}'`);
  const dice = Number(match[1]!);
  const faces = Number(match[2]!);
  let total = 0;
  for (let i = 0; i < dice; i++) total += rng.nextInt(faces) + 1;
  return total;
}

/** One draw for both halves, so a species' own list and this one take the same number of draws. */
function genericName(rng: SeededRandom): string {
  const pick = rng.nextInt(GIVEN_NAMES.length * FAMILY_NAMES.length);
  return `${GIVEN_NAMES[Math.floor(pick / FAMILY_NAMES.length)]!} ${FAMILY_NAMES[pick % FAMILY_NAMES.length]!}`;
}

function formatHeight(inches: number): string {
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}

/** Builds the suggestion DTO for a character with registered race data. */
function buildWithRace(
  state: CharacterState,
  library: ElementLibrary,
  rng: SeededRandom,
): AppearanceSuggestionsDto {
  const { race, subRace } = raceElements(state, library);
  const raceElement = subRace ?? race;
  const nameElement = race;
  const dwarf = race?.identity.id === "ID_SRD_RACE_DWARF" ? DWARF_AGES : HUMAN_AGES;

  const hair = HAIR_COLORS[rng.nextInt(HAIR_COLORS.length)]!;
  rng.next();
  rng.next();

  const maleNames = nameElement ? setterOf(nameElement, "names", "male") : undefined;
  const clanNames = nameElement ? setterOf(nameElement, "names", "clan") : undefined;
  const namesFormat = nameElement ? setterOf(nameElement, "names-format") : undefined;
  const maleList = listOf(maleNames);
  const clanList = listOf(clanNames);
  const nameFromRace = maleList.length > 0;
  const name = nameFromRace ? maleList[rng.nextInt(maleList.length)]! : genericName(rng);
  const clan = nameFromRace && clanList.length > 0 ? clanList[rng.nextInt(clanList.length)]! : "";
  const fullName = namesFormat && clan !== ""
    ? namesFormat.replaceAll("{{name}}", name).replaceAll("{{clan}}", clan)
    : name;

  // Setters fall back per-name from sub race to race: gnome keeps its
  // height/weight table on the base race while the sub races add none.
  const findSetter = (name: string) =>
    subRace?.setters.find((setter) => setter.name === name) ??
    race?.setters.find((setter) => setter.name === name);
  const heightSetter = findSetter("height");
  const weightSetter = findSetter("weight");
  const heightRoll = heightSetter?.attrs?.modifier ? rollDice(rng, heightSetter.attrs.modifier) : 0;
  const weightRoll = weightSetter?.attrs?.modifier ? rollDice(rng, weightSetter.attrs.modifier) : 0;
  const heightBase = heightSetter ? parseHeightInches(heightSetter.value) : 0;
  const weightBase = weightSetter ? parseWeightPounds(weightSetter.value) : 0;

  const age = dwarf[rng.nextInt(dwarf.length)]!;
  const eyes = EYE_COLORS[rng.nextInt(EYE_COLORS.length)]!;
  rng.next();
  rng.next();
  rng.next();
  const skin = SKIN_TONES[rng.nextInt(SKIN_TONES.length)]!;

  const hasHeightWeight = heightSetter !== undefined && weightSetter !== undefined;
  return {
    name: fullName,
    age,
    height: hasHeightWeight ? formatHeight(heightBase + heightRoll) : null,
    weight: hasHeightWeight ? `${weightBase + heightRoll * weightRoll} lb.` : null,
    eyes,
    skin,
    hair,
    nameFromRace,
    ageFromRace: race !== null,
    heightWeightFromRace: hasHeightWeight,
    raceName: raceElement ? raceElement.identity.name : null,
  };
}

/** Builds the suggestion DTO for a character without race data. */
function buildGeneric(rng: SeededRandom): AppearanceSuggestionsDto {
  rng.next();
  rng.next();
  const eyes = EYE_COLORS[rng.nextInt(EYE_COLORS.length)]!;
  rng.next();
  const name = genericName(rng);
  for (let i = 0; i < 6; i++) rng.next();
  const age = HUMAN_AGES[rng.nextInt(HUMAN_AGES.length)]!;
  rng.next();
  rng.next();
  const hair = HAIR_COLORS[rng.nextInt(HAIR_COLORS.length)]!;
  for (let i = 0; i < 8; i++) rng.next();
  const skin = SKIN_TONES[rng.nextInt(SKIN_TONES.length)]!;
  return {
    name,
    age,
    height: null,
    weight: null,
    eyes,
    skin,
    hair,
    nameFromRace: false,
    ageFromRace: false,
    heightWeightFromRace: false,
    raceName: null,
  };
}

/**
 * Suggests a character appearance from an int32 seed. A null/undefined seed
 * yields the pinned generic defaults; seeds outside the int32 range are
 * invalid (the wire layer maps that to the API validation error).
 */
export function buildAppearanceSuggestions(
  state: CharacterState,
  library: ElementLibrary,
  seed: number | null | undefined,
): AppearanceSuggestionsDto {
  if (seed === null || seed === undefined) return { ...GENERIC_DEFAULTS };
  if (!Number.isInteger(seed) || seed < INT32_MIN || seed > INT32_MAX) {
    throw engineError("invalid-argument", `seed '${seed}' is not a valid int32`);
  }
  const rng = new SeededRandom(seed);
  const { race } = raceElements(state, library);
  return race === null ? buildGeneric(rng) : buildWithRace(state, library, rng);
}
