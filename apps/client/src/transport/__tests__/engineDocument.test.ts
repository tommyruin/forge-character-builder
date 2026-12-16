// The transport's hold on the engine's copy of a character document, against the real worker
// dispatcher (its queue runs a write ahead of reads already waiting) behind a fake engine that
// keeps one synthetic document per character.
import { describe, expect, it, vi } from "vitest";
import {
  createEngineClient,
  createEngineDispatcher,
  type ClientWorkerPort,
  type EngineMethodHandlers,
} from "@forge-cb/api";
import { createEngineApi, type EngineTransportOptions } from "../engineTransport.js";

type TestStore = NonNullable<EngineTransportOptions["store"]>;
type StoredCharacter = { id: string; xml: string; summary: Record<string, unknown> };
type Fields = { name: string; race: string; level: number };

const escapeXml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const encode = (xml: string): string => Buffer.from(xml, "utf8").toString("base64");
const decode = (base64: string): string => Buffer.from(base64, "base64").toString("utf8");

function documentFor(fields: Fields): string {
  return [
    "<character>",
    "<display-properties>",
    `<name>${escapeXml(fields.name)}</name>`,
    `<race>${escapeXml(fields.race)}</race>`,
    "<class>\n</class>",
    "<background />",
    `<level>${fields.level}</level>`,
    "<portrait><base64><![CDATA[]]></base64></portrait>",
    "</display-properties>",
    "</character>",
  ].join("");
}

function fieldsOf(xml: string): Fields {
  const text = (tag: string) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? "";
  const unescape = (value: string) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return { name: unescape(text("name")), race: unescape(text("race")), level: Number(text("level")) || 1 };
}

/**
 * A worker that holds one document per character and answers through the real dispatcher.
 * Messages cross the fake port a macrotask later each way, as they cross a worker boundary.
 */
function documentEngine() {
  const documents = new Map<string, string>();
  const requests: string[] = [];
  let sheetGate: Promise<void> | null = null;
  let sheetStarted: () => void = () => undefined;

  const detailOf = (id: string) => {
    const fields = fieldsOf(documents.get(id) ?? documentFor({ name: id, race: "", level: 1 }));
    return { id, name: fields.name, race: fields.race, class: "", background: "", level: fields.level };
  };
  const edit = (id: string, change: Partial<Fields>) => {
    documents.set(id, documentFor({ ...fieldsOf(documents.get(id)!), ...change }));
  };

  const handlers = {
    boot: () => ({ elementCount: 1, sourceCount: 1, fileCount: 0, typeCounts: {} }),
    createCharacter: (id: string) => {
      documents.set(id, documentFor({ name: id, race: "", level: 1 }));
      return detailOf(id);
    },
    setCharacterSources: () => ({ groups: [], restrictedSourceIds: [], unavailableRestrictedSourceIds: [] }),
    getCharacter: (id: string) => detailOf(id),
    exportCharacterXml: (id: string) => ({ base64: encode(documents.get(id)!) }),
    importCharacterXml: (id: string, base64: string) => {
      documents.set(id, decode(base64));
      return detailOf(id);
    },
    updateDetails: (id: string, details: { name?: string }) => {
      edit(id, typeof details.name === "string" ? { name: details.name } : {});
      return detailOf(id);
    },
    // A saved draft can rename the character's species without returning the character detail.
    saveCustomDraft: (id: string, request: { draft: { name: string } }) => {
      edit(id, { race: request.draft.name });
      return { entries: [] };
    },
    generateSheet: async (id: string) => {
      sheetStarted();
      await sheetGate;
      return { characterId: id, mode: "lite", pageCount: 0, pages: [], formValues: {} };
    },
  };
  const dispatcher = createEngineDispatcher(handlers as unknown as EngineMethodHandlers);

  const listeners: Array<(event: { data: unknown }) => void> = [];
  const port: ClientWorkerPort = {
    addEventListener: (_type, listener) => { listeners.push(listener); },
    postMessage: (message) => {
      requests.push(String((message as { method: unknown }).method));
      setTimeout(() => {
        void dispatcher.dispatch(message).then((response) => {
          setTimeout(() => { for (const listener of listeners) listener({ data: response }); }, 0);
        });
      }, 0);
    },
  };

  return {
    client: createEngineClient(port),
    requests,
    document: (id: string) => documents.get(id)!,
    /** Holds the next sheet build in the worker; resolves once the build is running. */
    holdSheet() {
      let release: () => void = () => undefined;
      sheetGate = new Promise<void>((resolve) => { release = resolve; });
      const started = new Promise<void>((resolve) => { sheetStarted = resolve; });
      return { started, release };
    },
  };
}

function memoryStore() {
  const characters = new Map<string, StoredCharacter>();
  return {
    characters,
    store: {
      listCharacters: vi.fn(async () => [...characters.values()]),
      getCharacter: vi.fn(async (id: string) => characters.get(id)),
      putCharacter: vi.fn(async (record: StoredCharacter) => { characters.set(record.id, record); }),
      deleteCharacter: vi.fn(async (id: string) => characters.delete(id)),
      listContent: vi.fn(async () => []),
      listContentSources: vi.fn(async () => []),
      getMeta: vi.fn(async () => []),
    } as unknown as TestStore,
  };
}

const lastPut = (store: TestStore): StoredCharacter =>
  (store.putCharacter as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as StoredCharacter;

async function editedCharacter() {
  const engine = documentEngine();
  const { store, characters } = memoryStore();
  const api = createEngineApi({ client: engine.client, store, sheetRenderer: async () => new Uint8Array() });
  await api.characters.create("Ada");
  return { engine, store, characters, api };
}

describe("the engine document the transport holds", () => {
  it("writes an edit on page hide as soon as the edit resolves, with no further worker call", async () => {
    const { engine, store, api } = await editedCharacter();
    await api.characters.updateDetails("Ada", { name: "Ada Two" });
    const asked = engine.requests.length;
    (store.putCharacter as ReturnType<typeof vi.fn>).mockClear();

    const flushing = api.characters.flushOnPageHide();
    // Started before anything is awaited: an unloading page waits for nothing.
    expect(store.putCharacter).toHaveBeenCalledTimes(1);
    expect(lastPut(store).xml).toBe(engine.document("Ada"));
    expect(lastPut(store).summary).toMatchObject({ id: "Ada", name: "Ada Two" });
    await flushing;
    expect(engine.requests.length).toBe(asked);
    expect(api.characters.hasUnsavedChanges("Ada")).toBe(false);
  });

  it.each([
    ["the document is held", async () => undefined],
    ["the content was just rebuilt", async (api: ReturnType<typeof createEngineApi>) => { await api.content.reload(); }],
  ])("undoes to the pre-edit document when the worker is busy and %s", async (_case, prepare) => {
    const { engine, api } = await editedCharacter();
    await api.characters.updateDetails("Ada", { name: "One" });
    await prepare(api);
    const before = engine.document("Ada");

    // A sheet build keeps the worker busy, so reads posted now wait and a write overtakes them.
    const sheet = engine.holdSheet();
    const building = api.characters.sheetBytes("Ada");
    await sheet.started;
    const editing = api.characters.updateDetails("Ada", { name: "Two" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    sheet.release();
    await editing;
    await building;
    expect(fieldsOf(engine.document("Ada")).name).toBe("Two");

    await api.characters.undoLastChange("Ada");
    expect(engine.document("Ada")).toBe(before);
  });

  it("writes the summary from the document after an edit that returns no character detail", async () => {
    const { store, api } = await editedCharacter();
    await api.characters.saveCustomDraft("Ada", { name: "Moon & Tide Elf" } as never);
    // Give any background export time to land, as the old held summary had.
    await new Promise((resolve) => setTimeout(resolve, 5));

    void api.characters.flushOnPageHide();
    expect(lastPut(store).summary).toEqual({
      id: "Ada",
      name: "Ada",
      race: "Moon & Tide Elf",
      class: "",
      background: "",
      level: "1",
      portraitBase64: null,
    });
  });

  it("lists the same summary the debounced write stores", async () => {
    const { characters, api } = await editedCharacter();
    await api.characters.saveCustomDraft("Ada", { name: "Hill Dwarf" } as never);
    await api.characters.saveCharacter("Ada");
    expect(characters.get("Ada")!.summary).toMatchObject({ id: "Ada", race: "Hill Dwarf", level: "1" });
    expect(await api.characters.list()).toEqual([characters.get("Ada")!.summary]);
  });
});
