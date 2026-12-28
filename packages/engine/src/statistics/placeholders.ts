/**
 * The `{{stat}}` placeholders content writes into sheet text and usage lines:
 * "{{favored enemy:usage}}/Long Rest" reads "2/Long Rest".
 *
 * A placeholder takes its statistic's number. Where there is none it takes the
 * inline (text-valued) statistic of that name, so the chosen draconic ancestry's
 * damage type fills in as its word. One that names neither stays as written.
 */

const PLACEHOLDER = /\{\{([^}]+)\}\}/g;

export function fillPlaceholders(
  text: string,
  values: Readonly<Record<string, number>>,
  inline?: Readonly<Record<string, string>>,
): string {
  return text.replace(PLACEHOLDER, (written, name: string) => {
    const key = name.trim();
    const value = values[key];
    if (typeof value === "number" && Number.isFinite(value)) return `${value}`;
    return inline?.[key.toLowerCase()] ?? written;
  });
}

/** A usage line filled in, or null when a placeholder is left over: a raw one tells a player nothing. */
export function filledUsage(usage: string, values: Readonly<Record<string, number>>): string | null {
  const text = fillPlaceholders(usage, values);
  return text.search(PLACEHOLDER) === -1 ? text : null;
}
