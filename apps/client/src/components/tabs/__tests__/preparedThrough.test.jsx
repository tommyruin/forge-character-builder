// @vitest-environment happy-dom
// Magic: a class spell a feature already lets the character cast with their slots shows that
// feature in place of the Prepare toggle, keeps Unprepare for a file that prepared it anyway,
// and a 2014-style grant keeps its toggle beside "Known from". The real tab runs against a
// stand-in engine API.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { characters, content } = vi.hoisted(() => ({
  characters: {
    spellcasting: vi.fn(),
    dmGrants: vi.fn(),
    setSpellAlias: vi.fn(),
    customContent: vi.fn(),
    saveCustomDraft: vi.fn(),
    deleteCustomDraft: vi.fn(),
    previewCustomSpell: vi.fn(),
    missingGrants: vi.fn(),
    addSpell: vi.fn(),
    removeSpell: vi.fn(),
    setPrepared: vi.fn(),
  },
  content: { elements: vi.fn(), clearCache: vi.fn() },
}));

vi.mock("../../../api", () => ({ api: { characters, content }, MAGIC_RULE_TYPES: ["Spell"] }));
vi.mock("../../../transport/localStore", () => ({ localStore: { listHomebrew: vi.fn(async () => []), putHomebrew: vi.fn(async () => {}) } }));

import MagicTab from "../MagicTab.jsx";
import { WorkspaceContext } from "../../WorkspaceContext";

function spell(overrides) {
  return {
    id: "ID_SYN_MOONBEAM_WARD",
    name: "Moon Ward",
    source: "Test Book",
    isPrepared: false,
    isChosen: true,
    level: 1,
    school: "Abjuration",
    isRitual: false,
    isConcentration: true,
    isAlwaysPrepared: false,
    castingTime: "1 action",
    components: "V, S",
    range: "Touch",
    duration: "1 hour",
    description: "",
    ...overrides,
  };
}

const caster = (knownSpells) => ({
  identifier: "dru",
  name: "Druid",
  kind: "class",
  ability: "Intelligence",
  attackModifier: 5,
  saveDc: 13,
  requiresPreparation: true,
  allowReplace: false,
  prepareCount: 4,
  currentPreparedCount: 0,
  slotsPerLevel: [4, 3, 0, 0, 0, 0, 0, 0, 0],
  knownSpells,
  maxSpellLevel: 2,
  resource: { mode: "slots", canUseSpellPoints: false },
});

const workspace = {
  id: "Ada",
  busy: false,
  active: true,
  detail: { rulesetMode: "2014", name: "Ada", selectionRules: [] },
  libraryRevision: 0,
  run: (operation) => operation(),
  notify: vi.fn(),
  getCachedResource: (_key, loader) => Promise.resolve().then(loader),
  setCachedResource: vi.fn(),
  resetPrimaryScroll: vi.fn(),
  registerPrimaryScroll: vi.fn(),
  registerDetailsScroll: vi.fn(),
  createLibraryPickerRefreshController: () => ({ request: () => null, cancel: () => {} }),
  ensureLibraryRevisionReady: () => Promise.resolve(),
};

let host;
let root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  characters.spellcasting.mockResolvedValue([caster([spell({})])]);
  characters.dmGrants.mockResolvedValue([]);
  characters.customContent.mockResolvedValue({ entries: [], problems: [] });
  characters.missingGrants.mockResolvedValue([]);
  characters.previewCustomSpell.mockResolvedValue({ attack: null });
  content.elements.mockResolvedValue({ items: [] });
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

async function render() {
  await act(() =>
    root.render(
      <WorkspaceContext.Provider value={workspace}>
        <MagicTab />
      </WorkspaceContext.Provider>,
    ),
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const row = (name) =>
  [...document.querySelectorAll(".fcb-table tbody tr")].find((entry) => entry.textContent.includes(name));

const featCaster = (spells) => ({
  ...caster(spells),
  identifier: "feat",
  name: "Moon Gift",
  kind: "feature",
  requiresPreparation: false,
  slotsPerLevel: [0, 0, 0, 0, 0, 0, 0, 0, 0],
});

describe("a class spell a feature already prepares", () => {
  it("names the feature in place of the Prepare toggle and dims the row", async () => {
    characters.spellcasting.mockResolvedValue([
      caster([spell({ preparedThrough: "Moon Gift" }), spell({ id: "ID_SYN_STAR_SHIELD", name: "Star Shield" })]),
    ]);
    await render();
    const ward = row("Moon Ward");
    expect(ward.querySelector('[data-testid="spell-prepared-through"]').textContent).toBe("Prepared through Moon Gift");
    const labels = [...ward.querySelectorAll("button")].map((entry) => entry.textContent.trim());
    expect(labels).not.toContain("Prepare");
    expect(labels).not.toContain("Unprepare");
    expect(ward.className).toContain("opacity-70");
    // Another spell on the list still prepares.
    expect([...row("Star Shield").querySelectorAll("button")].map((entry) => entry.textContent.trim())).toContain("Prepare");
  });

  it("keeps Unprepare when an older file prepared it anyway", async () => {
    characters.spellcasting.mockResolvedValue([caster([spell({ preparedThrough: "Moon Gift", isPrepared: true, isChosen: true })])]);
    characters.setPrepared.mockResolvedValue([caster([spell({ preparedThrough: "Moon Gift" })])]);
    await render();
    const ward = row("Moon Ward");
    expect(ward.className).not.toContain("opacity-70");
    const unprepare = [...ward.querySelectorAll("button")].find((entry) => entry.textContent.trim() === "Unprepare");
    await act(async () => unprepare.click());
    expect(characters.setPrepared).toHaveBeenCalledWith("Ada", "dru", "ID_SYN_MOONBEAM_WARD", false);
  });

  it("keeps the toggle beside Known from for a grant cast only by its own allowance", async () => {
    characters.spellcasting.mockResolvedValue([
      caster([spell({})]),
      featCaster([spell({ grantedBy: { elementId: "ID_SYN_MOON_GIFT", name: "Moon Gift", isCustom: false } })]),
    ]);
    await render();
    const ward = row("Moon Ward");
    expect(ward.querySelector('[data-testid="spell-known-from-feature"]').textContent).toBe("Known from Moon Gift");
    expect(ward.querySelector('[data-testid="spell-prepared-through"]')).toBeNull();
    expect([...ward.querySelectorAll("button")].map((entry) => entry.textContent.trim())).toContain("Prepare");
  });
});
