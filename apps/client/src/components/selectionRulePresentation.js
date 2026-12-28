import { elementTypeLabel } from "./elementTypeLabels.js";

function normalizeLabel(value) {
  return (value ?? "").trim().toLowerCase();
}

/**
 * @param {{ isOptional?: boolean, hasAvailableOptions?: boolean }} rule
 * @param {{ sectionKey?: string }} [options]
 */
export function suppressesIncompleteSelectionReminder(
  rule,
  { sectionKey } = {},
) {
  return Boolean(
    rule.isOptional ||
      rule.hasAvailableOptions === false ||
      sectionKey === "other",
  );
}

/**
 * The 1-based slots whose pick is content the library does not have. The
 * character's file keeps such a pick, so the rule reports a selection, but it
 * has no name and does nothing until its content is imported.
 * @param {any} rule
 * @returns {number[]}
 */
export function missingPicks(rule) {
  if (!rule.wasInvalidated) return [];
  const names = rule.selectedElementNames ?? [];
  return (rule.selectedElementIds ?? []).flatMap((id, index) =>
    id && names[index] == null ? [index + 1] : [],
  );
}

// A grouped rule's hasSelection means *any* slot is filled. Count the
// actual picks so one of two languages never clears the reminder, and leave
// out the ones whose content is missing.
export function requiredChoices(rules, options = {}) {
  let total = 0;
  let done = 0;
  let firstMissing = null;
  for (const rule of rules) {
    if (suppressesIncompleteSelectionReminder(rule, options)) continue;
    const count = Math.max(1, rule.selectionCount ?? 1);
    const made = count === 1
      ? Number(Boolean(rule.hasSelection))
      : Math.min(count, (rule.selectedElementIds ?? []).filter(Boolean).length);
    const filled = made - missingPicks(rule).length;
    total += count;
    done += filled;
    if (filled < count) firstMissing ??= rule;
  }
  return { total, done, firstMissing };
}

export function hasIncompleteRequiredSelection(rules, options = {}) {
  return Boolean(requiredChoices(rules, options).firstMissing);
}

export function shouldShowSelectionOptionsLoading({ isMulti, options, error }) {
  return !isMulti && options == null && !error;
}

/**
 * @param {any} rule
 * @param {{ sectionLabel?: string, showRuleType?: boolean }} [options]
 */
export function getSelectionRulePresentation(
  rule,
  { sectionLabel, showRuleType = true } = {},
) {
  const count = Math.max(1, rule.selectionCount ?? 1);
  const isMulti = count > 1;
  // A rule named after its own type ("Race") reads with the app's word for it ("Species").
  const typeLabel = elementTypeLabel(rule.type);
  const named = rule.name && rule.name !== rule.type ? rule.name : null;
  const title = named || typeLabel || "Choice";
  const duplicatesSection =
    normalizeLabel(title) === normalizeLabel(sectionLabel) &&
    normalizeLabel(typeLabel) === normalizeLabel(sectionLabel);
  const displayTitle = duplicatesSection ? "Choose one" : title;
  const includeRuleType =
    showRuleType &&
    rule.type &&
    !duplicatesSection &&
    normalizeLabel(typeLabel) !== normalizeLabel(displayTitle);

  return {
    count,
    isMulti,
    displayTitle,
    // "Choose one" is an instruction standing in for a name the surrounding
    // section already shows, not a label for the rule. Callers that can show
    // the answer instead should drop it once there is one.
    isPlaceholderTitle: duplicatesSection,
    metaParts: [
      ...(includeRuleType ? [typeLabel] : []),
      ...(rule.requiredLevel > 1 ? [`Level ${rule.requiredLevel}`] : []),
      ...(rule.isOptional ? ["Optional"] : []),
      ...(isMulti ? [`Pick ${count}`] : []),
    ],
  };
}
