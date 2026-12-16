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
 * @param {{ isOptional?: boolean, hasAvailableOptions?: boolean, hasSelection?: boolean }[]} rules
 * @param {{ sectionKey?: string }} [options]
 */
export function hasIncompleteRequiredSelection(rules, options = {}) {
  return rules.some(
    (rule) =>
      !suppressesIncompleteSelectionReminder(rule, options) &&
      !rule.hasSelection,
  );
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
