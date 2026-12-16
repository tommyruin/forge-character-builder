// @vitest-environment happy-dom
// Magic: Remove sits on the one row the engine marks as holding a DM grant
// (`dmGrant`). A Wizard who knows a spell in their own spellbook keeps no
// Remove because a Sorcerer was granted the same spell, and a feature caster's
// spells never carry one. The real tab runs against a stand-in engine API.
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
    id: "ID_SYN_STAR_SHIELD",
    name: "Star Shield",
    source: "Test Book",
    isPrepared: false,
    isChosen: true,
    level: 1,
    school: "Abjuration",
    isRitual: false,
    isConcentration: false,
    isAlwaysPrepared: false,
    castingTime: "1 reaction",
    components: "V, S",
    range: "Self",
    duration: "1 round",
    description: "",
    ...overrides,
  };
}

const caster = (identifier, name, knownSpells, overrides = {}) => ({
  identifier,
  name,
  kind: "class",
  ability: "Intelligence",
  attackModifier: 5,
  saveDc: 13,
  requiresPreparation: false,
  allowReplace: false,
  prepareCount: 0,
  currentPreparedCount: 0,
  slotsPerLevel: [4, 3, 0, 0, 0, 0, 0, 0, 0],
  knownSpells,
  maxSpellLevel: 2,
  resource: { mode: "slots", canUseSpellPoints: false },
  ...overrides,
});

const slotless = { kind: "feature", slotsPerLevel: [0, 0, 0, 0, 0, 0, 0, 0, 0] };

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
  characters.spellcasting.mockResolvedValue([
    caster("wiz", "Wizard", [spell({}), spell({ id: "ID_SYN_FROST_DART", name: "Frost Dart" })]),
    caster("sor", "Sorcerer", [spell({ isAlwaysPrepared: true, dmGrant: true })]),
    caster("gift", "Moon Gift", [spell({ id: "ID_SYN_MOON_WARD", name: "Moon Ward", isAlwaysPrepared: true })], slotless),
    caster("additional:granted", "Additional Spells", [spell({ id: "ID_SYN_MEND_FLESH", name: "Mend Flesh", isAlwaysPrepared: true, dmGrant: true })], slotless),
  ]);
  characters.removeSpell.mockResolvedValue([caster("wiz", "Wizard", [spell({})])]);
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
  await settle();
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function openCaster(name) {
  const tab = [...document.querySelectorAll(".fcb-magic-tabs button")].find((entry) =>
    entry.querySelector(".fcb-tab-label--full")?.textContent.includes(name),
  );
  if (tab === undefined) throw new Error(`no tab for ${name}`);
  await act(async () => tab.click());
  await settle();
}

const row = (name) =>
  [...document.querySelectorAll(".fcb-table tbody tr")].find((entry) => entry.textContent.includes(name));
const removeOf = (name) => row(name)?.querySelector(`[aria-label="Remove ${name}"]`) ?? null;

describe("removing a DM-granted spell", () => {
  it("offers Remove only on the row the engine marks", async () => {
    await render();
    await openCaster("Wizard");
    expect(row("Star Shield")).toBeDefined();
    expect(removeOf("Star Shield")).toBeNull();
    expect(removeOf("Frost Dart")).toBeNull();

    await openCaster("Sorcerer");
    expect(removeOf("Star Shield")).not.toBeNull();

    await openCaster("Moon Gift");
    expect(row("Moon Ward")).toBeDefined();
    expect(removeOf("Moon Ward")).toBeNull();

    await openCaster("Additional Spells");
    expect(removeOf("Mend Flesh")).not.toBeNull();
    // The mark comes with the spell list; the grant list is not consulted.
    expect(characters.dmGrants).not.toHaveBeenCalled();
  });

  it("removes the grant by spell id", async () => {
    await render();
    await openCaster("Sorcerer");
    await act(async () => removeOf("Star Shield").click());
    expect(characters.removeSpell).toHaveBeenCalledWith("Ada", "ID_SYN_STAR_SHIELD");
  });
});
