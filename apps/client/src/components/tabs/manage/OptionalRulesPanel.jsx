import { useCallback, useEffect, useState } from "react";
import { api } from "../../../api";
import { useWorkspace } from "../../WorkspaceContext";
import RulesVersion, { rulesLabel } from "../../RulesVersion";
import DescriptionPanel from "../../DescriptionPanel";
import useMobileDescriptionNavigation from "../../../hooks/useMobileDescriptionNavigation";
import {
  InformationButton,
  InspectableItemButton,
} from "../../InspectableItemControls";
import {
  readDefaultRulesetMode,
  writeDefaultRulesetMode,
} from "../../../rulesetPreferences.js";
import { sourceLabel } from "../../sourceLabel";

export function RuleList({
  title,
  rules,
  busy,
  pendingKey,
  onToggle,
  onInspect,
}) {
  if (!rules.length) return null;
  return (
    <section className="fcb-panel">
      <header className="fcb-panel-header">
        <h2 className="fcb-panel-title">{title}</h2>
        <span className="fcb-section-count" title="Enabled for this character" aria-live="polite">
          {rules.filter((rule) => rule.enabled).length} / {rules.length}
        </span>
      </header>
      <div className="fcb-panel-body fcb-divided-list">
        {rules.map((rule) => (
          <div
            key={rule.key}
            className="fcb-optional-rule"
          >
            <InformationButton
              elementId={rule.elementId}
              label={rule.name}
              onInspect={onInspect}
            />
            <InspectableItemButton
              elementId={rule.elementId}
              onInspect={onInspect}
              className="min-w-0 flex-1 text-left"
            >
              <div className="font-semibold">{rule.name}</div>
              <div className="fcb-muted-copy text-xs">
                {[sourceLabel(rule.source), rule.unavailableReason].filter(Boolean).join(" · ")}
              </div>
            </InspectableItemButton>
            <button
              type="button"
              role="switch"
              className={`fcb-switch is-compact${rule.enabled ? " is-on" : ""}`}
              aria-label={rule.name}
              aria-checked={rule.enabled}
              title={rule.enabled ? "Disable" : rule.unavailableReason || "Enable"}
              disabled={
                busy ||
                pendingKey === rule.key ||
                (!rule.eligible && !rule.enabled)
              }
              onClick={() => onToggle(rule)}
            >
              <span className="fcb-switch-knob" />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

export function RulesetSelector({
  ruleset,
  busy,
  switching,
  onChange,
  defaultMode,
  savingDefault,
  onSaveDefault,
}) {
  if (!ruleset) return null;
  const selectedCount =
    ruleset.mode === "2014"
      ? ruleset.rules2014Count
      : ruleset.mode === "2024"
        ? ruleset.rules2024Count
        : null;

  return (
    <section
      className="fcb-panel"
      aria-label="Character rules"
      aria-busy={switching}
    >
      <div className="fcb-panel-body space-y-3">
        <RulesVersion
          name="ruleset-mode"
          value={ruleset.mode}
          modes={ruleset.availableModes}
          disabled={busy || switching}
          onChange={onChange}
        />
        {switching && (
          <p
            className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--fcb-highlight)]"
            role="status"
            aria-live="polite"
          >
            <span
              className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent"
              aria-hidden="true"
            />
            Changing rules version…
          </p>
        )}
        <p className="fcb-muted-copy text-xs">
          Applies to this character. Shared content and unmarked homebrew stay available.
        </p>
        {typeof onSaveDefault === "function" && (
          <div className="fcb-rules-default">
            <span>New characters · <strong>{rulesLabel(defaultMode ?? "all")}</strong></span>
            <button
              type="button"
              className="fcb-button fcb-ruleset-save-default"
              aria-label={savingDefault ? "Saving default rules version" : "Save as default for new characters"}
              disabled={busy || switching || savingDefault || defaultMode === ruleset.mode}
              onClick={onSaveDefault}
            >
              {savingDefault ? "Saving…" : defaultMode === ruleset.mode ? "Default" : "Set default"}
            </button>
          </div>
        )}
        {selectedCount === 0 && (
          <p className="fcb-alert" role="status">
            This character still uses {rulesLabel(ruleset.mode)} mode, but
            no matching content is currently loaded. Add that content or choose
            another mode to recover.
          </p>
        )}
      </div>
    </section>
  );
}

const changeKey = (item) => `${item.ruleType}:${item.ruleName}:${item.previousElementId}`;

export function RulesetChangeSummary({ result }) {
  if (!result) return null;
  // A second class with no match is reported, but nothing of it is removed.
  const removed = new Set(result.removed?.map(changeKey));
  const kept = result.unresolved?.filter((item) => !removed.has(changeKey(item)));
  const open = result.unresolved?.filter((item) => removed.has(changeKey(item)));
  const rows = [
    ["Repaired automatically", result.repaired],
    ["Kept without a match in these rules", kept],
    ["Needs a new choice", open],
  ].filter(([, items]) => items?.length);
  if (!rows.length) {
    return (
      <p className="fcb-alert" role="status">
        Rules version changed. No active choices needed repair.
      </p>
    );
  }
  return (
    <section className="fcb-alert space-y-3" aria-live="polite">
      <h3 className="font-semibold">Rules version changed</h3>
      {rows.map(([title, items]) => (
        <div key={title}>
          <h4 className="text-sm font-semibold">{title}</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {items.map((item) => (
              <li key={`${title}:${item.ruleName}:${item.previousElementId}`}>
                {item.ruleName}: {item.previousElementName}
                {item.newElementName ? ` → ${item.newElementName}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {open?.length > 0 && (
        <p className="text-xs">
          Unresolved choices were also added to Content changes so they can be
          reviewed later.
        </p>
      )}
    </section>
  );
}

export default function OptionalRulesPanel() {
  const { id, busy, run, notify, mutationTick, registerDetailsScroll } =
    useWorkspace();
  const [rules, setRules] = useState(null);
  const [ruleset, setRuleset] = useState(null);
  const [rulesetResult, setRulesetResult] = useState(null);
  const [error, setError] = useState(null);
  const [pendingKey, setPendingKey] = useState(null);
  const [switchingRuleset, setSwitchingRuleset] = useState(false);
  const [defaultRulesetMode, setDefaultRulesetMode] = useState(null);
  const [savingDefaultRuleset, setSavingDefaultRuleset] = useState(false);
  const [inspected, setInspected] = useState(null);
  const { inspect: inspectItem, descriptionPanelProps } =
    useMobileDescriptionNavigation({
      onInspect: setInspected,
      registerDetailsScroll,
    });

  const refresh = useCallback(() => {
    return Promise.all([
      api.characters.optionalRules(id),
      api.characters.ruleset(id),
    ])
      .then(([nextRules, nextRuleset]) => {
        setRules(nextRules);
        setRuleset(nextRuleset);
        setError(null);
      })
      .catch((caught) => setError(caught.message));
  }, [id]);

  useEffect(() => {
    void refresh();
  }, [refresh, mutationTick]);

  // The site-wide default is stored outside the character, so it is read once
  // rather than on every mutation tick.
  useEffect(() => {
    let live = true;
    readDefaultRulesetMode()
      .then((mode) => {
        if (live) setDefaultRulesetMode(mode);
      })
      .catch(() => {
        // A browser that cannot read the default simply has none to show.
      });
    return () => {
      live = false;
    };
  }, []);

  const toggle = async (rule) => {
    setPendingKey(rule.key);
    try {
      await run(() =>
        api.characters.setCharacterControl(id, rule.key, !rule.enabled),
      );
      await refresh();
    } catch {
      // The workspace banner owns mutation errors; the unchanged row remains truthful.
    } finally {
      setPendingKey(null);
    }
  };

  const changeRuleset = async (mode) => {
    if (!ruleset || mode === ruleset.mode) return;
    const incompatible =
      mode === "2014"
        ? ruleset.incompatibleWith2014
        : mode === "2024"
          ? ruleset.incompatibleWith2024
          : [];
    const preview = incompatible?.length
      ? `\n\nActive choices to check:\n${incompatible
          .map((item) => `• ${item.ruleName}: ${item.previousElementName}`)
          .join("\n")}`
      : "";
    const confirmed = window.confirm(
      `Switch this character to ${rulesLabel(mode)}? ` +
        "Exact 2014/2024 equivalents will be repaired automatically. " +
        "Choices without one exact match will be removed and listed for review. " +
        "A second class without a match is kept as it is." +
        preview,
    );
    if (!confirmed) return;
    setRulesetResult(null);
    setSwitchingRuleset(true);
    try {
      await new Promise((resolve) => {
        if (typeof window.requestAnimationFrame === "function") {
          window.requestAnimationFrame(() => resolve());
          return;
        }
        window.setTimeout(resolve, 0);
      });
      const result = await run(() => api.characters.setRuleset(id, mode));
      setRulesetResult(result);
      await refresh();
    } catch {
      // The workspace banner owns mutation errors and the saved mode is unchanged.
    } finally {
      setSwitchingRuleset(false);
    }
  };

  const saveDefaultRuleset = async () => {
    if (!ruleset?.mode || ruleset.mode === defaultRulesetMode) return;
    setSavingDefaultRuleset(true);
    setError(null);
    try {
      const next = await writeDefaultRulesetMode(ruleset.mode);
      setDefaultRulesetMode(next);
      notify?.(
        `New characters will start in ${rulesLabel(next)} mode.`,
      );
    } catch (caught) {
      setError(caught.message);
    } finally {
      setSavingDefaultRuleset(false);
    }
  };

  const options = rules?.filter((rule) => rule.kind === "option") ?? [];
  const classFeatures =
    rules?.filter((rule) => rule.kind === "optional-class-feature") ?? [];

  return (
    <div className="fcb-two-panel-grid">
      <div className="space-y-4">
        {error && <p className="fcb-alert">{error}</p>}
        <RulesetSelector
          ruleset={ruleset}
          busy={busy}
          switching={switchingRuleset}
          onChange={changeRuleset}
          defaultMode={defaultRulesetMode}
          savingDefault={savingDefaultRuleset}
          onSaveDefault={saveDefaultRuleset}
        />
        <RulesetChangeSummary result={rulesetResult} />
        {!rules && !error && (
          <p className="fcb-empty-copy">Loading rules…</p>
        )}
        <RuleList
          title="Rules"
          rules={options}
          busy={busy}
          pendingKey={pendingKey}
          onToggle={toggle}
          onInspect={inspectItem}
        />
        <RuleList
          title="Optional Class Features"
          rules={classFeatures}
          busy={busy}
          pendingKey={pendingKey}
          onToggle={toggle}
          onInspect={inspectItem}
        />
        {rules && options.length === 0 && classFeatures.length === 0 && (
          <p className="fcb-empty-copy">No optional rules are loaded.</p>
        )}
      </div>
      <DescriptionPanel
        {...descriptionPanelProps}
        elementId={inspected}
        placeholder="Select a rule to read its description."
        returnLabel="Back to optional rules"
        detailsLabel="Optional rule details"
      />
    </div>
  );
}
