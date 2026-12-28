import { describe, expect, it, vi } from "vitest";
import type { ContentElementsQueryDto, CustomEntryDraft, CustomPackDraft, EngineClient, TrackerDef } from "@forge-cb/api";
import { createEngineApi, type EngineTransportOptions } from "../engineTransport.js";
import { forgetPlayData, playStoreFor } from "../../play/playStore.js";

// A host's users may hold packages written under its earlier format token;
// the shell lists those, and the importer accepts them. This file runs with
// one such legacy token configured.
vi.mock("../../storageNames.js", async (importOriginal) => {
  const original = (await importOriginal()) as {
    resolveStorageNames: (storage: unknown) => { acceptedPackageTokens: readonly string[] };
  };
  const names = original.resolveStorageNames({ legacyPackageTokens: ["legacy-character-package"] });
  return { ...original, ACCEPTED_CHARACTER_PACKAGE_TOKENS: names.acceptedPackageTokens };
});

type TestStore = NonNullable<EngineTransportOptions["store"]>;

function fakeStore() {
  const characters = new Map<string, Record<string, unknown>>();
  return {
    listCharacters: vi.fn(async () => [...characters.values()]),
    getCharacter: vi.fn(async (id: string) => characters.get(id)),
    putCharacter: vi.fn(async (record: Record<string, unknown>) => characters.set(String(record.id), record)),
    deleteCharacter: vi.fn(async (id: string) => characters.delete(id)),
    listContent: vi.fn(async () => []),
    putContentBatch: vi.fn(async () => undefined),
    deleteContentBatch: vi.fn(async () => []),
    listContentSources: vi.fn(async () => []),
    replaceContentSource: vi.fn(async () => []),
    removeContentSource: vi.fn(async () => []),
    removeContentSources: vi.fn(async () => []),
    clearFastStartData: vi.fn(async () => undefined),
    getMeta: vi.fn(async () => []),
  } as unknown as TestStore;
}

function fakeClient() {
  const calls: Array<[string, ...unknown[]]> = [];
  let detail = { id: "Ada", name: "Ada", race: "", class: "", background: "", level: 1 };
  const methods = [
    "boot", "createCharacter", "getCharacter", "deleteCharacter", "setCharacterSources",
    "getCharacterSources", "exportCharacterXml", "importCharacterXml", "contentStatus",
    "contentSources", "equipmentCategories", "contentElements", "contentElement", "getElementSource", "checkPackContent", "getPackChoiceImpact", "ingestUploaded", "removeUploaded", "patchHomebrew",
    "setPortrait", "removePortrait", "updateDetails", "setAbilities", "getSelectionOptions",
    "setSelection", "clearSelection", "getOptionalRules", "getRulesetMode", "setRulesetMode", "getCharacterAdjustments",
    "setCharacterControl", "getStatistics", "levelUp", "levelUpTo", "levelDown", "delevel", "undoDelevel",
    "setHitPointRoll", "getProgression", "getSpellcasting", "setPrepared", "getSpellBrowse",
    "addGrantedSpell", "removeGrantedSpell", "addGrantedFeat", "removeGrantedFeat",
    "addGrantedAbilityScore", "removeGrantedAbilityScore", "getCompanion", "setCompanionName",
    "setCompanionPortrait", "removeCompanionPortrait",
    "getDmGrants", "getCustomContent", "saveCustomDraft", "deleteCustomDraft", "promoteCustomDraft",
    "getChoiceIdentityImpact", "previewCustomItem", "previewCustomSpell", "getMissingGrants", "setSpellAlias", "setItemDetails",
    "getResources", "setTrackerUsed", "setTrackerTracked", "setResourceSwitch", "restCharacter", "saveManualTracker", "deleteManualTracker",
    "getInventory", "getItemBaseOptions", "addItem", "removeItem", "setItemAmount", "extractItem", "equipItem",
    "setItemStorage", "attuneItem", "setItemPresentation", "setItemCards", "setCoins", "getAttacks", "getAttackOptions", "createAttack", "updateAttack",
    "setAttackVisibility", "moveAttack", "deleteAttack", "generateSheet",
    "getAppearanceSuggestions",
  ];
  const client: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const method of methods) {
    client[method] = vi.fn(async (...args: unknown[]) => {
      calls.push([method, ...args]);
      if (method === "createCharacter") {
        detail = { ...detail, id: String(args[0]), name: String(args[0]) };
        return detail;
      }
      if (method === "boot") return { elementCount: 1, sourceCount: 1, fileCount: 1, typeCounts: { Race: 1 } };
      if (method === "removeUploaded") return { elementCount: 1 };
      if (method === "getCharacter") return detail;
      if (method === "exportCharacterXml") return { base64: "PGNoYXJhY3Rlcj48L2NoYXJhY3Rlcj4=" };
      if (method === "contentStatus") return { elementCount: 1, sourceCount: 1, fileCount: 1, typeCounts: { Race: 1 } };
      if (method === "contentSources") return [{ id: "core", name: "Core", source: "Core" }];
      if (method === "equipmentCategories") {
        return [{
          key: "magic-weapons",
          label: "Magic Weapons",
          elementType: "Magic Item",
          itemCategory: null,
          equipSetter: "weapon",
        }];
      }
      if (method === "setCharacterSources") {
        return {
          groups: [{ name: "Wizards of the Coast", canToggle: true, sources: [] }],
          restrictedSourceIds: ["supplement"],
          unavailableRestrictedSourceIds: [],
        };
      }
      if (method === "getStatistics") return { values: {} };
      if (method === "getDmGrants") return [];
      if (method === "generateSheet") return { characterId: "Ada", mode: "lite", pageCount: 1, pages: [], formValues: {} };
      if (method === "getSelectionOptions" || method === "getOptionalRules" || method === "getCharacterAdjustments" || method === "getSpellcasting" || method === "getAttacks") return [];
      if (method === "getCompanion") return null;
      return detail;
    });
  }
  return { client: client as unknown as EngineClient, calls };
}

function contentFile(name: string, body = `<elements id="${name}" />`) {
  return {
    name,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer,
  };
}

function statefulContentHarness() {
  const { client } = fakeClient();
  const engine = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const store = fakeStore();
  let records: Array<Record<string, unknown>> = [];
  let failNextReplace = false;
  const liveFiles = new Map<string, string>();

  engine.ingestUploaded = vi.fn(async (request: { files: Array<{ path: string; base64: string }> }) => {
    for (const file of request.files) liveFiles.set(file.path, file.base64);
    return { elementCount: liveFiles.size };
  });
  engine.removeUploaded = vi.fn(async (request: { paths: string[] }) => {
    for (const path of request.paths) liveFiles.delete(path);
    return { elementCount: liveFiles.size };
  });
  // The authoritative boot pass replaces the installed set with bundled +
  // the request's uploaded files (single rebuild).
  engine.boot = vi.fn(async (request?: { contentUrl?: string; files?: Array<{ path: string; base64: string }> }) => {
    if (typeof request?.contentUrl === "string" && Array.isArray(request.files)) {
      liveFiles.clear();
      for (const file of request.files) liveFiles.set(file.path, file.base64);
    }
    return { elementCount: Math.max(1, liveFiles.size), sourceCount: 1, fileCount: liveFiles.size, typeCounts: { Race: 1 } };
  });

  let sources: Array<Record<string, unknown>> = [];

  store.listContent = vi.fn(async () => records.map((record) => ({ ...record })));
  store.listContentWithRevision = async () => ({ records: await store.listContent(), revision: 1 });
  store.addCharacterPackage = vi.fn(async (character, { files, drafts, source }) => {
    await store.putCharacter(character);
    for (const { pack } of drafts) await store.putHomebrew(pack);
    records = [...records.filter((old) => !files.some((file: { path: string }) => file.path === old.path)), ...files];
    if (source) sources.push(source);
  });
  store.listContentSources = vi.fn(async () => sources.map((source) => ({ ...source })));
  store.putContentBatch = vi.fn(async (next: Array<Record<string, unknown>>) => {
    records = [...records, ...next.map((record) => ({ ...record }))];
  });
  store.deleteContentBatch = vi.fn(async (paths: string[]) => {
    const pathSet = new Set(paths);
    const removed = records.filter((record) => pathSet.has(String(record.path)));
    records = records.filter((record) => !pathSet.has(String(record.path)));
    return removed;
  });
  store.replaceContentSource = vi.fn(async (source: Record<string, unknown>, next: Array<Record<string, unknown>>) => {
    if (failNextReplace) {
      failNextReplace = false;
      throw new Error("persistence failed");
    }
    const previous = records.filter((record) => record.sourceId === source.id);
    records = [
      ...records.filter((record) => record.sourceId !== source.id),
      ...next.map((record) => ({ ...record, sourceId: source.id })),
    ];
    sources = [...sources.filter((tracked) => tracked.id !== source.id), { ...source }];
    return previous;
  });
  store.removeContentSource = vi.fn(async (sourceId: string) => {
    const removed = records.filter((record) => record.sourceId === sourceId);
    records = records.filter((record) => record.sourceId !== sourceId);
    sources = sources.filter((tracked) => tracked.id !== sourceId);
    return removed;
  });
  store.removeContentSources = vi.fn(async (sourceIds: string[]) => {
    const ids = new Set(sourceIds);
    const removed = records.filter((record) => ids.has(String(record.sourceId)));
    records = records.filter((record) => !ids.has(String(record.sourceId)));
    sources = sources.filter((tracked) => !ids.has(String(tracked.id)));
    return removed;
  });

  return {
    client,
    store,
    liveFiles,
    failNextPersistence() {
      failNextReplace = true;
    },
  };
}

describe("typed FCB nested adapter", () => {
  it("replays persisted uploaded content after the bundled baseline boots", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    store.listContent = vi.fn(async () => [
      { path: "imports/uploaded/rules.xml", base64: "PGVsZW1lbnRzIC8+" },
    ]);
    const api = createEngineApi({ client, store });

    await api.content.status();

    expect(store.listContent).toHaveBeenCalled();
    const bootWithFiles = calls.find(
      ([method, request]) =>
        method === "boot" && typeof request === "object" && request !== null && Array.isArray((request as { files?: unknown[] }).files),
    );
    expect(bootWithFiles).toBeDefined();
    expect((bootWithFiles![1] as { files: unknown[] }).files).toContainEqual({
      path: "imports/uploaded/rules.xml",
      base64: "PGVsZW1lbnRzIC8+",
    });
  });

  it("waits for the bundled content before querying selection options", async () => {
    const { client, calls } = fakeClient();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ files: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const api = createEngineApi({ client, store: fakeStore() });
      await api.characters.create("Ada");
      await api.characters.selectionOptions("Ada", "race-rule");

      const contentBootIndex = calls.findIndex(
        ([method, request]) => method === "boot" && typeof request === "object" && request !== null && "contentUrl" in request,
      );
      const selectionIndex = calls.findIndex(([method]) => method === "getSelectionOptions");
      expect(contentBootIndex).toBeGreaterThanOrEqual(0);
      expect(selectionIndex).toBeGreaterThan(contentBootIndex);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("waits for bundled and persisted content before restoring a saved character", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    store.getCharacter = vi.fn(async () => ({
      id: "Ada",
      xml: "<character><display-properties><name>Ada</name></display-properties></character>",
      summary: { id: "Ada", name: "Ada" },
    }));
    store.listContent = vi.fn(async () => [
      { path: "imports/uploaded/rules.xml", base64: "PGVsZW1lbnRzIC8+" },
    ]);
    const api = createEngineApi({ client, store });

    await api.characters.get("Ada");

    const persistedContentIndex = calls.findIndex(
      ([method, request]) =>
        method === "boot" && typeof request === "object" && request !== null && Array.isArray((request as { files?: unknown[] }).files),
    );
    const restoreIndex = calls.findIndex(([method]) => method === "importCharacterXml");
    expect(persistedContentIndex).toBeGreaterThanOrEqual(0);
    expect(restoreIndex).toBeGreaterThan(persistedContentIndex);
  });

  it("reconstructs the same character canonically through ten invalidation cycles", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    store.getCharacter = vi.fn(async () => ({
      id: "Ada",
      xml: "<character><display-properties><name>Ada</name></display-properties></character>",
      summary: { id: "Ada", name: "Ada" },
    }));
    const api = createEngineApi({ client, store });
    const snapshots = [];

    for (let cycle = 0; cycle < 10; cycle += 1) {
      api.characters.invalidateLoadedCharacter();
      snapshots.push(await api.characters.get("Ada"));
    }

    expect(snapshots).toHaveLength(10);
    for (const snapshot of snapshots.slice(1)) expect(snapshot).toEqual(snapshots[0]);
  });

  it("persists a direct progression DTO that has no character id", async () => {
    const { client } = fakeClient();
    // Only the transport's handling of a result without an id is under test, so a bare progression will do.
    client.setHitPointRoll = vi.fn(async () => ({ classes: [], levelHistory: [] })) as unknown as EngineClient["setHitPointRoll"];
    const store = fakeStore();
    store.getCharacter = vi.fn(async () => ({
      id: "Ada",
      xml: "<character />",
      summary: { id: "Ada", name: "Ada" },
    }));
    const api = createEngineApi({ client, store });

    await expect(api.characters.setHitPointRoll("Ada", "fighter", 2, 8)).resolves.toEqual({
      classes: [],
      levelHistory: [],
    });
    // Mutations return before the debounced IndexedDB write lands; the flush
    // drains it deterministically.
    await api.characters.flushPendingSaves();
    expect(store.putCharacter).toHaveBeenCalled();
  });

  it("removes the cached Play store and its saved records when a character is deleted", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    store.deleteMeta = vi.fn(async () => undefined);
    const api = createEngineApi({ client, store });
    const storage = { get: store.getMeta, put: store.putMeta, delete: store.deleteMeta };
    await api.characters.create("Ada");
    const original = playStoreFor("Ada", storage);
    await api.characters.remove("Ada");
    expect(store.deleteMeta).toHaveBeenCalledWith("play:Ada");
    expect(store.deleteMeta).toHaveBeenCalledWith("playlog:Ada");
    await api.characters.create("Ada");
    expect(playStoreFor("Ada", storage)).not.toBe(original);
    await forgetPlayData("Ada", storage);
  });

  describe("manual save", () => {
    const putCalls = (store: TestStore): number => (store.putCharacter as ReturnType<typeof vi.fn>).mock.calls.length;

    async function manualSaveApi() {
      const { client } = fakeClient();
      const store = fakeStore();
      const api = createEngineApi({ client, store });
      await api.characters.create("Ada");
      (store.putCharacter as ReturnType<typeof vi.fn>).mockClear();
      await api.characters.setAutosaveEnabled(false);
      return { api, client, store };
    }

    it("holds a mutation in memory while autosave is off and writes it on saveCharacter", async () => {
      vi.useFakeTimers();
      try {
        const { api, store } = await manualSaveApi();
        await api.characters.updateDetails("Ada", { name: "Ada" });
        await vi.advanceTimersByTimeAsync(2000);
        expect(putCalls(store)).toBe(0);
        expect(api.characters.hasUnsavedChanges("Ada")).toBe(true);
        expect(api.characters.hasUnsavedChanges()).toBe(true);

        await api.characters.saveCharacter("Ada");
        expect(putCalls(store)).toBe(1);
        expect(api.characters.hasUnsavedChanges("Ada")).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("defers durability-critical mutations too while autosave is off", async () => {
      const { api, store } = await manualSaveApi();
      await api.characters.setPortrait("Ada", "AA==");
      expect(putCalls(store)).toBe(0);
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(true);
    });

    it("flushPendingSaves still writes dirty characters while autosave is off", async () => {
      const { api, store } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      await api.characters.flushPendingSaves();
      expect(putCalls(store)).toBe(1);
      expect(api.characters.hasUnsavedChanges()).toBe(false);
    });

    it("re-enabling autosave writes every dirty character", async () => {
      const { api, store } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      await api.characters.setAutosaveEnabled(true);
      expect(putCalls(store)).toBe(1);
      expect(api.characters.hasUnsavedChanges()).toBe(false);
      expect(api.characters.getAutosaveEnabled()).toBe(true);
    });

    it("notifies unsaved-change subscribers on the dirty and clean transitions", async () => {
      const { api } = await manualSaveApi();
      const seen: string[][] = [];
      const unsubscribe = api.characters.onUnsavedChange((ids: string[]) => seen.push(ids));
      // The undo history publishes too, so compare the distinct unsaved sets.
      const transitions = (): string[][] =>
        seen.filter((ids, index) => index === 0 || JSON.stringify(ids) !== JSON.stringify(seen[index - 1]));
      expect(transitions()).toEqual([[]]);
      await api.characters.updateDetails("Ada", { name: "Ada" });
      await api.characters.updateDetails("Ada", { name: "Ada" });
      expect(transitions()).toEqual([[], ["Ada"]]);
      await api.characters.saveCharacter("Ada");
      expect(transitions()).toEqual([[], ["Ada"], []]);
      unsubscribe();
    });

    it("keeps a character dirty when it is edited while a save is in flight", async () => {
      const { api, store } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      // The save stores the document the edit left held; the store is what holds it up.
      (store.putCharacter as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
        await gate;
      });
      const saving = api.characters.saveCharacter("Ada");
      await Promise.resolve();
      await api.characters.updateDetails("Ada", { name: "Ada Two" });
      release();
      await saving;
      expect(putCalls(store)).toBe(1);
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(true);
    });

    it("discardUnsavedChanges clears the flag and reloads the stored copy on the next get", async () => {
      const { api, client } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      (client.importCharacterXml as unknown as ReturnType<typeof vi.fn>).mockClear();
      api.characters.discardUnsavedChanges("Ada");
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(false);
      await api.characters.get("Ada");
      expect(client.importCharacterXml).toHaveBeenCalledTimes(1);
    });

    it("remove and invalidateLoadedCharacter drop the dirty flags", async () => {
      const { api } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      api.characters.invalidateLoadedCharacter();
      expect(api.characters.hasUnsavedChanges()).toBe(false);
      await api.characters.updateDetails("Ada", { name: "Ada" });
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(true);
      await api.characters.remove("Ada");
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(false);
    });

    const decodeArg = (value: unknown): string => Buffer.from(String(value), "base64").toString("utf8");

    it("keeps an undo history while autosave is off and restores the previous state", async () => {
      const { api, client } = await manualSaveApi();
      let version = 0;
      (client.exportCharacterXml as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
        base64: Buffer.from(`<character>${++version}</character>`, "utf8").toString("base64"),
      }));
      expect(api.characters.canUndo("Ada")).toBe(false);
      await api.characters.updateDetails("Ada", { name: "One" });
      await api.characters.updateDetails("Ada", { name: "Two" });
      expect(api.characters.canUndo("Ada")).toBe(true);

      const importMock = client.importCharacterXml as unknown as ReturnType<typeof vi.fn>;
      importMock.mockClear();
      // Each edit's own export is the next edit's snapshot: the first edit's is
      // the document from before it (created before the counting export).
      expect(await api.characters.undoLastChange("Ada")).toMatchObject({ id: "Ada" });
      expect(decodeArg(importMock.mock.calls.at(-1)![1])).toBe("<character>1</character>");
      await api.characters.undoLastChange("Ada");
      expect(decodeArg(importMock.mock.calls.at(-1)![1])).toBe("<character></character>");
      expect(api.characters.canUndo("Ada")).toBe(false);
      expect(await api.characters.undoLastChange("Ada")).toBeNull();
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(true);
    });

    it("keeps the undo history under autosave and writes the restored state", async () => {
      const { client } = fakeClient();
      const store = fakeStore();
      const api = createEngineApi({ client, store });
      await api.characters.create("Ada");
      await api.characters.updateDetails("Ada", { name: "Ada" });
      expect(api.characters.canUndo("Ada")).toBe(true);
      (store.putCharacter as ReturnType<typeof vi.fn>).mockClear();

      expect(await api.characters.undoLastChange("Ada")).toMatchObject({ id: "Ada" });
      expect(api.characters.canUndo("Ada")).toBe(false);
      await api.characters.flushPendingSaves();
      expect(putCalls(store)).toBe(1);
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(false);
    });

    it("keeps the undo history when autosave is switched on", async () => {
      const { api } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      await api.characters.setAutosaveEnabled(true);
      expect(api.characters.canUndo("Ada")).toBe(true);
    });

    it("does not record an undo entry for a mutation that failed", async () => {
      const { api, client } = await manualSaveApi();
      (client.updateDetails as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("nope"));
      await expect(api.characters.updateDetails("Ada", { name: "Ada" })).rejects.toThrow("nope");
      expect(api.characters.canUndo("Ada")).toBe(false);
    });

    it("discarding unsaved changes drops the undo history", async () => {
      const { api } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      expect(api.characters.canUndo("Ada")).toBe(true);
      api.characters.discardUnsavedChanges("Ada");
      expect(api.characters.canUndo("Ada")).toBe(false);
    });

    it("surfaces a failed manual save to the caller", async () => {
      const { api, store } = await manualSaveApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      (store.putCharacter as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("quota exceeded"));
      await expect(api.characters.saveCharacter("Ada")).rejects.toThrow("quota exceeded");
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(true);
    });
  });

  it("maps the public nested surface to typed method names and tuples", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });

    await api.characters.create("Ada");
    await api.characters.get("Ada");
    await api.characters.selectionOptions("Ada", "race-rule", 2);
    await api.characters.setSelection("Ada", "race-rule", "elf", 2);
    await api.characters.clearSelection("Ada", "race-rule", 2);
    await api.characters.setPortrait("Ada", "data:image/png;base64,AA==");
    await api.content.status();

    expect(calls).toContainEqual(["createCharacter", "Ada"]);
    expect(calls).toContainEqual(["setCharacterSources", "Ada", { restrictedSourceIds: [] }]);
    expect(calls).toContainEqual(["getSelectionOptions", "Ada", "race-rule", { number: 2 }]);
    expect(calls).toContainEqual(["setSelection", "Ada", "race-rule", { selectionId: "elf", number: 2 }]);
    expect(calls).toContainEqual(["clearSelection", "Ada", "race-rule", { number: 2 }]);
    expect(calls).toContainEqual(["setPortrait", "Ada", "data:image/png;base64,AA=="]);
    expect(calls).toContainEqual(["contentStatus"]);
  });

  it("maps item presentation and card policies to undoable inventory writes", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");

    await api.characters.setItemPresentation("Ada", "rope-1", { card: false });
    await api.characters.setItemPresentation("Ada", "rope-1", { sidebar: true });
    await api.characters.setItemCards("Ada", "significant");
    await api.characters.addItem("Ada", "ID_ROPE");
    await api.characters.addItem("Ada", "ID_ROPE", 2, null, { cardPolicy: "significant" });

    expect(calls).toContainEqual(["setItemPresentation", "Ada", { identifier: "rope-1", card: false }]);
    expect(calls).toContainEqual(["setItemPresentation", "Ada", { identifier: "rope-1", sidebar: true }]);
    await api.characters.setItemDetails("Ada", "rope-1", { name: "Climbing line", notes: "" });
    await api.characters.setItemDetails("Ada", "rope-1", { notes: "Knotted." });
    expect(calls).toContainEqual(["setItemDetails", "Ada", "rope-1", { name: "Climbing line", notes: "" }]);
    expect(calls).toContainEqual(["setItemDetails", "Ada", "rope-1", { notes: "Knotted." }]);
    expect(calls).toContainEqual(["setItemCards", "Ada", { policy: "significant" }]);
    // Without a policy the request is exactly the one the builder always sent.
    expect(calls).toContainEqual(["addItem", "Ada", { itemId: "ID_ROPE", amount: 1, baseElementId: null }]);
    expect(calls).toContainEqual([
      "addItem",
      "Ada",
      { itemId: "ID_ROPE", amount: 2, baseElementId: null, cardPolicy: "significant" },
    ]);
    await api.characters.extractItem("Ada", "pack-1");
    await api.characters.extractItem("Ada", "pack-1", { "Holy Symbol": "ID_AMULET" });
    await api.characters.extractItem("Ada", "pack-1", undefined, { cardPolicy: "significant" });
    // Without a policy an extraction sends exactly the request it always has.
    expect(calls).toContainEqual(["extractItem", "Ada", "pack-1"]);
    expect(calls).toContainEqual(["extractItem", "Ada", "pack-1", { "Holy Symbol": "ID_AMULET" }]);
    expect(calls).toContainEqual(["extractItem", "Ada", "pack-1", {}, { cardPolicy: "significant" }]);
    // Each is one ordinary character edit: undoable like any other.
    expect(api.characters.canUndo("Ada")).toBe(true);
  });

  it("sends the caster a spell is granted to, and keeps a spell's name and note as an undoable edit", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");

    await api.characters.addSpell("Ada", "ID_SPELL_ONE");
    await api.characters.addSpell("Ada", "ID_SPELL_TWO", "Wizard");
    await api.characters.removeSpell("Ada", "ID_SPELL_TWO");
    // Without a caster the request is exactly the one the builder always sent.
    expect(calls).toContainEqual(["addGrantedSpell", "Ada", { spellId: "ID_SPELL_ONE" }]);
    expect(calls).toContainEqual(["addGrantedSpell", "Ada", { spellId: "ID_SPELL_TWO", caster: "Wizard" }]);

    await api.characters.setSpellAlias("Ada", "ID_SPELL_ONE", { name: "Moonlit Ward", note: "Silver." });
    expect(calls).toContainEqual(["setSpellAlias", "Ada", "ID_SPELL_ONE", { name: "Moonlit Ward", note: "Silver." }]);
    await api.characters.missingGrants("Ada");
    expect(calls).toContainEqual(["getMissingGrants", "Ada"]);
    expect(api.characters.canUndo("Ada")).toBe(true);
  });

  it("reads a loaded element as XML and checks a pack's file without loading it", async () => {
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });
    await api.content.elementSource("ID_BOOK_FEAT_ONE");
    expect(calls).toContainEqual(["getElementSource", "ID_BOOK_FEAT_ONE"]);
    await api.content.checkPack({ path: "imports/pack.xml", xml: "<elements />", overrides: ["ID_BOOK_FEAT_ONE"] });
    expect(calls).toContainEqual(["checkPackContent", { path: "imports/pack.xml", xml: "<elements />", overrides: ["ID_BOOK_FEAT_ONE"] }]);
    // The fake engine only records the request, so a bare draft will do.
    await api.content.packChoiceImpact(null, { id: "ID_X" } as unknown as CustomPackDraft);
    expect(calls).toContainEqual(["getPackChoiceImpact", { before: null, after: { id: "ID_X" } }]);
  });

  it("reads resources and spends, switches, rests and keeps trackers as undoable edits", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");

    await api.characters.resources("Ada");
    expect(calls).toContainEqual(["getResources", "Ada"]);
    await api.characters.setTrackerUsed("Ada", "moonbeam", 1);
    expect(calls).toContainEqual(["setTrackerUsed", "Ada", { trackerId: "moonbeam", used: 1 }]);
    await api.characters.setTrackerTracked("Ada", "moonbeam", false);
    expect(calls).toContainEqual(["setTrackerTracked", "Ada", { trackerId: "moonbeam", tracked: false }]);
    await api.characters.setResourceSwitch("Ada", "Moonlit Form", true);
    expect(calls).toContainEqual(["setResourceSwitch", "Ada", { name: "Moonlit Form", on: true }]);
    await api.characters.rest("Ada", "long");
    expect(calls).toContainEqual(["restCharacter", "Ada", { kind: "long" }]);
    const tracker: TrackerDef = { id: "boots", label: "Winged Boots", max: { kind: "number", value: 30 }, unit: "minutes", recharge: "day" };
    await api.characters.saveManualTracker("Ada", tracker);
    expect(calls).toContainEqual(["saveManualTracker", "Ada", { tracker }]);
    await api.characters.deleteManualTracker("Ada", "boots");
    expect(calls).toContainEqual(["deleteManualTracker", "Ada", { trackerId: "boots" }]);
    expect(api.characters.canUndo("Ada")).toBe(true);
  });

  it("saves a custom spell to a caster and previews it without saving", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");
    // The fake engine only records the request, so a bare draft will do.
    const draft = { schemaVersion: 1, id: "ID_CUSTOM_SPELL000001", template: "spell", name: "Frost Lance" } as unknown as CustomEntryDraft;
    await api.characters.saveCustomDraft("Ada", draft, { caster: "Wizard" });
    await api.characters.saveCustomDraft("Ada", draft, { grant: false });
    await api.characters.previewCustomSpell("Ada", draft, "Wizard");
    await api.characters.previewCustomSpell("Ada", draft);
    expect(calls).toContainEqual(["saveCustomDraft", "Ada", { draft, caster: "Wizard" }]);
    expect(calls).toContainEqual(["saveCustomDraft", "Ada", { draft, grant: false }]);
    expect(calls).toContainEqual(["previewCustomSpell", "Ada", { draft, caster: "Wizard" }]);
    expect(calls).toContainEqual(["previewCustomSpell", "Ada", { draft }]);
  });

  it("saves, deletes and checks custom drafts as undoable character edits that reach storage", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");
    // The fake engine only records the request, so a bare draft will do.
    const draft = { schemaVersion: 1, id: "ID_CUSTOM_TRANSPORT01", template: "feature", name: "Gift", showsUnder: "feats", description: "", blocks: [] } as unknown as CustomEntryDraft;

    await api.characters.saveCustomDraft("Ada", draft);
    await api.characters.saveCustomDraft("Ada", draft, { grant: false });
    await api.characters.deleteCustomDraft("Ada", draft.id);
    await api.characters.customContent("Ada");
    await api.characters.promoteCustomDraft("Ada", draft.id, "My homebrew");
    await api.characters.choiceIdentityImpact("Ada", draft);
    await api.characters.saveCustomDraft("Ada", draft, { amount: 3, notes: "Carved." });
    await api.characters.previewCustomItem("Ada", draft);

    expect(calls).toContainEqual(["saveCustomDraft", "Ada", { draft }]);
    expect(calls).toContainEqual(["saveCustomDraft", "Ada", { draft, grant: false }]);
    expect(calls).toContainEqual(["deleteCustomDraft", "Ada", { draftId: draft.id }]);
    expect(calls).toContainEqual(["getCustomContent", "Ada"]);
    expect(calls).toContainEqual(["promoteCustomDraft", "Ada", { draftId: draft.id, source: "My homebrew" }]);
    expect(calls).toContainEqual(["getChoiceIdentityImpact", "Ada", { draft }]);
    expect(calls).toContainEqual(["saveCustomDraft", "Ada", { draft, amount: 3, notes: "Carved." }]);
    expect(calls).toContainEqual(["previewCustomItem", "Ada", { draft }]);
    // A save is an ordinary character edit: undoable, and written to the stored copy with it.
    expect(api.characters.canUndo("Ada")).toBe(true);
    await api.characters.saveCharacter("Ada");
    expect(store.putCharacter).toHaveBeenCalled();
  });

  it("honours a per-character edition including all without changing the saved default", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    vi.mocked(store.getMeta).mockImplementation(async (key) =>
      key === "character-default-ruleset-mode" ? { version: 1, mode: "2024" } : []);
    const api = createEngineApi({ client, store });
    await api.characters.create("One", "2014");
    await api.characters.create("Two", "all");
    await api.characters.create("Three");
    expect(calls.filter(([name]) => name === "setRulesetMode")).toEqual([
      ["setRulesetMode", "One", { mode: "2014" }],
      ["setRulesetMode", "Three", { mode: "2024" }],
    ]);
  });

  it("rejects duplicate names before replacing an existing character in memory or storage", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");
    const before = await store.getCharacter("Ada");
    await expect(api.characters.create(" Ada ")).rejects.toThrow(/already exists/);
    expect(client.createCharacter).toHaveBeenCalledTimes(1);
    expect(await store.getCharacter("Ada")).toBe(before);
  });

  it("does not overwrite a concurrent insert from another tab", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    store.addCharacter = vi.fn(async () => { throw new DOMException("Duplicate", "ConstraintError"); });
    const api = createEngineApi({ client, store });
    await expect(api.characters.create("Ada")).rejects.toThrow(/already exists/);
    expect(store.putCharacter).not.toHaveBeenCalled();
    expect(client.deleteCharacter).toHaveBeenCalledWith("Ada");
  });

  it("cancels a queued autosave when deleting a character", async () => {
    vi.useFakeTimers();
    try {
      const store = fakeStore();
      const api = createEngineApi({ client: fakeClient().client, store });
      await api.characters.create("Ada");
      await api.characters.updateDetails("Ada", { name: "A" });
      await api.characters.remove("Ada");
      await vi.advanceTimersByTimeAsync(3000);
      expect(await store.getCharacter("Ada")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts a new character in the saved default rules version", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    (store.getMeta as ReturnType<typeof vi.fn>).mockImplementation(
      async (key: string) =>
        key === "character-default-ruleset-mode" ? { version: 1, mode: "2024" } : [],
    );
    const api = createEngineApi({ client, store });

    await api.characters.create("Ada");

    expect(calls).toContainEqual(["setRulesetMode", "Ada", { mode: "2024" }]);
    // Sources first: the mode switch repairs choices against the sources the
    // character actually has.
    expect(calls.findIndex(([method]) => method === "setRulesetMode")).toBeGreaterThan(
      calls.findIndex(([method]) => method === "setCharacterSources"),
    );
  });

  it("leaves a new character on the engine default when none is saved or it is all content", async () => {
    const withoutDefault = fakeClient();
    await createEngineApi({ client: withoutDefault.client, store: fakeStore() })
      .characters.create("Ada");
    expect(withoutDefault.calls.some(([method]) => method === "setRulesetMode")).toBe(false);

    const allContent = fakeClient();
    const store = fakeStore();
    (store.getMeta as ReturnType<typeof vi.fn>).mockImplementation(
      async (key: string) =>
        key === "character-default-ruleset-mode" ? { version: 1, mode: "all" } : [],
    );
    await createEngineApi({ client: allContent.client, store }).characters.create("Ada");
    expect(allContent.calls.some(([method]) => method === "setRulesetMode")).toBe(false);
  });

  it("persists a portrait change before resolving so the grid refresh sees it", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");
    (store.putCharacter as ReturnType<typeof vi.fn>).mockClear();
    // The summary is read from the document, so the fake engine keeps the portrait in it.
    let portrait = "";
    (client.setPortrait as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (_id: string, value: string) => {
      portrait = value;
      return { id: "Ada", name: "Ada" };
    });
    (client.exportCharacterXml as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      base64: Buffer.from(`<character><display-properties><name>Ada</name><portrait><base64><![CDATA[${portrait}]]></base64></portrait></display-properties></character>`, "utf8").toString("base64"),
    }));

    await api.characters.setPortrait("Ada", "AA==");

    expect(store.putCharacter).toHaveBeenCalled();
    const record = (store.putCharacter as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as Record<string, unknown>;
    expect((record.summary as Record<string, unknown>).portraitBase64).toBe("AA==");
  });

  it("strips the CDATA wrapper when re-reading a stored portrait from xml", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    store.getCharacter = vi.fn(async () => ({
      id: "Ada",
      xml: "<character><display-properties><name>Ada</name><portrait><base64><![CDATA[AA==]]></base64></portrait></display-properties></character>",
      summary: { id: "Ada", name: "Ada" },
    }));
    const api = createEngineApi({ client, store });

    const detail = await api.characters.get("Ada");

    expect(detail?.portraitBase64).toBe("AA==");
  });

  it("falls back to the authoritative rebuild when incremental ingest requires a full rebuild", async () => {
    const harness = statefulContentHarness();
    const engine = harness.client as unknown as Record<string, ReturnType<typeof vi.fn>>;
    // A snapshot-booted engine rejects incremental ingest with a typed
    // engine error (a plain object, not an Error instance).
    engine.ingestUploaded = vi.fn(async () => {
      throw {
        code: "conflict",
        message: "the installed content has no raw files (snapshot boot); a full content rebuild is required before incremental changes",
      };
    });
    const api = createEngineApi({ client: harness.client, store: harness.store });

    const result = await api.content.upload([contentFile("custom-spell.xml")]);

    expect(result.status).toBe("succeeded");
    expect([...harness.liveFiles.keys()].some((path) => path.endsWith("custom-spell.xml"))).toBe(true);
  });

  it("reports what was found in the imported files, whether or not the engine started from a snapshot", async () => {
    for (const fromSnapshot of [true, false]) {
      const harness = statefulContentHarness();
      const engine = harness.client as unknown as Record<string, ReturnType<typeof vi.fn>>;
      if (fromSnapshot) {
        engine.ingestUploaded = vi.fn(async () => {
          throw { code: "conflict", message: "a full content rebuild is required before incremental changes" };
        });
      }
      const boot = engine.boot!;
      engine.boot = vi.fn(async (request) => ({
        ...await boot(request),
        diagnostics: ["core/bundled.xml", ...harness.liveFiles.keys()].map((file) => ({ kind: "empty-file", file, message: "Nothing here" })),
      }));
      const api = createEngineApi({ client: harness.client, store: harness.store });
      const found = (result: { diagnostics?: unknown }) => (result.diagnostics as Array<{ file: string }>).map((finding) => finding.file.split("/").at(-1));

      expect(found(await api.content.upload([contentFile("first.xml")]))).toEqual(["first.xml"]);
      expect(found(await api.content.replaceSource([contentFile("second.xml")], { id: "folder", kind: "folder", label: "Folder" }))).toEqual(["second.xml"]);
    }
  });

  it("uses the dedicated equipment-categories method instead of content status", async () => {
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await expect(api.content.equipmentCategories("Ada")).resolves.toEqual([
      {
        key: "magic-weapons",
        label: "Magic Weapons",
        elementType: "Magic Item",
        itemCategory: null,
        equipSetter: "weapon",
      },
    ]);
    expect(calls).toContainEqual(["equipmentCategories", "Ada"]);
    expect(calls).not.toContainEqual(["contentStatus"]);
  });

  it("forwards structured category filters to the content query", async () => {
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await api.content.elements({
      type: "Magic Item",
      equipSetter: "weapon",
      itemCategory: "Magic Weapons",
      characterId: "Ada",
    });

    expect(calls).toContainEqual([
      "contentElements",
      {
        type: "Magic Item",
        source: null,
        search: null,
        skip: 0,
        take: 100,
        equipSetter: "weapon",
        itemCategory: "Magic Weapons",
        ruleset: null,
        characterId: "Ada",
        equipmentOnly: false,
      },
    ]);
  });

  it("sends the canonical paging and source fields, never their aliases, in a closed query", async () => {
    // A closed query has no index signature: a misspelt filter is a type error, not a field the engine ignores.
    const closed: string extends keyof ContentElementsQueryDto ? false : true = true;
    expect(closed).toBe(true);
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await api.content.elements({ source: "Synthetic Tome", skip: 20, take: 10 });

    const query = calls.find(([method]) => method === "contentElements")?.[1];
    expect(query).toMatchObject({ source: "Synthetic Tome", skip: 20, take: 10 });
    for (const alias of ["sourceId", "offset", "limit"]) expect(query).not.toHaveProperty(alias);
  });

  it("leaves an unset character and sort out of the content query, as the contract has them", async () => {
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await api.content.elements({ type: "Feat" });

    const query = calls.find(([method]) => method === "contentElements")?.[1];
    expect(query).not.toHaveProperty("characterId");
    expect(query).not.toHaveProperty("sort");
  });

  it("forwards the result sort order to the content query", async () => {
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await api.content.elements({ equipmentOnly: true, sort: "source" });

    expect(calls).toContainEqual([
      "contentElements",
      expect.objectContaining({ equipmentOnly: true, sort: "source" }),
    ]);
  });

  it("forwards the equipment shopping filters to the content query", async () => {
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await api.content.elements({
      equipmentOnly: true,
      equipmentKind: "Martial weapon",
      rarity: "Rare",
      proficiency: "proficient",
      maxPriceGp: "25",
    });

    expect(calls).toContainEqual([
      "contentElements",
      expect.objectContaining({ equipmentKind: "Martial weapon", rarity: "Rare", proficiency: "proficient", maxPriceGp: 25 }),
    ]);
  });

  it("leaves unset shopping filters out of the content query", async () => {
    const { client, calls } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await api.content.elements({ equipmentOnly: true, equipmentKind: "", rarity: undefined, proficiency: null, maxPriceGp: undefined });
    await api.content.elements({ maxPriceGp: "" });
    await api.content.elements({ maxPriceGp: Number.NaN });
    await api.content.elements({ maxPriceGp: 0 });

    const queries = calls.filter(([method]) => method === "contentElements").map(([, query]) => query as Record<string, unknown>);
    expect(queries).toHaveLength(4);
    for (const query of queries.slice(0, 3)) {
      for (const key of ["equipmentKind", "rarity", "proficiency", "maxPriceGp"]) expect(query).not.toHaveProperty(key);
    }
    expect(queries[3]).toHaveProperty("maxPriceGp", 0);
  });

  it("fails loudly for malformed files and unavailable methods", async () => {
    const { client } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });
    await expect(api.content.upload([{ name: "rules.xml" }])).rejects.toThrow(/Unsupported content upload input/);
    await expect(api.content.upload([{ bytes: new TextEncoder().encode("<elements />") }]))
      .rejects.toThrow(/missing a file name/);
    expect((api.content as Record<string, unknown>).noSuchMethod).toBeUndefined();
  });

  it("returns the source mutation response instead of refetching character detail", async () => {
    const { client } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });

    await api.characters.create("Ada");
    await expect(api.characters.setSources("Ada", ["supplement"])).resolves.toEqual({
      groups: [{ name: "Wizards of the Coast", canToggle: true, sources: [] }],
      restrictedSourceIds: ["supplement"],
      unavailableRestrictedSourceIds: [],
    });
  });

  it("preserves atomic homebrew staging and maps the sheet handoff", async () => {
    const { client, calls } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    const file = {
      name: "rules.xml",
      arrayBuffer: async () => new TextEncoder().encode("<elements />").buffer,
    };

    const upload = await api.content.upload([file], "homebrew", { sourceId: "homebrew-test" });
    expect(store.putContentBatch).toHaveBeenCalledWith([
      expect.objectContaining({ path: "imports/homebrew-test/rules.xml", sourceId: "homebrew-test" }),
    ]);
    expect(calls).toContainEqual([
      "patchHomebrew",
      expect.objectContaining({ path: "imports/homebrew-test/rules.xml" }),
    ]);
    expect(upload.status).toBe("succeeded");

    await api.content.remove("imports/homebrew-test/rules.xml");
    expect(store.deleteContentBatch).toHaveBeenCalledWith(["imports/homebrew-test/rules.xml"]);

    await api.characters.create("Ada");
    const sheetRenderer = vi.fn(async (_model: unknown, _base: string) =>
      new Uint8Array([37, 80, 68, 70]),
    );
    const renderedApi = createEngineApi({ client, store, sheetRenderer });
    const bytes = await renderedApi.characters.sheetBytes("Ada", { lite: true });
    expect(bytes).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(calls).toContainEqual(["generateSheet", "Ada", { lite: true }]);
    expect(sheetRenderer).toHaveBeenCalledOnce();
    await renderedApi.characters.sheetBytes("Ada", { lite: true, include: { attackNotes: false, notes: true } });
    expect(sheetRenderer).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), expect.objectContaining({ includeAttackNotes: false }));
    expect(calls).toContainEqual(["generateSheet", "Ada", { lite: true, include: { notes: true } }]);
    // Item notes ride with the model build only when switched on.
    await renderedApi.characters.sheetBytes("Ada", { lite: false, inventoryNotes: true });
    expect(calls).toContainEqual(["generateSheet", "Ada", { lite: false, inventoryNotes: true }]);
    await renderedApi.characters.sheetBytes("Ada", { lite: false, inventoryNotes: false });
    expect(calls).toContainEqual(["generateSheet", "Ada", { lite: false }]);
    // Resource trackers: only an explicit off changes the request.
    await renderedApi.characters.sheetBytes("Ada", { lite: false, resourceTrackers: false });
    expect(calls).toContainEqual(["generateSheet", "Ada", { lite: false, resourceTrackers: false }]);
    // The deprecated empty-trackers field is never sent: printed sheets always start fresh.
    await renderedApi.characters.sheetBytes("Ada", { lite: false, resourceTrackers: true, resourceTrackersEmpty: true });
    expect(calls.filter((call) => call[0] === "generateSheet").at(-1)).toEqual(["generateSheet", "Ada", { lite: false }]);
    await renderedApi.characters.sheetBytes("Ada", { lite: false, resourceTrackers: true, resourceTrackersEmpty: false });
    expect(calls.filter((call) => call[0] === "generateSheet").at(-1)).toEqual(["generateSheet", "Ada", { lite: false }]);
    // The Resources list: only an explicit on changes the request.
    await renderedApi.characters.sheetBytes("Ada", { lite: false, resourceTrackersList: true });
    expect(calls.filter((call) => call[0] === "generateSheet").at(-1)).toEqual(["generateSheet", "Ada", { lite: false, resourceTrackersList: true }]);
    await renderedApi.characters.sheetBytes("Ada", { lite: false, resourceTrackersList: false });
    expect(calls.filter((call) => call[0] === "generateSheet").at(-1)).toEqual(["generateSheet", "Ada", { lite: false }]);
    // Uses next to features (deprecated): only an explicit off still changes the request.
    await renderedApi.characters.sheetBytes("Ada", { lite: false, resourceTrackersInline: false });
    expect(calls.filter((call) => call[0] === "generateSheet").at(-1)).toEqual(["generateSheet", "Ada", { lite: false, resourceTrackersInline: false }]);
    await renderedApi.characters.sheetBytes("Ada", { lite: false, resourceTrackersInline: true });
    expect(calls.filter((call) => call[0] === "generateSheet").at(-1)).toEqual(["generateSheet", "Ada", { lite: false }]);
    // The character page's layout rides with the render, not the model build.
    expect(sheetRenderer).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), expect.objectContaining({ layout: undefined }));
    await renderedApi.characters.sheetBytes("Ada", { lite: false, templateSet: "2014", layout: { top: false, split: true, readable: false } });
    expect(sheetRenderer).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.any(String),
      expect.objectContaining({ templateSet: "2014", layout: { top: false, split: true, readable: false } }),
    );
    expect(calls).toContainEqual(["generateSheet", "Ada", { lite: false }]);
    expect(calls.filter(([method]) => method === "generateSheet").every(([, , request]) => !("layout" in (request as object)))).toBe(true);
    expect(sheetRenderer).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), expect.objectContaining({ paper: "letter", editableFields: false }));
    const sheetUrl = await renderedApi.characters.sheet("Ada", { lite: true, paper: "a4", editableFields: true });
    expect(sheetRenderer).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), expect.objectContaining({ paper: "a4", editableFields: true }));
    expect(calls.filter((call) => call[0] === "generateSheet").at(-1)).toEqual(["generateSheet", "Ada", { lite: true }]);
    expect(sheetUrl).toMatch(/^blob:/);
    URL.revokeObjectURL(sheetUrl);
  });

  it("reports accepted filenames, tracks an XML source, and reports removal counts", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    const file = {
      name: "fighter.xml",
      arrayBuffer: async () => new TextEncoder().encode("<elements />").buffer,
    };

    const upload = await api.content.upload([file]);
    expect(upload.files).toEqual([
      expect.objectContaining({
        accepted: true,
        fileName: "fighter.xml",
        relativePath: "fighter.xml",
      }),
    ]);
    expect(store.replaceContentSource).toHaveBeenCalledWith(
      expect.objectContaining({ fileCount: 1 }),
      [expect.objectContaining({ relativePath: "fighter.xml" })],
    );

    const removal = await api.content.remove("imports/source/fighter.xml");
    expect(removal).toMatchObject({ status: "succeeded", elementCountAfterReload: 1 });
  });

  it("removes an uploaded path from the live engine when the persisted file is removed", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });

    await api.content.upload([contentFile("fighter.xml")], null, { sourceId: "fighter" });
    expect([...liveFiles.keys()]).toEqual(["imports/fighter/fighter.xml"]);

    await api.content.remove("imports/fighter/fighter.xml");
    expect([...liveFiles.keys()]).toEqual([]);
  });

  it("removes every returned source path from the live engine", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });

    await api.content.upload([
      contentFile("first.xml"),
      contentFile("second.xml"),
    ], null, { sourceId: "remove-me" });
    await api.content.upload([contentFile("keep.xml")], null, { sourceId: "keep" });
    await api.content.upload([contentFile("copy.xml")], null, { sourceId: "copy" });
    await api.content.removeSource("remove-me");
    expect([...liveFiles.keys()].sort()).toEqual(["imports/copy/copy.xml", "imports/keep/keep.xml"]);

    await api.content.resolveDuplicates({ keepSourceId: "keep", sourceIds: ["keep", "copy"] });
    expect([...liveFiles.keys()]).toEqual(["imports/keep/keep.xml"]);
  });

  it("keeps one duplicate source and removes the others from the store and the live engine", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    for (const sourceId of ["a", "b", "c"]) {
      await api.content.upload([contentFile(`${sourceId}.xml`)], null, { sourceId });
    }
    const boots = (client.boot as unknown as ReturnType<typeof vi.fn>).mock.calls.length;

    const result = await api.content.resolveDuplicates({ keepSourceId: "a", sourceIds: ["a", "b", "c"] });

    expect(result).toMatchObject({ status: "succeeded", removedSourceIds: ["b", "c"] });
    expect(store.removeContentSources).toHaveBeenCalledWith(["b", "c"]);
    expect((await store.listContentSources()).map((source: Record<string, unknown>) => source.id)).toEqual(["a"]);
    // The live engine is rebuilt from what the store still holds.
    expect((client.boot as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(boots + 1);
    expect([...liveFiles.keys()]).toEqual(["imports/a/a.xml"]);
  });

  it("reports only the duplicate sources that were stored, a source with no files included", async () => {
    const { client, store } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    await api.content.upload([contentFile("a.xml")], null, { sourceId: "a" });
    const sources = [{ id: "a" }, { id: "empty" }];
    store.listContentSources = vi.fn(async () => sources);

    const result = await api.content.resolveDuplicates({ keepSourceId: "a", sourceIds: ["a", "empty", "gone"] });

    expect(result.removedSourceIds).toEqual(["empty"]);
    expect(store.removeContentSources).toHaveBeenCalledWith(["empty"]);
  });

  it.each([
    ["is not one of the duplicates", { keepSourceId: "z", sourceIds: ["a", "b"] }],
    ["is not stored, so no copy would remain", { keepSourceId: "x", sourceIds: ["x", "a", "b"] }],
  ])("removes nothing when the source to keep %s", async (_case, request) => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    await api.content.upload([contentFile("a.xml")], null, { sourceId: "a" });
    await api.content.upload([contentFile("b.xml")], null, { sourceId: "b" });

    await expect(api.content.resolveDuplicates(request)).rejects.toThrow(Error);

    expect(store.removeContentSources).not.toHaveBeenCalled();
    expect((await store.listContentSources()).map((source: Record<string, unknown>) => source.id)).toEqual(["a", "b"]);
    expect([...liveFiles.keys()].sort()).toEqual(["imports/a/a.xml", "imports/b/b.xml"]);
  });

  it("removes stale prior paths when replacing a tracked source", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const replacementBody = "<elements><element id=\"replacement\" /></elements>";

    await api.content.upload([
      contentFile("old-one.xml"),
      contentFile("old-two.xml"),
    ], null, { sourceId: "replace-me" });
    await api.content.replaceSource(
      [{ file: contentFile("old-one.xml", replacementBody), relativePath: "old-one.xml" }],
      { id: "replace-me", kind: "files", label: "Replacement" },
    );

    expect([...liveFiles]).toEqual([[
      "imports/replace-me/old-one.xml",
      btoa(replacementBody),
    ]]);
  });

  it("ingests the byte candidates produced by folder and web imports", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const spells = "<elements><element id=\"spell\" /></elements>";
    const races = "<elements><element id=\"race\" /></elements>";
    // resolveFolderSource / resolveWebSource read every file up front and hand
    // over decoded bytes, not File handles.
    const candidates = [
      {
        name: "spells.xml",
        relativePath: "core/spells.xml",
        bytes: new TextEncoder().encode(spells),
        originUrl: null,
      },
      {
        name: "races.xml",
        relativePath: "core/races.xml",
        bytes: new TextEncoder().encode(races),
        originUrl: "https://raw.githubusercontent.test/owner/repo/main/core/races.xml",
      },
    ];

    const result = await api.content.replaceSource(candidates, {
      id: "elements",
      kind: "folder",
      label: "elements-master",
    });

    expect(result).toMatchObject({ status: "succeeded" });
    expect(result.source).toMatchObject({ id: "elements", fileCount: 2 });
    expect([...liveFiles]).toEqual([
      ["imports/elements/core/spells.xml", btoa(spells)],
      ["imports/elements/core/races.xml", btoa(races)],
    ]);
    expect(store.replaceContentSource).toHaveBeenCalledWith(
      expect.objectContaining({ id: "elements", fileCount: 2 }),
      [
        expect.objectContaining({ relativePath: "core/spells.xml" }),
        expect.objectContaining({ relativePath: "core/races.xml" }),
      ],
    );
  });

  it("accepts byte candidates, text, and base64 through the untracked upload route", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const bytesBody = "<elements><element id=\"bytes\" /></elements>";
    const textBody = "<elements><element id=\"text\" /></elements>";
    const base64Body = "<elements><element id=\"base64\" /></elements>";

    await api.content.upload([
      { relativePath: "bytes.xml", bytes: new TextEncoder().encode(bytesBody) },
      { relativePath: "text.xml", text: textBody },
      { relativePath: "base64.xml", base64: btoa(base64Body) },
    ], null, { sourceId: "mixed" });

    expect([...liveFiles]).toEqual([
      ["imports/mixed/bytes.xml", btoa(bytesBody)],
      ["imports/mixed/text.xml", btoa(textBody)],
      ["imports/mixed/base64.xml", btoa(base64Body)],
    ]);
  });

  it("keeps the bytes on disk rather than a re-encoded copy", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    // A BOM plus non-ASCII characters round-trips byte-for-byte; the engine
    // strips the BOM when it decodes, so the client must not pre-mangle it.
    const body = "﻿<elements><element name=\"Dæmon — ½\" /></elements>";
    const bytes = new TextEncoder().encode(body);

    await api.content.upload([
      { relativePath: "bom.xml", bytes },
    ], null, { sourceId: "bom" });

    expect(liveFiles.get("imports/bom/bom.xml")).toBe(
      btoa(String.fromCharCode(...bytes)),
    );
  });

  it("reports a duplicate import instead of storing a second identical copy", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const candidates = [
      { relativePath: "core/spells.xml", bytes: new TextEncoder().encode("<elements><element id=\"spell\" /></elements>") },
    ];

    await api.content.replaceSource(candidates, { id: "first", kind: "folder", label: "elements" });
    const live = new Map(liveFiles);

    const repeat = await api.content.replaceSource(candidates, { id: "second", kind: "folder", label: "elements copy" });

    expect(repeat).toMatchObject({ status: "duplicate" });
    expect(repeat.duplicate?.matches.map((source) => source.id)).toEqual(["first"]);
    expect(repeat.duplicate?.relativePaths).toEqual(["core/spells.xml"]);
    // Nothing was stored or ingested while the prompt is pending.
    expect(liveFiles).toEqual(live);
    expect(await store.listContentSources()).toHaveLength(1);

    const allowed = await api.content.replaceSource(
      candidates,
      { id: "second", kind: "folder", label: "elements copy" },
      { allowDuplicate: true },
    );
    expect(allowed.status).toBe("succeeded");
    expect(await store.listContentSources()).toHaveLength(2);
  });

  it("never reports a refreshed source as a duplicate of itself", async () => {
    const { client, store } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const candidates = [
      { relativePath: "core/spells.xml", bytes: new TextEncoder().encode("<elements><element id=\"spell\" /></elements>") },
    ];
    const source = { id: "tracked", kind: "folder", label: "elements" };

    await api.content.replaceSource(candidates, source);
    const refreshed = await api.content.replaceSource(candidates, source);

    // A byte-identical refresh reports unchanged (and skips the rebuild)
    // instead of succeeded or duplicate.
    expect(refreshed.status).toBe("unchanged");
    expect(await store.listContentSources()).toHaveLength(1);
  });

  it("reports duplicates for repeated file picks but never for homebrew saves", async () => {
    const { client, store } = statefulContentHarness();
    const api = createEngineApi({ client, store });

    await api.content.upload([contentFile("feats.xml")], null, { sourceId: "picked-once" });
    const repeat = await api.content.upload([contentFile("feats.xml")], null, { sourceId: "picked-again" });
    expect(repeat).toMatchObject({ status: "duplicate" });
    expect(repeat.duplicate?.matches.map((source) => source.id)).toEqual(["picked-once"]);

    const forced = await api.content.upload([contentFile("feats.xml")], null, {
      sourceId: "picked-again",
      allowDuplicate: true,
    });
    expect(forced.status).toBe("succeeded");

    // Saving the same homebrew collection twice is a replacement, not a duplicate.
    await api.content.upload([contentFile("homebrew/collection.xml")], "homebrew");
    const resaved = await api.content.upload([contentFile("homebrew/collection.xml")], "homebrew");
    expect(resaved.status).toBe("succeeded");
  });

  it("imports normally when duplicate comparison is unavailable", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    await api.content.upload([contentFile("feats.xml")], null, { sourceId: "first" });
    const crypto = globalThis.crypto;
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
    try {
      const repeat = await api.content.upload([contentFile("feats.xml")], null, { sourceId: "second" });
      expect(repeat.status).toBe("succeeded");
      expect([...liveFiles.keys()]).toEqual(["imports/first/feats.xml", "imports/second/feats.xml"]);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: crypto, configurable: true });
    }
  });

  it("restores the exact pre-operation live files when persistence fails after staging", async () => {
    const { client, store, liveFiles, failNextPersistence } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const originalBody = "<elements><element id=\"original\" /></elements>";

    await api.content.upload([contentFile("rules.xml", originalBody)], null, { sourceId: "atomic" });
    const before = new Map(liveFiles);
    failNextPersistence();

    await expect(api.content.upload([
      contentFile("rules.xml", "<elements><element id=\"replacement\" /></elements>"),
      contentFile("staged-only.xml"),
    ], null, { sourceId: "atomic" })).rejects.toThrow("persistence failed");

    expect(liveFiles).toEqual(before);
  });

  it("exports a packaged character bundling stored custom content", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    await store.putCharacter({ id: "Ada", xml: "<character />", summary: { id: "Ada", name: "Ada" } });
    (store as unknown as Record<string, unknown>).listContent = vi.fn(async () => [
      { path: "imports/src1/feats.xml", base64: "PGZlYXRzLz4=", uploadedAt: 1 },
    ]);
    const api = createEngineApi({ client, store });

    const { filename, blob } = await api.characters.exportPackage("Ada");
    expect(filename).toBe("Ada.dnd5e-pkg");
    const parsed = JSON.parse(await blob.text());
    expect(parsed.format).toBe("fcb-character-package");
    expect(parsed.version).toBe(1);
    expect(parsed.character).toEqual({ id: "Ada", xml: "<character></character>" });
    expect(parsed.content).toEqual([
      { path: "imports/src1/feats.xml", base64: "PGZlYXRzLz4=" },
    ]);
  });

  it("imports a .dnd5e-pkg envelope: bundled content first, then the embedded XML", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const xml = "<character><display-properties><name>Donyo</name></display-properties></character>";
    const pkg = JSON.stringify({
      format: "fcb-character-package",
      version: 1,
      character: { id: "Donyo", xml },
      content: [{ path: "custom/homebrew.xml", base64: "PGVsZW1lbnRzIC8+" }],
    });
    const file = { name: "Donyo.dnd5e-pkg", text: async () => pkg };

    await expect(api.characters.import(file as unknown as File)).resolves.toMatchObject({
      id: "Donyo",
      bundledContent: true,
    });
    // The engine received the embedded character document, not the JSON envelope.
    const engine = client as unknown as { importCharacterXml: ReturnType<typeof vi.fn> };
    const imported = engine.importCharacterXml.mock.calls.at(-1);
    expect(atob(String(imported?.[1]))).toBe(xml);
    // The bundled file was ingested as uploaded content before the import.
    expect([...liveFiles.keys()].some((path) => path.endsWith("custom/homebrew.xml"))).toBe(true);
  });

  it("imports a package written under a host's legacy format token", async () => {
    // Packages exported under a host's earlier token are already on users'
    // disks and in shared folders; the reader accepts every token the shell lists.
    const { client, store, liveFiles } = statefulContentHarness();
    const api = createEngineApi({ client, store });
    const xml = "<character><display-properties><name>Legacy</name></display-properties></character>";
    const pkg = JSON.stringify({
      format: "legacy-character-package",
      version: 1,
      character: { id: "Legacy", xml },
      content: [{ path: "custom/homebrew.xml", base64: "PGVsZW1lbnRzIC8+" }],
    });
    const file = { name: "Legacy.dnd5e-pkg", text: async () => pkg };

    await expect(api.characters.import(file as unknown as File)).resolves.toMatchObject({
      id: "Legacy",
      bundledContent: true,
    });
    const engine = client as unknown as { importCharacterXml: ReturnType<typeof vi.fn> };
    const imported = engine.importCharacterXml.mock.calls.at(-1);
    expect(atob(String(imported?.[1]))).toBe(xml);
    expect([...liveFiles.keys()].some((path) => path.endsWith("custom/homebrew.xml"))).toBe(true);
  });

  it("treats a non-package file as plain character XML", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    const api = createEngineApi({ client, store });
    const xml = "<character><display-properties><name>Plain</name></display-properties></character>";
    const file = { name: "Plain.dnd5e", text: async () => xml };
    await expect(api.characters.import(file as unknown as File)).resolves.toMatchObject({
      id: "Plain",
      bundledContent: false,
    });
  });

  it("uses the XML display name, allocates deterministic suffixes, and leaves storage unchanged on failure", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    const existing = {
      id: "Name",
      xml: "<character />",
      summary: { id: "Name", name: "Name" },
    };
    store.listCharacters = vi.fn(async () => [existing, {
      id: "Name (3)",
      xml: "<character />",
      summary: { id: "Name (3)", name: "Name (3)" },
    }]);
    const api = createEngineApi({ client, store });
    const xml = "<character><display-properties><name>Name</name></display-properties></character>";
    const file = { name: "wrong-filename.dnd5e", text: async () => xml };

    await expect(api.characters.import(file as unknown as File)).resolves.toMatchObject({ id: "Name (2)" });
    expect(store.putCharacter).toHaveBeenCalledWith(expect.objectContaining({ id: "Name (2)" }));

    const before = [...(await store.listCharacters())];
    client.importCharacterXml = vi.fn(async () => { throw new Error("invalid XML"); });
    await expect(api.characters.import({ name: "broken.dnd5e", text: async () => xml } as unknown as File)).rejects.toThrow("invalid XML");
    expect(await store.listCharacters()).toEqual(before);
  });
});

describe("homebrew packs in a character package", () => {
  const PACK_ID = "11111111-2222-3333-4444-555555555555";
  const stablePath = `imports/homebrew-${PACK_ID}/collection.xml`;
  const packRecord = (extra: Record<string, unknown> = {}) => ({
    id: PACK_ID,
    name: "Moon World",
    slug: "moon-world",
    elements: [{ localId: "a", type: "Custom Feature", name: "Tide Gift", id: "ID_CUSTOM_TIDEGIFT0001", rawXml: '<element id="ID_CUSTOM_TIDEGIFT0001" />', customDraft: { id: "ID_CUSTOM_TIDEGIFT0001" } }],
    ingestedAt: 5,
    hasUnloadedChanges: false,
    updatedAt: 99,
    version: 10,
    ...extra,
  });
  const withPacks = (store: ReturnType<typeof fakeStore>, packs: Array<Record<string, unknown>>) => {
    const kept = new Map(packs.map((pack) => [String(pack.id), pack]));
    const target = store as unknown as Record<string, unknown>;
    target.listHomebrew = vi.fn(async () => [...kept.values()]);
    target.getHomebrew = vi.fn(async (id: string) => kept.get(id));
    target.putHomebrew = vi.fn(async (record: Record<string, unknown>) => kept.set(String(record.id), record));
    return kept;
  };

  const packageFile = (xml = "<character />") => ({
    name: "River.dnd5e-pkg",
    text: async () => JSON.stringify({
      format: "fcb-character-package", version: 1, character: { xml },
      packs: [{ pack: packRecord(), loaded: true }],
      content: [
        { path: stablePath, base64: btoa("<elements/>") },
        { path: "shore.xml", base64: btoa("<elements />") },
      ],
    }),
  }) as File;

  it("leaves no files, source or draft when saving the packaged character runs out of space", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const kept = withPacks(store, []);
    store.putCharacter = vi.fn(async () => {
      expect(liveFiles.size).toBe(2);
      throw new DOMException("full", "QuotaExceededError");
    });
    const api = createEngineApi({ client, store });
    await expect(api.characters.import(packageFile())).rejects.toThrow("Storage is full. Nothing was changed.");
    expect(await store.listCharacters()).toEqual([]);
    expect(await store.listContent()).toEqual([]);
    expect(await store.listContentSources()).toEqual([]);
    expect(kept.size).toBe(0);
    expect(liveFiles.size).toBe(0);
    expect(client.deleteCharacter).toHaveBeenCalledWith("River");
    expect(api.content.getLoadState()).toMatchObject({ active: false, error: null });
  });

  it("keeps a replaced draft and file intact when another tab claims the character name", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const old = packRecord({ version: 2, name: "Winter pool" });
    const kept = withPacks(store, [old]);
    const original = { path: stablePath, base64: btoa("<elements> </elements>") };
    await store.putContentBatch([original]);
    vi.mocked(store.addCharacterPackage).mockRejectedValueOnce(new DOMException("taken", "ConstraintError"));
    await expect(createEngineApi({ client, store }).characters.import(packageFile()))
      .rejects.toThrow(/River.*already exists.*Nothing was changed/);
    expect(kept.get(PACK_ID)).toEqual(old);
    expect(await store.listContent()).toEqual([original]);
    expect(liveFiles).toEqual(new Map([[stablePath, original.base64]]));
  });

  it("restores the old file and draft when the second file fails to load", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const old = packRecord({ version: 2, name: "Old moon" });
    const kept = withPacks(store, [old]);
    const original = { path: stablePath, base64: btoa("<elements> </elements>") };
    await store.putContentBatch([original]);
    const api = createEngineApi({ client, store });
    await api.content.status();
    let failedPath: string | undefined;
    vi.mocked(client.boot).mockImplementationOnce(async ({ files }) => {
      const [first, second] = files as Array<{ path: string; base64: string }>;
      liveFiles.set(first!.path, first!.base64);
      failedPath = second!.path;
      throw new Error("bad second file");
    });
    await expect(api.characters.import(packageFile())).rejects.toThrow("Could not load the package files. Nothing was changed.");
    expect(failedPath).toMatch(/shore\.xml$/);
    expect(store.addCharacterPackage).not.toHaveBeenCalled();
    expect(kept.get(PACK_ID)).toEqual(old);
    expect(await store.listContent()).toEqual([original]);
    expect(liveFiles).toEqual(new Map([[stablePath, original.base64]]));
  });

  it("reloads another tab's changes when the worker rejects the character", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const kept = withPacks(store, [packRecord({ version: 2 })]);
    const latest = packRecord({ name: "New moon", version: 45 });
    const file = { path: stablePath, base64: btoa("<elements>  </elements>") };
    client.importCharacterXml = vi.fn(async () => {
      await store.putHomebrew(latest);
      await store.putContentBatch([file]);
      throw { code: "content-invalid", message: "invalid XML" };
    });
    await expect(createEngineApi({ client, store }).characters.import(packageFile()))
      .rejects.toThrow("Could not read the character. Nothing was changed.");
    expect(kept.get(PACK_ID)).toEqual(latest);
    expect(await store.listContent()).toEqual([file]);
    expect(liveFiles).toEqual(new Map([[stablePath, file.base64]]));
  });

  it("names the affected files if the worker cannot restore the saved library", async () => {
    const { client, store } = statefulContentHarness();
    withPacks(store, []);
    store.putCharacter = vi.fn(async () => {
      vi.mocked(client.boot).mockRejectedValueOnce(new Error("reload failed"));
      throw new Error("refused");
    });
    const api = createEngineApi({ client, store });
    await expect(api.characters.import(packageFile())).rejects.toThrow(/Could not save.*Moon World.*collection\.xml.*shore\.xml/);
    expect(api.content.getLoadState().phase).toBe("error");
  });

  it("rejects an unrelated package document before staging anything", async () => {
    const { client, store } = statefulContentHarness();
    withPacks(store, []);
    await expect(createEngineApi({ client, store }).characters.import(packageFile("<elements/>")))
      .rejects.toThrow("Could not read the character.");
    expect(store.getHomebrew).not.toHaveBeenCalled();
    expect(store.addCharacterPackage).not.toHaveBeenCalled();
  });

  it("bundles the packs whose elements the character names, drafts included, and leaves the rest", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    const other = packRecord({ id: "other", elements: [{ localId: "b", type: "Feat", name: "Other", id: "ID_HB_OTHER_FEAT" }] });
    withPacks(store, [packRecord(), other]);
    await store.putCharacter({ id: "Ada", xml: "<character />", summary: { id: "Ada", name: "Ada" } });
    (client.exportCharacterXml as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({ base64: btoa('<character><register id="ID_CUSTOM_TIDEGIFT0001" /></character>') }));
    const api = createEngineApi({ client, store });
    const parsed = JSON.parse(await (await api.characters.exportPackage("Ada")).blob.text());
    expect(parsed.packs).toHaveLength(1);
    expect(parsed.packs[0]).toMatchObject({ loaded: true, unloadedChanges: false });
    expect(parsed.packs[0].pack).toMatchObject({ id: PACK_ID, name: "Moon World", version: 10 });
    expect(parsed.packs[0].pack.ingestedAt).toBeUndefined();
    expect(parsed.packs[0].pack.elements[0].customDraft).toEqual({ id: "ID_CUSTOM_TIDEGIFT0001" });
  });

  it("writes no packs part for a character that uses none, so its package is unchanged", async () => {
    const { client } = fakeClient();
    const store = fakeStore();
    withPacks(store, [packRecord()]);
    await store.putCharacter({ id: "Ada", xml: "<character />", summary: { id: "Ada", name: "Ada" } });
    const api = createEngineApi({ client, store });
    const parsed = JSON.parse(await (await api.characters.exportPackage("Ada")).blob.text());
    expect("packs" in parsed).toBe(false);
  });

  it("restores the packs as editable packs and puts their file back at the editor's own path", async () => {
    const { client, store, liveFiles } = statefulContentHarness();
    const kept = withPacks(store, []);
    const api = createEngineApi({ client, store });
    const xml = "<character><display-properties><name>Donyo</name></display-properties></character>";
    const fileBody = btoa('<elements><element id="ID_CUSTOM_TIDEGIFT0001" /></elements>');
    const pkg = JSON.stringify({
      format: "fcb-character-package",
      version: 1,
      character: { id: "Donyo", xml },
      content: [
        { path: stablePath, base64: fileBody },
        { path: "imports/loose/other.xml", base64: btoa("<elements />") },
      ],
      packs: [{ pack: packRecord({ ingestedAt: undefined, updatedAt: undefined }), loaded: true, unloadedChanges: false }],
    });
    const result = await api.characters.import({ name: "Donyo.dnd5e-pkg", text: async () => pkg } as unknown as File);
    expect(result).toMatchObject({ id: "Donyo", bundledContent: true, restoredPacks: ["Moon World"] });
    const restored = kept.get(PACK_ID) as Record<string, unknown>;
    expect(restored).toMatchObject({ name: "Moon World", hasUnloadedChanges: false, version: 10 });
    expect(restored.ingestedAt).toEqual(expect.any(Number));
    expect((restored.elements as Array<Record<string, unknown>>)[0]?.customDraft).toEqual({ id: "ID_CUSTOM_TIDEGIFT0001" });
    // The pack's file sits at its stable path once, and the other file arrived as before.
    const paths = [...liveFiles.keys()];
    expect(paths.filter((path) => path.endsWith("collection.xml"))).toEqual([stablePath]);
    expect(paths.some((path) => path.endsWith("other.xml"))).toBe(true);
  });

  it("round-trips: what one device exports, a fresh device opens as the same editable pack", async () => {
    const source = fakeClient();
    const sourceStore = fakeStore();
    const original = packRecord();
    withPacks(sourceStore, [original]);
    (sourceStore as unknown as Record<string, unknown>).listContent = vi.fn(async () => [{ path: stablePath, base64: btoa("<elements />"), uploadedAt: 1 }]);
    await sourceStore.putCharacter({ id: "Ada", xml: "<character />", summary: { id: "Ada", name: "Ada" } });
    (source.client.exportCharacterXml as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      base64: btoa("<character><display-properties><name>Ada</name></display-properties><register id=\"ID_CUSTOM_TIDEGIFT0001\" /></character>"),
    }));
    const exported = await createEngineApi({ client: source.client, store: sourceStore }).characters.exportPackage("Ada");
    const text = await exported.blob.text();

    const { client, store } = statefulContentHarness();
    const kept = withPacks(store, []);
    const result = await createEngineApi({ client, store }).characters.import({ name: exported.filename, text: async () => text } as unknown as File);
    expect(result).toMatchObject({ restoredPacks: ["Moon World"] });
    const restored = kept.get(PACK_ID) as Record<string, unknown>;
    expect(restored.elements).toEqual(original.elements);
    expect(restored).toMatchObject({ name: "Moon World", slug: "moon-world", version: 10 });
    expect(restored.ingestedAt).toEqual(expect.any(Number));
  });

  it("keeps a pack the device already has when its own copy is newer", async () => {
    const { client, store } = statefulContentHarness();
    const kept = withPacks(store, [packRecord({ version: 50, name: "Moon World (edited here)" })]);
    const api = createEngineApi({ client, store });
    const xml = "<character><display-properties><name>Donyo</name></display-properties></character>";
    const pkg = JSON.stringify({
      format: "fcb-character-package",
      version: 1,
      character: { id: "Donyo", xml },
      content: [{ path: stablePath, base64: btoa("<elements />") }],
      packs: [{ pack: packRecord({ version: 10 }), loaded: true }],
    });
    const result = await api.characters.import({ name: "Donyo.dnd5e-pkg", text: async () => pkg } as unknown as File);
    expect(result).not.toHaveProperty("restoredPacks");
    expect((kept.get(PACK_ID) as Record<string, unknown>).name).toBe("Moon World (edited here)");
  });

  it("leaves a pack unloaded when the package carries no file for it", async () => {
    const { client, store } = statefulContentHarness();
    const kept = withPacks(store, []);
    const api = createEngineApi({ client, store });
    const pkg = JSON.stringify({
      format: "fcb-character-package",
      version: 1,
      character: { id: "Donyo", xml: "<character><display-properties><name>Donyo</name></display-properties></character>" },
      content: [],
      packs: [{ pack: packRecord(), loaded: true }],
    });
    await api.characters.import({ name: "Donyo.dnd5e-pkg", text: async () => pkg } as unknown as File);
    expect(kept.get(PACK_ID)).toMatchObject({ ingestedAt: null, hasUnloadedChanges: true });
  });
});

describe("writes started when the page is hidden", () => {
  const mock = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
  const encode = (xml: string) => Buffer.from(xml, "utf8").toString("base64");
  // Lets the transport's own export of the latest document land.
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  async function editedApi() {
    const { client } = fakeClient();
    const store = fakeStore();
    let version = 0;
    mock(client.exportCharacterXml).mockImplementation(async () => ({ base64: encode(`<character>${++version}</character>`) }));
    const api = createEngineApi({ client, store });
    await api.characters.create("Ada");
    return { api, client, store, latest: () => `<character>${version}</character>` };
  }

  it("writes the latest document at once after a mutation, without asking the worker again", async () => {
    vi.useFakeTimers();
    try {
      const { api, client, store, latest } = await editedApi();
      await api.characters.updateDetails("Ada", { name: "Ada" });
      await api.characters.setPrepared("Ada", "Wizard", "ID_FIRE_BOLT", true);
      await vi.advanceTimersByTimeAsync(0);
      mock(store.putCharacter).mockClear();
      mock(client.exportCharacterXml).mockClear();

      const flushing = api.characters.flushOnPageHide();
      // Started synchronously: nothing waits on the worker or the debounce.
      expect(store.putCharacter).toHaveBeenCalledTimes(1);
      expect(mock(store.putCharacter).mock.calls[0]![0]).toMatchObject({ id: "Ada", xml: latest() });
      await flushing;
      expect(client.exportCharacterXml).not.toHaveBeenCalled();
      expect(api.characters.hasUnsavedChanges("Ada")).toBe(false);
      // The debounced write it replaced never runs.
      await vi.advanceTimersByTimeAsync(2000);
      expect(store.putCharacter).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes an undo's restored document without an export", async () => {
    const { api, client, store } = await editedApi();
    await api.characters.updateDetails("Ada", { name: "One" });
    await api.characters.undoLastChange("Ada");
    mock(store.putCharacter).mockClear();
    mock(client.exportCharacterXml).mockClear();
    const flushing = api.characters.flushOnPageHide();
    // The undo restored the document held before the edit: the one created (version 1).
    expect(mock(store.putCharacter).mock.calls[0]![0]).toMatchObject({ xml: "<character>1</character>" });
    expect(client.exportCharacterXml).not.toHaveBeenCalled();
    await flushing;
  });

  it("falls back to an export when the latest document is not held", async () => {
    const { api, client, store, latest } = await editedApi();
    await api.characters.updateDetails("Ada", { name: "Ada" });
    await settle();
    // The newer edit's own export fails, so nothing is held for it.
    mock(client.exportCharacterXml).mockRejectedValueOnce(new Error("export failed"));
    await api.characters.setPrepared("Ada", "Wizard", "ID_FIRE_BOLT", true);
    mock(store.putCharacter).mockClear();
    const flushing = api.characters.flushOnPageHide();
    expect(store.putCharacter).not.toHaveBeenCalled();
    await flushing;
    expect(mock(store.putCharacter).mock.calls.at(-1)![0]).toMatchObject({ xml: latest() });
    expect(api.characters.hasUnsavedChanges("Ada")).toBe(false);
  });

  it("drops a held document when the engine copy changes without an edit being marked", async () => {
    const { api, client, store, latest } = await editedApi();
    await api.characters.updateDetails("Ada", { name: "Ada" });
    await settle();
    const held = latest();
    // A content rebuild is an engine write that is no edit of the character.
    await api.content.reload();
    mock(store.putCharacter).mockClear();
    mock(client.exportCharacterXml).mockClear();
    await api.characters.flushOnPageHide();
    expect(client.exportCharacterXml).toHaveBeenCalled();
    expect(mock(store.putCharacter).mock.calls.at(-1)![0].xml).not.toBe(held);
    expect(mock(store.putCharacter).mock.calls.at(-1)![0]).toMatchObject({ xml: latest() });
  });

  it("writes nothing while autosave is off", async () => {
    const { api, store } = await editedApi();
    await api.characters.setAutosaveEnabled(false);
    await api.characters.updateDetails("Ada", { name: "Ada" });
    mock(store.putCharacter).mockClear();
    await api.characters.flushOnPageHide();
    expect(store.putCharacter).not.toHaveBeenCalled();
    expect(api.characters.hasUnsavedChanges("Ada")).toBe(true);
  });
});

describe("cancelling a content query", () => {
  it("rejects an already-aborted call with an AbortError and never queries", async () => {
    const { client } = fakeClient();
    const api = createEngineApi({ client, store: fakeStore() });
    const controller = new AbortController();
    controller.abort();
    await expect(api.content.elements({ type: "Feat" }, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(client.contentElements).not.toHaveBeenCalled();
  });

  it("drops the answer of a call aborted mid-flight", async () => {
    const { client } = fakeClient();
    let answer: (page: unknown) => void = () => undefined;
    (client.contentElements as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise((resolve) => { answer = resolve; }),
    );
    const api = createEngineApi({ client, store: fakeStore() });
    const controller = new AbortController();
    const resolved = vi.fn();
    const query = api.content.elements({ type: "Feat" }, { signal: controller.signal });
    query.then(resolved, () => undefined);
    await vi.waitFor(() => expect(client.contentElements).toHaveBeenCalled());
    controller.abort();
    await expect(query).rejects.toMatchObject({ name: "AbortError" });
    answer({ items: [{ id: "ID_STALE" }], total: 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(resolved).not.toHaveBeenCalled();
  });

  it("still answers a call whose signal never aborts", async () => {
    const { client } = fakeClient();
    (client.contentElements as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ items: [], total: 0 });
    const api = createEngineApi({ client, store: fakeStore() });
    await expect(api.content.elements({ type: "Feat" }, { signal: new AbortController().signal })).resolves.toEqual({ items: [], total: 0 });
  });
});
