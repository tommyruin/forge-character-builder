/**
 * The conditions a character can be marked with during play. Names only: the
 * Play tab tracks which apply, it does not restate what they do.
 */
export const PLAY_CONDITIONS: readonly string[] = [
  "Blinded",
  "Charmed",
  "Deafened",
  "Frightened",
  "Grappled",
  "Incapacitated",
  "Invisible",
  "Paralyzed",
  "Petrified",
  "Poisoned",
  "Prone",
  "Restrained",
  "Stunned",
  "Unconscious",
];

/**
 * What each level of exhaustion takes off a d20 roll. Only the 2024 rules
 * express exhaustion as a flat penalty; under the 2014 rules (and with both
 * rule sets loaded) the level is tracked and its effects are left to the table.
 */
export function exhaustionD20Penalty(mode: string): number {
  return mode === "2024" ? 2 : 0;
}
