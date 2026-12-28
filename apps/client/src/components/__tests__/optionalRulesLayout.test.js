import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  RuleList,
  RulesetChangeSummary,
  RulesetSelector,
} from "../tabs/manage/OptionalRulesPanel.jsx";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const manage = read("../tabs/ManageTab.jsx");
const build = read("../tabs/BuildTab.jsx");
const magic = read("../tabs/MagicTab.jsx");
const levelUp = read("../LevelUpFlyout.jsx");
const transport = read("../../transport/engineTransport.ts");

const renderRule = ({ eligible, enabled }) =>
  renderToStaticMarkup(
    createElement(RuleList, {
      title: "Optional Class Features",
      rules: [
        {
          key: "item:test-rule",
          elementId: "ID_TEST_OPTIONAL_RULE",
          name: "Test optional feature",
          source: "Test source",
          eligible,
          enabled,
          unavailableReason: eligible ? null : "Does not apply.",
        },
      ],
      busy: false,
      pendingKey: null,
      onToggle: () => {},
      onInspect: () => {},
    }),
  );

describe("shared optional rules hub", () => {
  it("adds Optional Rules immediately after Character in Manage", () => {
    expect(manage).toMatch(
      /\['character', 'Character'\],\s*\['optional-rules', 'Optional rules'\]/,
    );
    expect(manage).toContain("<OptionalRulesPanel");
  });

  it("tells a second class that was kept from a choice to make again", () => {
    const item = (ruleType, name) => ({
      ruleName: ruleType, ruleType, previousElementId: `ID_TEST_${name}`, previousElementName: name, newElementName: null,
    });
    const kept = item("Multiclass", "Tinker");
    const lost = item("Archetype", "Lantern Guard");
    const summary = (result) => renderToStaticMarkup(createElement(RulesetChangeSummary, { result: { repaired: [], ...result } }));

    const both = summary({ removed: [lost], unresolved: [kept, lost] });
    expect(both).toMatch(/Kept without a match in these rules<\/h4><ul[^>]*><li>Multiclass: Tinker<\/li><\/ul>/);
    expect(both).toMatch(/Needs a new choice<\/h4><ul[^>]*><li>Archetype: Lantern Guard<\/li><\/ul>/);
    expect(both).toContain("Content changes");

    const only = summary({ removed: [], unresolved: [kept] });
    expect(only).not.toContain("Needs a new choice");
    expect(only).not.toContain("Content changes");
  });

  it("offers a per-character all, 2014, or 2024 rules version", () => {
    const markup = renderToStaticMarkup(
      createElement(RulesetSelector, {
        ruleset: {
          mode: "2014",
          availableModes: ["all", "2014", "2024"],
          rules2014Count: 120,
          rules2024Count: 90,
          sharedCount: 30,
        },
        busy: false,
        onChange: () => {},
      }),
    );

    expect(markup).toContain("Rules version");
    expect(markup).toContain("All content");
    expect(markup).toMatch(/checked="" value="2014"/);
    expect(markup).toContain('value="2024"');
    expect(markup).toContain("Applies to this character.");
    expect(markup).toContain("Shared content and unmarked homebrew stay available.");
  });

  it("shows an accessible loading state while changing rules version", () => {
    const markup = renderToStaticMarkup(
      createElement(RulesetSelector, {
        ruleset: {
          mode: "2014",
          availableModes: ["all", "2014", "2024"],
          rules2014Count: 120,
          rules2024Count: 90,
          sharedCount: 30,
        },
        busy: true,
        switching: true,
        onChange: () => {},
      }),
    );

    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('role="status"');
    expect(markup).toContain("Changing rules version…");
    expect(markup).toMatch(/<fieldset[^>]*disabled=""/);
    expect(markup.match(/type="radio"/g)).toHaveLength(3);
  });

  it("saves the rules version as a site-wide default for new characters", () => {
    const ruleset = {
      mode: "2024",
      availableModes: ["all", "2014", "2024"],
      rules2014Count: 120,
      rules2024Count: 90,
      sharedCount: 30,
    };
    const props = {
      ruleset,
      busy: false,
      savingDefault: false,
      onSaveDefault: () => {},
      onChange: () => {},
    };

    const changeable = renderToStaticMarkup(
      createElement(RulesetSelector, { ...props, defaultMode: "2014" }),
    );
    expect(changeable).toContain("Save as default for new characters");
    expect(changeable).toContain("New characters · <strong>2014</strong>");
    expect(changeable).not.toContain('disabled=""');

    const alreadyDefault = renderToStaticMarkup(
      createElement(RulesetSelector, { ...props, defaultMode: "2024" }),
    );
    expect(alreadyDefault).toContain("New characters · <strong>2024</strong>");
    expect(alreadyDefault).toContain('disabled=""');

    // The panel owns the stored default, so the transport applies it on create.
    expect(transport).toContain("readDefaultRulesetMode");
    expect(transport).toContain('invoke(engine, "setRulesetMode", characterId, { mode: rulesetMode })');
  });

  it("keeps grant actions but removes duplicate rule toggles", () => {
    expect(build).toContain("Feat");
    expect(build).not.toContain("Feats (optional rule)");
    expect(magic).not.toContain('data-testid="spell-points-toggle"');
  });

  it("does not silently force multiclassing on while loading characters", () => {
    expect(transport).not.toContain("ensureMulticlassEnabled");
    expect(transport).not.toContain("normalizeAndPersist");
  });

  it("distinguishes a disabled multiclass rule from unmet prerequisites", () => {
    expect(levelUp).toContain("progression.multiclassRuleEnabled");
    expect(levelUp).toContain(
      "Enable Multiclassing under Manage / Optional rules",
    );
  });

  it("renders eligible, unavailable, and stale-enabled controls truthfully", () => {
    const eligible = renderRule({ eligible: true, enabled: false });
    expect(eligible).toContain('role="switch"');
    expect(eligible).not.toContain('disabled=""');
    expect(eligible).toContain('aria-checked="false"');
    expect(eligible).toContain('aria-label="Test optional feature"');

    const unavailable = renderRule({ eligible: false, enabled: false });
    expect(unavailable).toContain('role="switch"');
    expect(unavailable).toContain('disabled=""');
    expect(unavailable).not.toContain('checked=""');
    expect(unavailable).toContain("Does not apply.");

    const staleEnabled = renderRule({ eligible: false, enabled: true });
    expect(staleEnabled).toContain('role="switch"');
    expect(staleEnabled).not.toContain('disabled=""');
    expect(staleEnabled).toContain('aria-checked="true"');
  });
});
