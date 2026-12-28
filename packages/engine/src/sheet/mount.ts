import type { ElementLibrary } from "../content/library.js";
import type { ParsedElement } from "../content/parser.js";
import type { CharacterState } from "../character/state.js";
import { isContentAllowedForCharacter } from "../content/access.js";
import { descriptionToText, expandDescriptionReferences } from "../content/description.js";
import { bundledMount2014 } from "./mount-2014.js";
import { companionBaseProficiency } from "../statistics/calculator.js";

const abilities = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];
const signed = (n: number) => n < 0 ? String(n) : `+${n}`;
const setter = (element: ParsedElement, name: string) =>
  element.setters.find((entry) => entry.name === name)?.value.trim() ?? "";

interface MountBlock {
  fields: Record<string, string>;
  features: string[];
  statistics: string[];
}

// A mount is equipment, not a character-granted companion. Never use the
// character's companion bonuses, name or portrait to fill in a missing stat.
export function mountBlock(
  state: CharacterState, library: ElementLibrary, item: ParsedElement, name: string,
): MountBlock | null {
  if (setter(item, "type").toLowerCase() !== "mount") return null;
  const fields: Record<string, string> = {
    companion_name: name, companion_kind: item.identity.name, companion_owner: "Mount",
  };
  const features: string[] = [];
  const statistics: string[] = [];
  const description = expandDescriptionReferences(library, item.descriptionXml);
  const lines = descriptionToText(description).split("\n").map((line) => line.replace(/^•\s*/, "")).filter(Boolean);
  const stat = (label: string) => lines.find((line) => line.startsWith(label + " "))?.slice(label.length + 1) ?? "";
  const capacity = lines.find((line) => /^Carrying Capacity\b/i.test(line));
  if (capacity) statistics.push(capacity);

  const legacy = library.ruleset.get(item.identity.id) === "2014" && isContentAllowedForCharacter(state, library, item)
    ? bundledMount2014(item) : undefined;
  const setScores = (scores: readonly (number | string)[]) => {
    abilities.forEach((ability, index) => {
      const key = ability.slice(0, 3);
      fields[`companion_${key}_score`] = String(scores[index]);
      fields[`companion_${key}_modifier`] = signed(Math.floor((Number(scores[index]) - 10) / 2));
    });
    fields.companion_initiative = fields.companion_dex_modifier!;
  };

  let hp: string;
  let speed: string;
  if (stat("AC") && stat("HP")) {
    // Revised items reference an Information block. Read the printed saves
    // separately: they sometimes differ from the ability modifier.
    fields.companion_build = lines.find((line) => /\bbeast\b/i.test(line)) ?? "";
    fields.companion_armor_class = stat("AC");
    fields.companion_initiative = stat("Initiative").split(" ")[0] ?? "";
    fields.companion_challenge = stat("Challenge").split(" ")[0] ?? "";
    fields.companion_proficiency_bonus = /\bPB\s*([+-]?\d+)/.exec(stat("Challenge"))?.[1] ?? "";
    hp = stat("HP");
    speed = stat("Speed");
    const saves: string[] = [];
    for (const line of lines) {
      const cells = line.split(/\s*\|\s*/);
      for (let i = 0; i + 3 < cells.length; i += 4) {
        const [ability, score, modifier, save] = cells.slice(i, i + 4);
        if (!ability || !/^(STR|DEX|CON|INT|WIS|CHA)$/.test(ability) || !score || !modifier) continue;
        const key = ability.toLowerCase();
        fields[`companion_${key}_score`] = score;
        fields[`companion_${key}_modifier`] = modifier;
        if (save && save !== modifier) saves.push(`${ability} ${save}`);
      }
    }
    if (saves.length) statistics.push(`Saving throws. ${saves.join(", ")}`);
    const start = lines.findIndex((line) => /^(Traits|Actions|Bonus Actions|Reactions)$/.test(line));
    if (start !== -1) features.push(...lines.slice(start));
    for (const line of lines.slice(0, start === -1 ? undefined : start)) {
      if (/^(Senses|Languages|Skills|Immunities|Resistances|Vulnerabilities)\b/.test(line)) statistics.push(line);
    }
  } else if (legacy) {
    hp = legacy.hp;
    speed = `${legacy.speed} ft.`;
    fields.companion_build = `${legacy.size} beast, unaligned`;
    fields.companion_armor_class = String(legacy.ac);
    fields.companion_challenge = legacy.challenge;
    fields.companion_proficiency_bonus = "+2"; // All six have CR 4 or lower.
    setScores(legacy.scores);
    if (legacy.note) statistics.push(legacy.note);
    statistics.push(`Senses. Passive Perception ${10 + Number(fields.companion_wis_modifier)}`, "Languages. None");
    features.push(...legacy.features);
  } else {
    // Older items list only travel data. Use a unique same-book creature,
    // never an identically named entry from a different edition or pack.
    const matches = library.byType.get("Companion")?.filter((entry) =>
      entry.identity.name === item.identity.name && entry.identity.source === item.identity.source &&
      library.ruleset.get(entry.identity.id) === library.ruleset.get(item.identity.id) &&
      isContentAllowedForCharacter(state, library, entry));
    const creature = matches?.length === 1 ? matches[0] : undefined;
    if (!creature) return null;
    const read = (key: string) => setter(creature, key);
    hp = read("hp");
    speed = read("speed");
    fields.companion_build = [read("size"), read("type"), read("alignment")].filter(Boolean).join(" ");
    fields.companion_armor_class = read("ac");
    fields.companion_challenge = read("challenge");
    fields.companion_proficiency_bonus = signed(companionBaseProficiency(creature));
    const scores = abilities.map(read);
    if (scores.some((score) => !/^\d+$/.test(score))) return null;
    setScores(scores);
    for (const key of ["skills", "saves", "senses", "languages", "resistances", "immunities", "vulnerabilities"]) {
      if (read(key)) statistics.push(`${key[0]!.toUpperCase()}${key.slice(1)}. ${read(key)}`);
    }
    for (const key of ["traits", "actions", "reactions"]) {
      for (const id of read(key).split(",")) {
        const feature = library.byId.get(id.trim());
        if (feature) features.push(`${feature.identity.name}. ${descriptionToText(feature.descriptionXml)}`);
      }
    }
  }

  // Incomplete or unfamiliar blocks keep their ordinary item card.
  if (!/^\d+$/.test(fields.companion_armor_class) || !/^\d+\b/.test(hp) || !/^\d+\b/.test(speed) ||
      abilities.some((ability) => !/^\d+$/.test(fields[`companion_${ability.slice(0, 3)}_score`] ?? ""))) return null;
  fields.companion_hp_max = /^\d+/.exec(hp)![0];
  fields.companion_hd = /\((\d+d\d+)/i.exec(hp)?.[1] ?? "";
  fields.companion_speed = speed;
  fields.companion_speed_walking = /^\d+/.exec(speed)![0];
  fields.companion_proficiency = fields.companion_proficiency_bonus;
  return { fields, features, statistics };
}
