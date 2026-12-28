import {
  createEngineClient,
  type AbilityScoresDto,
  type ApplyPlayCostsRequest,
  type ClientWorkerPort,
  type CoinageDto,
  type ContentElementsQueryDto,
  type CustomEntryDraft,
  type CustomPackDraft,
  type EngineClient,
  type EngineMethodName,
  type EngineWorkerMessage,
  type MethodArgs,
  type MethodResult,
  type PackCheckRequest,
  type SheetPageInclusionsDto,
  type TrackerDef,
  type WireObject,
} from "@forge-cb/api";
import { CHARACTER_LOAD_MANIFEST, FAST_START_MANIFEST, queueKindFor } from "@forge-cb/api";
import { localStore as defaultStore } from "./localStore.js";
import { contentStoragePath, createContentSourceId } from "./contentStorage.js";
import { findMatchingContentSources, fingerprintContentSource } from "./contentDuplicates.js";
import {
  createFastStartIdentity,
  createFastStartRecord,
  resolveFastStartEngineVersion,
  validateFastStartRecord,
} from "./fastStartSnapshot.js";
import { stableHash } from "../cloud/librarySnapshot.js";
import { forgetPlayData } from "../play/playStore.js";
import {
  normalizeRestrictedSourceIds,
  readDefaultRestrictedSourceIds,
} from "../sourcePreferences.js";
import { normalizeRulesetMode, readDefaultRulesetMode } from "../rulesetPreferences.js";
import { ACCEPTED_CHARACTER_PACKAGE_TOKENS, CHARACTER_PACKAGE_TOKEN } from "../storageNames.js";

type AnyRecord = Record<string, unknown>;
type ContentFileRecord = {
  path: string;
  base64: string;
  sourceId?: string;
  relativePath?: string;
};

type LevelUpMode = MethodArgs<"levelUp">[1]["mode"];
type DelevelMode = MethodArgs<"delevel">[1]["mode"];
type AttackDirection = MethodArgs<"moveAttack">[2]["direction"];

/**
 * What callers pass to `content.elements`: the contract's query without the
 * paging and source aliases (the request sends the canonical `skip`, `take`
 * and `source`). The shopping filters may arrive unset (null, or an empty
 * field's text) and are sent only when set.
 */
export type ContentElementsParams = Omit<
  ContentElementsQueryDto,
  "offset" | "limit" | "sourceId" | "equipmentKind" | "rarity" | "proficiency" | "maxPriceGp"
> & {
  equipmentKind?: string | null;
  rarity?: string | null;
  proficiency?: ContentElementsQueryDto["proficiency"] | null;
  maxPriceGp?: number | string | null;
};

/** A pre-import duplicate verdict: the incoming files and the stored sources they match. */
type DuplicateImport = Awaited<ReturnType<typeof findMatchingContentSources>>;

type ProgressState = {
  active: boolean;
  percentage: number | null;
  message: string;
  error: string | null;
  phase?: string;
  /** Character progress only: the character being loaded or imported. */
  id?: string;
};

/** The engine worker's start-up, as the boot progress subscribers see it. */
type BootState = {
  phase: string;
  interactive: boolean;
  supplementsLoaded: boolean;
  bootMode: string | null;
  snapshotLoaded: boolean;
  snapshotError: string | null;
  cacheState: string;
  cacheError: string | null;
  metrics: Record<string, unknown>;
  error?: string | null;
  percentage?: number | null;
};

const FAST_START_IDENTITY = FAST_START_MANIFEST;
const CHARACTER_LOAD_IDENTITY = CHARACTER_LOAD_MANIFEST;

function utf8ToBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToUtf8(value: string): string {
  const binary = atob(value);
  // A plain loop: every edit decodes its document, and a portrait makes it
  // hundreds of kilobytes, where Uint8Array.from's mapping is many times slower.
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

/**
 * Content reaches the transport in three shapes: browser File handles from the
 * file picker, already-read byte candidates from the folder and web importer
 * (which reads, downloads, and resolves index references before handing files
 * over), and stored records that already carry base64. Every shape is reduced
 * to the file's own bytes so the engine decodes exactly what was on disk or on
 * the wire rather than a re-encoded copy.
 */
async function contentInputBase64(input: unknown): Promise<string> {
  const direct = asBytes(input);
  if (direct) return bytesToBase64(direct);
  const record = (input ?? {}) as AnyRecord;
  if (typeof record.base64 === "string") return record.base64;
  const bytes = asBytes(record.bytes);
  if (bytes) return bytesToBase64(bytes);
  if (typeof record.arrayBuffer === "function") {
    return bytesToBase64(new Uint8Array(await (input as Blob).arrayBuffer()));
  }
  if (typeof record.text === "function") {
    return utf8ToBase64(await (record.text as () => Promise<string>)());
  }
  if (typeof record.text === "string") return utf8ToBase64(record.text);
  throw new Error("Unsupported content upload input: expected a file, bytes, text, or base64 content.");
}

function contentInputPath(input: unknown, body: unknown): string {
  const wrapper = (input ?? {}) as AnyRecord;
  const source = (body ?? {}) as AnyRecord;
  for (const value of [
    wrapper.relativePath,
    source.relativePath,
    source.webkitRelativePath,
    source.name,
    wrapper.name,
  ]) {
    const path = typeof value === "string" ? value.trim() : "";
    if (path) return path;
  }
  throw new Error("Content upload input is missing a file name.");
}

/** Normalize any supported upload shape into `{ relativePath, base64 }` records. */
async function contentUploadRecords(inputs: unknown): Promise<Array<{ relativePath: string; base64: string }>> {
  const records: Array<{ relativePath: string; base64: string }> = [];
  for (const input of (Array.isArray(inputs) ? inputs : []) as unknown[]) {
    const body = (input as AnyRecord)?.file ?? input;
    records.push({
      relativePath: contentInputPath(input, body),
      base64: await contentInputBase64(body),
    });
  }
  return records;
}

/** The character detail the UI reads: the engine's projection with the portrait the transport keeps. */
type CharacterDetail = AnyRecord & { portraitBase64: string | null };

function withPortrait(detail: WireObject, portraitBase64: string | null): CharacterDetail {
  return { ...detail, portraitBase64: portraitBase64 ?? null };
}

/** A mutation result that is the character detail (it carries the character id), not a narrower projection. */
function isCharacterDetail(result: unknown): result is WireObject & { id: unknown } {
  return typeof result === "object" && result !== null && "id" in result;
}

function portraitFromXml(xml: string): string | null {
  const match = xml.match(/<portrait\b[^>]*>[\s\S]*?<base64\b[^>]*>([\s\S]*?)<\/base64>/i);
  // The engine writes the base64 region as CDATA; the wrapper must not leak
  // into the data URL handed to <img>.
  return (match?.[1] ? decodeXmlText(match[1]).trim() : "") || null;
}

/**
 * One undo snapshot, held as UTF-8 bytes. A portrait's base64 is most of a
 * document and rarely changes, so it is cut out of the document and held on
 * its own (`portrait`), shared with the entry beneath when it is the same.
 * Bytes rather than string slices: a sliced string keeps its whole parent
 * document alive, which would defeat the sharing.
 */
type UndoEntry =
  | { whole: Uint8Array }
  | { head: Uint8Array; portrait: Uint8Array; tail: Uint8Array };

/** The portrait's base64 region (the text between its <base64> tags), or null when it is absent or empty. */
function portraitRegion(xml: string): { start: number; end: number } | null {
  const match = /(<portrait\b[^>]*>[\s\S]*?<base64\b[^>]*>)([\s\S]*?)<\/base64>/i.exec(xml);
  if (match === null || match[2]!.length === 0) return null;
  const start = match.index + match[1]!.length;
  return { start, end: start + match[2]!.length };
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

/**
 * Per-character undo history: the documents as they stood before each
 * mutation, newest last, at most `limit` per character. A portrait unchanged
 * from the entry beneath is held once for both. Exported so tests can read
 * the bytes held (`heldBytes`).
 */
export function createUndoHistory(limit: number) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  const stacks = new Map<string, UndoEntry[]>();

  const toEntry = (xml: string, previous: UndoEntry | undefined): UndoEntry => {
    const region = portraitRegion(xml);
    if (region === null) return { whole: encoder.encode(xml) };
    const encoded = encoder.encode(xml.slice(region.start, region.end));
    const portrait = previous !== undefined && "portrait" in previous && sameBytes(previous.portrait, encoded)
      ? previous.portrait
      : encoded;
    return { head: encoder.encode(xml.slice(0, region.start)), portrait, tail: encoder.encode(xml.slice(region.end)) };
  };

  const fromEntry = (entry: UndoEntry): string => {
    if ("whole" in entry) return decoder.decode(entry.whole);
    const bytes = new Uint8Array(entry.head.byteLength + entry.portrait.byteLength + entry.tail.byteLength);
    bytes.set(entry.head, 0);
    bytes.set(entry.portrait, entry.head.byteLength);
    bytes.set(entry.tail, entry.head.byteLength + entry.portrait.byteLength);
    return decoder.decode(bytes);
  };

  return {
    push(id: string, xml: string): void {
      const stack = stacks.get(id) ?? [];
      stack.push(toEntry(xml, stack.at(-1)));
      if (stack.length > limit) stack.shift();
      stacks.set(id, stack);
    },
    /** The newest snapshot, removed from the history; undefined when there is none. */
    pop(id: string): string | undefined {
      const stack = stacks.get(id);
      const entry = stack?.pop();
      if (stack !== undefined && stack.length === 0) stacks.delete(id);
      return entry === undefined ? undefined : fromEntry(entry);
    },
    depth: (id: string): number => stacks.get(id)?.length ?? 0,
    delete(id: string): void { stacks.delete(id); },
    clear(): void { stacks.clear(); },
    /** The bytes one character's history holds, each shared portrait counted once. */
    heldBytes(id: string): number {
      const counted = new Set<Uint8Array>();
      let total = 0;
      for (const entry of stacks.get(id) ?? []) {
        const parts = "whole" in entry ? [entry.whole] : [entry.head, entry.portrait, entry.tail];
        for (const part of parts) {
          if (counted.has(part)) continue;
          counted.add(part);
          total += part.byteLength;
        }
      }
      return total;
    },
  };
}

function decodeXmlText(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#([0-9]+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

// Packages are files users keep and share, so the reader accepts every format
// token the host lists as legacy as well as the current one; only the writer
// uses the current token.
const CHARACTER_PACKAGE_FORMATS = new Set<string>(ACCEPTED_CHARACTER_PACKAGE_TOKENS);

/**
 * The `.dnd5e-pkg` package format: a JSON envelope
 * `{format:"fcb-character-package",version:1,character:{id,xml},content:[{path,base64}],packs?:[...]}`
 * bundling the character document with the custom-content files it depends on.
 * `packs` is optional: the homebrew packs (drafts included) the character uses, so another device
 * can open them for editing. A reader that does not know it reads the rest unchanged.
 * Returns null for anything that is not such an envelope so plain `.dnd5e`
 * XML (and misnamed files) fall through to the XML importer unchanged.
 */
function parseCharacterPackage(text: string): { id: string | null; xml: string; content: Array<{ path: string; base64: string }>; packs: unknown[] } | null {
  if (!/^\uFEFF?\s*\{/.test(text)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  const envelope = (parsed ?? {}) as AnyRecord;
  if (typeof envelope.format !== "string" || !CHARACTER_PACKAGE_FORMATS.has(envelope.format)) return null;
  const character = (envelope.character ?? {}) as AnyRecord;
  if (typeof character.xml !== "string" || character.xml.trim() === "") {
    throw new Error("Could not read the character. Nothing was changed.");
  }
  const content = (Array.isArray(envelope.content) ? envelope.content : [])
    .map((entry) => entry as AnyRecord)
    .filter((entry) => entry && typeof entry.path === "string" && typeof entry.base64 === "string")
    .map((entry) => ({ path: String(entry.path), base64: String(entry.base64) }));
  const packs = Array.isArray(envelope.packs) ? envelope.packs : [];
  return { id: typeof character.id === "string" ? character.id : null, xml: character.xml, content, packs };
}

function characterNameFromXml(xml: string, fallback: string): string {
  const candidates = [
    /<character\b[^>]*\bname\s*=\s*["']([^"']+)["']/i,
    /<display-properties\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>/i,
    /<input\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>/i,
  ];
  for (const pattern of candidates) {
    const match = xml.match(pattern);
    const value = match?.[1] ? decodeXmlText(match[1]).trim() : "";
    if (value) return value;
  }
  return fallback.trim() || "Imported character";
}

function characterFile(text: string, filename: string) {
  const pkg = parseCharacterPackage(text);
  const xml = pkg ? pkg.xml : text;
  const requestedName = characterNameFromXml(xml, filename.replace(/\.dnd5e(?:-pkg)?$/i, ""));
  return { pkg, xml, requestedName };
}

function availableCharacterId(name: string, existing: AnyRecord[]): string {
  const used = new Set(existing.map((record) => String(record.id)));
  let id = name;
  for (let suffix = 2; used.has(id); suffix++) id = `${name} (${suffix})`;
  return id;
}

// Inspect the same envelope, identity and display fields as the importer,
// without contacting the worker or installing any of the bundled content.
export async function previewCharacterFile(file: File, existing: AnyRecord[], store = defaultStore) {
  const { pkg, xml, requestedName } = characterFile(await file.text(), file.name);
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.documentElement?.localName !== "character" || doc.querySelector("parsererror")) {
    throw new Error("Choose a .dnd5e character or a .dnd5e-pkg package.");
  }
  const id = availableCharacterId(requestedName, existing);
  const { race, level, class: characterClass, background } = summaryFromXml(id, xml);
  return {
    id, requestedName, race, level, class: characterClass, background,
    rulesetMode: normalizeRulesetMode(doc.querySelector("character > ruleset")?.getAttribute("mode")),
    files: pkg?.content.map((entry) => entry.path) ?? [],
    packs: pkg?.packs.length ? await (await import("./packBundle.js")).previewBundledPacks(store, pkg.packs) : [],
  };
}

function isUnavailable(error: unknown): boolean {
  return error instanceof Error && /unavailable|unsupported/i.test(error.message);
}

/**
 * A snapshot-booted engine holds no raw content files, so incremental
 * ingest/remove calls fail asking for a full rebuild; the callers below all
 * follow up with an authoritative rebuild from the store, so this error is
 * their signal to skip straight to it. Engine rejections arrive as typed
 * `{code, message}` objects rather than Error instances.
 */
function needsFullContentRebuild(error: unknown): boolean {
  const message = error instanceof Error
    ? error.message
    : typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message)
      : "";
  return /full content rebuild/i.test(message);
}

/** What a rebuild found in these files (duplicate ids, files with nothing in them and the like), out of all it installed. */
function findingsAbout(files: ReadonlyArray<{ path: string }>, rebuilt: WireObject): unknown[] {
  if (!Array.isArray(rebuilt.diagnostics)) return [];
  const paths = new Set(files.map((file) => file.path));
  return rebuilt.diagnostics.filter((finding: { file: string }) => paths.has(finding.file));
}

function uploadFileResult(record: AnyRecord, accepted = true, error?: string): AnyRecord {
  return {
    path: record.path,
    relativePath: record.relativePath ?? record.path,
    fileName: record.relativePath ?? record.path,
    accepted,
    ...(record.sourceId ? { sourceId: record.sourceId } : {}),
    ...(error ? { error } : {}),
  };
}

function contentRecordPaths(records: unknown): string[] {
  if (!Array.isArray(records)) return [];
  return records
    .map((record) => typeof record === "string" ? record : record?.path)
    .filter((path): path is string => typeof path === "string" && path.length > 0);
}

/** The library card's fields, as stored beside a character's document. */
type CharacterSummary = {
  id: string;
  name: string;
  race: string;
  class: string;
  background: string;
  level: string;
  portraitBase64: string | null;
};

/** One child's decoded, trimmed text; null when the child is absent, "" when it is empty. */
function childText(region: string, tag: string): string | null {
  const match = region.match(new RegExp(`<${tag}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${tag}\\s*>)`, "i"));
  if (match === null) return null;
  return match[1] === undefined ? "" : decodeXmlText(match[1]).trim();
}

/**
 * The library summary, read from the document's `<display-properties>`: the
 * engine maps the character's name, species, class, background and level
 * from those children and keeps them current, so the document a write stores
 * also says what its card shows. Read the way the engine reads them: absent
 * or empty text is "", and a missing or unreadable level is 1.
 */
function summaryFromXml(id: string, xml: string): CharacterSummary {
  const display = xml.match(/<display-properties\b[^>]*>([\s\S]*?)<\/display-properties>/i)?.[1] ?? "";
  const level = Number.parseInt(childText(display, "level") ?? "", 10);
  return {
    id,
    name: childText(display, "name") ?? "",
    race: childText(display, "race") ?? "",
    class: childText(display, "class") ?? "",
    background: childText(display, "background") ?? "",
    level: String(Number.isNaN(level) ? 1 : level),
    portraitBase64: portraitFromXml(display),
  };
}

/**
 * Every field of `T`, each written out though it may be undefined, so a
 * request built from it that forgets a field does not compile.
 */
type Exhaustive<T> = { [K in keyof Required<T>]: T[K] | undefined };

/** The request with its undefined fields left off the wire, as absent filters. */
function definedFields<T extends object>(fields: Exhaustive<T>): T {
  // Dropping only undefined values keeps every field the type requires.
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

type EquipmentShoppingFilters = Pick<ContentElementsQueryDto, "equipmentKind" | "rarity" | "proficiency" | "maxPriceGp">;

// The item browser's shopping filters, sent only when set: the engine treats any
// present `maxPriceGp` (null included) as a request for priced equipment only.
function equipmentShoppingFilters(params: ContentElementsParams): Exhaustive<EquipmentShoppingFilters> {
  const maxPriceGp = params.maxPriceGp === "" || params.maxPriceGp === null ? Number.NaN : Number(params.maxPriceGp);
  return {
    equipmentKind: typeof params.equipmentKind === "string" && params.equipmentKind !== "" ? params.equipmentKind : undefined,
    rarity: typeof params.rarity === "string" && params.rarity !== "" ? params.rarity : undefined,
    proficiency: params.proficiency === "proficient" || params.proficiency === "not-proficient" ? params.proficiency : undefined,
    maxPriceGp: Number.isFinite(maxPriceGp) && maxPriceGp >= 0 ? maxPriceGp : undefined,
  };
}

function unsupported(method: string): never {
  throw new Error(`FCB engine method '${method}' is unavailable in this worker.`);
}

/**
 * Calls one engine method with the arguments its contract declares and returns
 * its contract result. A worker built before a method existed has no function
 * for it, so the call fails as unavailable rather than as a TypeError.
 */
function invokeMethod<M extends EngineMethodName>(client: EngineClient, method: M, ...args: MethodArgs<M>): Promise<MethodResult<M>> {
  const operation: unknown = client[method];
  if (typeof operation !== "function") unsupported(method);
  // EngineClient maps every method name to its own signature; for a generic M
  // the compiler cannot relate `client[method]` to `MethodArgs<M>`.
  return (operation as (...values: MethodArgs<M>) => Promise<MethodResult<M>>)(...args);
}

/** Per-call options a cancellable transport method accepts. */
export interface AbortOptions {
  signal?: AbortSignal;
}

function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Settles with `operation` unless `signal` aborts first, in which case it
 * rejects with an AbortError at once. The worker may still finish the call;
 * its result is dropped, so a caller that aborted never sees a stale answer.
 * Call it around each await of a cancellable method.
 */
function unlessAborted<T>(signal: AbortSignal | undefined, operation: Promise<T>): Promise<T> {
  if (signal === undefined) return operation;
  if (signal.aborted) {
    operation.catch(() => undefined);
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    operation.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) reject(abortError());
        else resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(signal.aborted ? abortError() : error);
      },
    );
  });
}

function workerPort(): ClientWorkerPort {
  const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const configured = env?.VITE_FCB_WORKER_URL?.trim();
  const worker = configured
    ? new Worker(new URL(configured, document.baseURI), { type: "module" })
    : new Worker(new URL("./engineWorker.ts", import.meta.url), { type: "module" });
  return worker as unknown as ClientWorkerPort;
}

/** Per-render choices passed through to the sheet worker. */
export interface SheetRenderOptions {
  templateSet?: "2014" | "2024" | "2024-hybrid";
  /** The character page's layout switches; the set's own page when omitted. */
  layout?: { top?: boolean | null; split?: boolean | null; readable?: boolean | null };
  emphasizeAbilityModifiers?: boolean;
  includeAttackNotes?: boolean;
  colours?: { accent?: string; lines?: string; text?: string };
  fonts?: { titles?: string; captions?: string; body?: string; numbers?: string };
  brandImage?: string;
  footerText?: string;
}

type GenerateSheetRequest = MethodArgs<"generateSheet">[1];

/**
 * What a sheet download takes: the model request's page and print choices,
 * with the attack-note overflow the PDF writer adds among the pages, and how
 * the render looks. The body face comes from `fonts.body`.
 */
export type SheetBytesOptions = Partial<Omit<GenerateSheetRequest, "include" | "bodyFace">> &
  Omit<SheetRenderOptions, "includeAttackNotes"> & {
    include?: SheetPageInclusionsDto & { attackNotes?: boolean };
  };

interface SheetRenderRequest extends SheetRenderOptions {
  id: number;
  model: WireObject;
  templateBase: string;
}

type SheetRenderResponse =
  | { id: number; ok: true; bytes: ArrayBuffer }
  | { id: number; ok: false; error: string };

export interface EngineTransportOptions {
  client?: EngineClient;
  worker?: ClientWorkerPort;
  store?: typeof defaultStore;
  onBootProgress?: (state: BootState) => void;
  /** Injectable sheet renderer (tests); defaults to the dedicated render worker. */
  sheetRenderer?: (model: WireObject, templateBase: string, render: SheetRenderOptions) => Promise<Uint8Array<ArrayBuffer>>;
}

export function createEngineApi(options: EngineTransportOptions = {}) {
  const store = options.store ?? defaultStore;
  // Counts the requests that can change what the engine holds. Each one is
  // counted as it is posted, before the worker can run it, so a document
  // exported while the count stood still is the engine's copy (see
  // engineDocuments below).
  let engineWrites = 0;
  /** Every engine call goes through here, so no write can go uncounted. */
  const invoke = <M extends EngineMethodName>(engine: EngineClient, method: M, ...args: MethodArgs<M>): Promise<MethodResult<M>> => {
    if (queueKindFor(method) !== "read-only") engineWrites += 1;
    return invokeMethod(engine, method, ...args);
  };
  let client: EngineClient | null = options.client ?? null;
  let loadedId: string | null = null;
  let characterLoadPromise: Promise<CharacterDetail> | null = null;
  let bootPromise: Promise<void> | null = null;
  let contentBootPromise: Promise<void> | null = null;
  let contentBootError: unknown = null;
  let liveUploadedFiles = new Map<string, string>();
  let portraitBase64: string | null = null;
  let engineVersion: string | null = null;
  let snapshotRebuildTimer: ReturnType<typeof setTimeout> | null = null;
  let snapshotBuildInFlight = false;
  // A snapshot taken while trying a package would cache its rules under the old library's identity.
  let stagingPackage = false;
  let fastStartState: AnyRecord = {
    enabled: true,
    supported: true,
    readiness: "not-built",
    lastBuildAt: null,
    snapshotSizeBytes: 0,
    hasRawContentPack: false,
    usedSnapshot: false,
    bootMode: null,
    error: null,
  };
  const fastStartSubscribers = new Set<(state: AnyRecord) => void>();
  let bootState: BootState = {
    phase: "idle",
    interactive: false,
    supplementsLoaded: false,
    bootMode: null,
    snapshotLoaded: false,
    snapshotError: null,
    cacheState: "ready",
    cacheError: null,
    metrics: {},
  };
  let contentState: ProgressState = {
    active: false,
    percentage: null,
    message: "Content library ready",
    error: null,
    phase: "ready",
  };
  let characterState: ProgressState = {
    active: false,
    percentage: null,
    message: "Preparing character…",
    error: null,
  };
  const bootSubscribers = new Set<(state: BootState) => void>();
  const contentSubscribers = new Set<(state: ProgressState) => void>();
  const characterSubscribers = new Set<(state: ProgressState) => void>();

  const publish = <T>(subscribers: Set<(state: T) => void>, state: T) => {
    for (const subscriber of subscribers) {
      try {
        subscriber(state);
      } catch {
        // A UI listener must not break the worker transport.
      }
    }
  };
  const updateBoot = (patch: Partial<BootState>) => {
    bootState = { ...bootState, ...patch };
    options.onBootProgress?.(bootState);
    publish(bootSubscribers, bootState);
  };
  const updateContent = (patch: Partial<ProgressState>) => {
    contentState = { ...contentState, ...patch };
    publish(contentSubscribers, contentState);
  };
  const updateCharacter = (patch: Partial<ProgressState>) => {
    characterState = { ...characterState, ...patch };
    publish(characterSubscribers, characterState);
  };
  const updateFastStart = (patch: Partial<AnyRecord>) => {
    fastStartState = { ...fastStartState, ...patch };
    publish(fastStartSubscribers, fastStartState);
  };

  const onEvent = (event: EngineWorkerMessage) => {
    // Responses carry no `type`; the client settles them itself.
    if (!("type" in event)) return;
    if (event.type === "ready") {
      const version = event.metrics.engineVersion;
      if (typeof version === "string" && version !== "") engineVersion = version;
      updateBoot({ phase: "ready", interactive: true, metrics: event.metrics });
    } else if (event.type === "fatal") {
      updateBoot({ phase: "error", interactive: false, error: event.error });
      updateContent({ active: false, error: event.error });
      updateCharacter({ active: false, error: event.error });
    } else if (event.type === "progress") {
      const patch = {
        active: event.active,
        percentage: event.percentage,
        message: event.message,
        error: null,
      };
      if (event.scope === "content") updateContent(patch);
      else updateCharacter(patch);
    } else if (event.type === "queue") {
      if (event.queueKind === "homebrew" || event.queueKind === "content-write") {
        updateContent({
          active: event.phase !== "complete",
          phase: event.phase,
          message: event.phase === "waiting" ? "Waiting for the engine…" : "Updating content…",
        });
      }
    }
  };

  const getClient = (): EngineClient => {
    if (client) return client;
    client = createEngineClient(options.worker ?? workerPort(), { onEvent });
    return client;
  };

  const ensureBooted = async (): Promise<EngineClient> => {
    const engine = getClient();
    if (!bootPromise) {
      bootPromise = (async () => {
        updateBoot({ phase: "runtime", interactive: false, error: null });
        // The browser worker owns corpus loading. The request is deliberately small and
        // version-stable so deployments can provide a deterministic static content artifact.
        const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
        const contentUrl =
          env?.VITE_FCB_CONTENT_URL ??
          `${env?.BASE_URL ?? "/"}content/manifest.json`;
        try {
          // Keep runtime startup independent from content startup. Runtime callers may become
          // responsive early, but character restore and content queries use ensureContentReady.
          // Content boot starts immediately (no artificial delay): the worker is ready for
          // runtime calls on its own, and deferring content only delays the first library.
          await invoke(engine, "boot", { source: "bundled" });
          contentBootError = null;
          updateContent({ active: true, phase: "content", error: null, message: "Loading rules content…" });
          contentBootPromise = new Promise((resolve) => {
            void (async () => {
              try {
                // Snapshot-first boot: a valid Fast Start snapshot replaces the
                // fetch-and-parse pipeline entirely; any miss falls back to the
                // raw rebuild and schedules a background snapshot build.
                const snapshotUsed = await tryBootFromSnapshot(engine, contentUrl);
                if (!snapshotUsed) {
                  await rebuildContentFromStore(engine, contentUrl);
                }
                updateBoot({ phase: "complete", supplementsLoaded: true, error: null, percentage: 100 });
                updateContent({ active: false, phase: "ready", percentage: 100, message: "Content library ready", error: null });
              } catch (error) {
                contentBootError = error;
                updateBoot({ phase: "supplements-error", supplementsLoaded: false, error: error instanceof Error ? error.message : String(error) });
                updateContent({ active: false, phase: "error", error: error instanceof Error ? error.message : String(error), message: "Content library failed to load" });
              } finally {
                resolve();
              }
            })();
          });
        } catch (error) {
          // Older workers initialize their library during bootstrap and do not expose boot.
          // Preserve a useful error for malformed calls, while allowing those workers to run.
          if (!isUnavailable(error)) throw error;
          contentBootError = null;
          updateContent({ active: false, phase: "ready", percentage: 100, message: "Content library ready", error: null });
        }
        updateBoot({ phase: "runtime-ready", interactive: true, supplementsLoaded: contentBootPromise === null, percentage: null });
      })().catch((error) => {
        bootPromise = null;
        updateBoot({ phase: "error", interactive: false, error: error instanceof Error ? error.message : String(error) });
        throw error;
      });
    }
    await bootPromise;
    return engine;
  };

  const ensureContentReady = async (): Promise<EngineClient> => {
    const engine = await ensureBooted();
    if (contentBootPromise) await contentBootPromise;
    if (contentBootError) throw contentBootError;
    return engine;
  };

  const contentManifestUrl = (): string => {
    const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
    return env?.VITE_FCB_CONTENT_URL ?? `${env?.BASE_URL ?? "/"}content/manifest.json`;
  };

  /**
   * The Fast Start identity covers everything the built library depends on:
   * the bundled manifest's per-file digests plus a digest of every uploaded
   * record — so any content change simply misses the snapshot instead of
   * needing explicit invalidation.
   */
  const computeSnapshotIdentity = async (
    bundledUrl: string,
  ): Promise<{ identity: AnyRecord; records: ContentFileRecord[]; contentRevision: number } | null> => {
    const env = (import.meta as ImportMeta & { env?: Record<string, string | boolean | undefined> }).env;
    const identityVersion = resolveFastStartEngineVersion(
      {
        dev: env?.DEV === true,
        fingerprint: typeof env?.VITE_FCB_ENGINE_FINGERPRINT === "string" ? env.VITE_FCB_ENGINE_FINGERPRINT : undefined,
        override: typeof env?.VITE_FCB_FAST_START === "string" ? env.VITE_FCB_FAST_START : undefined,
      },
      engineVersion,
    );
    if (identityVersion === null) return null;
    if (typeof store.listContentWithRevision !== "function") return null;
    const response = await fetch(bundledUrl);
    if (!response.ok) return null;
    const manifest = (await response.json()) as { files?: Array<{ path?: string; sha256?: string }>; profile?: string; digest?: string };
    if (!Array.isArray(manifest.files)) return null;
    const bundledHashes: Array<{ path: string; hash: string }> = [];
    for (const file of manifest.files) {
      if (typeof file?.path !== "string" || !/^[a-f0-9]{64}$/.test(String(file?.sha256 ?? ""))) return null;
      bundledHashes.push({ path: `bundled/${file.path}`, hash: `sha256:${file.sha256}` });
    }
    const { records, revision } = (await store.listContentWithRevision()) as { records: AnyRecord[]; revision: number };
    const uploaded: ContentFileRecord[] = records.map((record) => ({
      path: String(record.path),
      base64: String(record.base64),
    }));
    const uploadedHashes = await Promise.all(
      [...uploaded]
        .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
        .map(async (file) => ({
          path: `uploads/${file.path}`,
          hash: await stableHash({ path: file.path, base64: file.base64 }),
        })),
    );
    const buildIdentity = createFastStartIdentity as unknown as (options: AnyRecord) => Promise<AnyRecord | null>;
    const identity = await buildIdentity({
      engineVersion: identityVersion,
      publicContentProfile: String(manifest.profile ?? "public-base"),
      orderedFileHashes: [...bundledHashes, ...uploadedHashes],
      sources: [{ kind: "bundled-manifest", location: bundledUrl, revision: String(manifest.digest ?? "") }],
    });
    if (!identity) return null;
    return { identity: identity as AnyRecord, records: uploaded, contentRevision: Number(revision) || 0 };
  };

  /** Boots the engine library from a stored snapshot; false on any miss. */
  const tryBootFromSnapshot = async (engine: EngineClient, bundledUrl: string): Promise<boolean> => {
    if (typeof store.getFastStartSnapshot !== "function") return false;
    let context: Awaited<ReturnType<typeof computeSnapshotIdentity>> = null;
    try {
      context = await computeSnapshotIdentity(bundledUrl);
    } catch {
      return false;
    }
    if (!context) return false;
    const key = String(context.identity.key);
    try {
      const record = await store.getFastStartSnapshot(key);
      if (!record) return false;
      const validation = await validateFastStartRecord(record, context.identity);
      if (!validation.valid || !validation.body) {
        await store.markFastStartSnapshotInvalid?.(key, validation.reason ?? "invalid snapshot");
        return false;
      }
      await invoke(engine, "boot", {
        body: validation.body.buffer,
        manifest: FAST_START_IDENTITY,
        expectedIdentity: FAST_START_IDENTITY,
      });
      liveUploadedFiles = new Map(context.records.map((record) => [record.path, record.base64]));
      updateFastStart({
        readiness: "ready",
        usedSnapshot: true,
        bootMode: "snapshot",
        lastBuildAt: (record as AnyRecord).createdAt ?? null,
        snapshotSizeBytes: Number((record as AnyRecord & { manifest?: AnyRecord }).manifest?.bodyBytes) || 0,
        error: null,
      });
      return true;
    } catch (error) {
      // A rejected or unreadable snapshot must never break boot: drop it and
      // fall back to the raw content pipeline.
      await store.markFastStartSnapshotInvalid?.(key, error instanceof Error ? error.message : String(error)).catch(() => undefined);
      return false;
    }
  };

  /** Prepares the engine snapshot and stores it, gated on the content revision. */
  const buildFastStartSnapshot = async (engine: EngineClient): Promise<void> => {
    if (snapshotBuildInFlight || stagingPackage) return;
    snapshotBuildInFlight = true;
    try {
      const context = await computeSnapshotIdentity(contentManifestUrl());
      if (!context || stagingPackage) return;
      const prepared = await invoke(engine, "prepareFastStartSnapshot");
      const buffer = await invoke(engine, "getFastStartSnapshotBuffer");
      const record = await createFastStartRecord({
        identity: context.identity,
        body: buffer,
        engineMetadata: {
          libraryKind: prepared.libraryKind,
          bodyCodec: "gzip-json",
          elementCount: prepared.elementCount,
          elementTypeCount: Object.keys(prepared.typeCounts ?? {}).length,
          orderedElementDigest: `sha256:${prepared.orderedLibraryDigest}`,
          diagnosticsDigest: `sha256:${prepared.diagnosticsDigest}`,
          snapshotBytes: prepared.serializedBytes,
          snapshotBodyBytes: prepared.compressedBytes,
          snapshotSerializeMs: prepared.serializationMs,
          snapshotCompressMs: prepared.compressionMs,
        },
      });
      if (typeof store.putFastStartSnapshotIfCurrent === "function") {
        await store.putFastStartSnapshotIfCurrent(record, context.contentRevision);
      } else {
        await store.putFastStartSnapshot?.(record);
      }
      updateFastStart({
        readiness: "ready",
        lastBuildAt: (record as AnyRecord).createdAt ?? Date.now(),
        snapshotSizeBytes: Number((record as AnyRecord & { manifest?: AnyRecord }).manifest?.bodyBytes) || 0,
        error: null,
      });
    } catch (error) {
      updateFastStart({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      snapshotBuildInFlight = false;
    }
  };

  const SNAPSHOT_IDLE_DELAY_MS = 750;
  const scheduleSnapshotRebuild = (engine: EngineClient): void => {
    if (snapshotRebuildTimer !== null) clearTimeout(snapshotRebuildTimer);
    snapshotRebuildTimer = setTimeout(() => {
      snapshotRebuildTimer = null;
      void buildFastStartSnapshot(engine);
    }, SNAPSHOT_IDLE_DELAY_MS);
  };

  // Unsaved-change bookkeeping. Every mutation marks its character dirty; the
  // write that lands afterwards clears the mark only if no further mutation
  // arrived while the export was running, so an edit made mid-save is never
  // reported as saved. The UI subscribes to show an unsaved indicator when
  // autosave is off.
  let autosaveEnabled = true;
  let mutationSequence = 0;
  const dirtyIds = new Set<string>();
  const dirtyGeneration = new Map<string, number>();
  const unsavedSubscribers = new Set<(ids: string[]) => void>();
  const publishUnsaved = (): void => {
    const ids = [...dirtyIds];
    for (const callback of unsavedSubscribers) callback(ids);
  };
  const markDirty = (id: string): void => {
    dirtyGeneration.set(id, ++mutationSequence);
    if (dirtyIds.has(id)) return;
    dirtyIds.add(id);
    publishUnsaved();
  };
  const markCleanIfCurrent = (id: string, generation: number | undefined): void => {
    if (dirtyGeneration.get(id) !== generation) return;
    dirtyGeneration.delete(id);
    if (dirtyIds.delete(id)) publishUnsaved();
  };

  // The engine document: a character's document as the engine holds it,
  // taken from each export (the one after every edit above all) and from each
  // document the transport imports. It speaks for the engine only while no
  // write has been posted since: a write posted after an export may overtake
  // it in the worker's queue, so that export's answer is not trusted either.
  // It is held whether or not anything is unsaved, so it is both what a write
  // stores without a worker round trip (a page being unloaded cannot wait for
  // one) and the undo snapshot of the next edit.
  const engineDocuments = new Map<string, { writes: number; xml: string }>();
  const engineDocument = (id: string): string | null => {
    const held = engineDocuments.get(id);
    return held !== undefined && held.writes === engineWrites ? held.xml : null;
  };
  const holdEngineDocument = (id: string, writes: number, xml: string): void => {
    if (writes === engineWrites) engineDocuments.set(id, { writes, xml });
  };
  /** Exports the character's document, and holds it if no write was posted meanwhile. */
  const exportEngineDocument = async (engine: EngineClient, id: string): Promise<string> => {
    const exported = invoke(engine, "exportCharacterXml", id);
    const writes = engineWrites;
    const xml = base64ToUtf8((await exported).base64);
    holdEngineDocument(id, writes, xml);
    return xml;
  };
  /** Replaces the engine's copy with `xml`, which, imported, is the engine document. */
  const importEngineDocument = async (engine: EngineClient, id: string, xml: string): Promise<void> => {
    const imported = invoke(engine, "importCharacterXml", id, utf8ToBase64(xml));
    const writes = engineWrites;
    await imported;
    holdEngineDocument(id, writes, xml);
  };

  const forgetDirty = (id: string): void => {
    dirtyGeneration.delete(id);
    engineDocuments.delete(id);
    if (dirtyIds.delete(id)) publishUnsaved();
  };


  // Undo history: the character's XML as it stood before each mutation,
  // newest last, in both autosave modes. Bounded so a long session cannot
  // grow without limit, and dropped whenever the engine copy is replaced
  // from storage. An unchanged portrait is held once across entries.
  const UNDO_LIMIT = 50;
  const undoStacks = createUndoHistory(UNDO_LIMIT);
  // Told the id and the remaining depth each time an undo steps a character
  // back, so state kept beside the document (the Play tab's) can follow it.
  const undoSubscribers = new Set<(id: string, depth: number) => void>();
  const pushUndo = (id: string, xml: string): void => {
    undoStacks.push(id, xml);
    publishUnsaved();
  };

  // Writes are numbered as they start. One that had to wait for an export
  // stands down if a later one started meanwhile: the later write stores a
  // document at least as new, which this one must not overwrite.
  let writeSequence = 0;
  const latestWrite = new Map<string, number>();
  const writeDocument = async (id: string, xml: string, generation: number | undefined): Promise<void> => {
    latestWrite.set(id, ++writeSequence);
    await store.putCharacter({ id, xml, summary: summaryFromXml(id, xml) });
    markCleanIfCurrent(id, generation);
  };

  // Stores the engine's copy: the held document when it is current, else a
  // fresh export.
  const persist = async (id: string): Promise<void> => {
    const generation = dirtyGeneration.get(id);
    const held = engineDocument(id);
    if (held !== null) return writeDocument(id, held, generation);
    const started = latestWrite.get(id);
    const xml = await exportEngineDocument(await ensureBooted(), id);
    if (latestWrite.get(id) !== started) return;
    await writeDocument(id, xml, generation);
  };

  const nameConflict = (id: string) =>
    new Error(`A character named “${id}” already exists. Open it below or choose another name.`);

  async function saveNewCharacter(engine: EngineClient, id: string, changes?: PackageChanges): Promise<void> {
    const xml = await exportEngineDocument(engine, id);
    try {
      const record = { id, xml, summary: summaryFromXml(id, xml) };
      if (changes) await store.addCharacterPackage(record, changes);
      else if (store.addCharacter) await store.addCharacter(record);
      else await store.putCharacter(record);
    } catch (error) {
      engineDocuments.delete(id);
      if (!changes && error instanceof Error && error.name === "ConstraintError") throw nameConflict(id);
      throw error;
    }
  }

  // Debounced persistence: the deployed app's mutations return before the IndexedDB
  // write lands, so a choice never waits on the store round trip. The
  // last write within the window wins; flushPendingSaves drains the queue at
  // content reloads, character switches, and cloud syncs.
  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const persistInFlight = new Map<string, Promise<unknown>>();

  async function runPersist(id: string): Promise<void> {
    const pending = (async () => {
      try {
        await persist(id);
      } catch (error) {
        // Durability is best-effort on the hot path; the next mutation or a
        // flush retries the write.
        console.warn("debounced persist failed", error);
      }
    })();
    persistInFlight.set(id, pending);
    await pending.finally(() => {
      if (persistInFlight.get(id) === pending) persistInFlight.delete(id);
    });
  }

  // A user-requested save: same in-flight bookkeeping as runPersist, but a
  // failure reaches the caller so the Save button can report it.
  async function persistOrThrow(id: string): Promise<void> {
    const pending = persist(id);
    persistInFlight.set(id, pending);
    try {
      await pending;
    } finally {
      if (persistInFlight.get(id) === pending) persistInFlight.delete(id);
    }
  }

  // Starts (or restarts) the debounced write. With autosave off the edit
  // stays in the engine until the user saves; timers already running were
  // scheduled under autosave and still land.
  function armAutosave(id: string): void {
    if (!autosaveEnabled) return;
    clearTimeout(debounceTimers.get(id));
    debounceTimers.set(id, setTimeout(() => {
      debounceTimers.delete(id);
      void runPersist(id);
    }, 600));
  }

  function schedulePersist(id: string): void {
    markDirty(id);
    armAutosave(id);
  }

  // An edit the engine has just made: marked unsaved at once, and finished
  // only when its document is exported and held, so everything the UI then
  // shows can be written without the worker. A failed export leaves nothing
  // held; the write exports again.
  async function recordEdit(engine: EngineClient, id: string): Promise<void> {
    markDirty(id);
    await exportEngineDocument(engine, id).catch(() => undefined);
    armAutosave(id);
  }

  // Writes every character with unsaved changes, whether or not autosave is
  // on. Callers are the durability boundaries — a content reload rebuilds the
  // engine and a Drive sync uploads the stored copy — where in-memory edits
  // cannot survive, so "manual save" only ever governs writes during editing.
  async function flushPendingSaves(): Promise<void> {
    const ids = new Set([...debounceTimers.keys(), ...dirtyIds]);
    for (const id of ids) {
      clearTimeout(debounceTimers.get(id));
      debounceTimers.delete(id);
    }
    await Promise.all([...persistInFlight.values()]);
    for (const id of ids) await runPersist(id);
  }

  // The page is being hidden or unloaded, and the browser will not wait for a
  // promise. Under autosave every pending write starts now. An edit resolves
  // only once its document is held, so each write goes straight to storage
  // without the worker; an earlier write still waiting on an export stands
  // down for it. Only a character whose document is not held (an edit still
  // under way, or an export that failed) goes through an export, after any
  // write in flight. With autosave off nothing is written; the beforeunload
  // prompt guards those edits. What remains is the browser's limit: it may
  // still drop an IndexedDB write that it kills mid-commit.
  function flushOnPageHide(): Promise<void> {
    if (!autosaveEnabled) return Promise.resolve();
    const ids = new Set([...debounceTimers.keys(), ...dirtyIds]);
    const writes: Array<Promise<unknown>> = [];
    for (const id of ids) {
      clearTimeout(debounceTimers.get(id));
      debounceTimers.delete(id);
      const held = engineDocument(id);
      if (held === null) {
        writes.push(Promise.resolve(persistInFlight.get(id)).then(() => runPersist(id)));
        continue;
      }
      const pending = writeDocument(id, held, dirtyGeneration.get(id)).catch(
        (error: unknown) => console.warn("page-hide save failed", error),
      );
      persistInFlight.set(id, pending);
      writes.push(pending.finally(() => {
        if (persistInFlight.get(id) === pending) persistInFlight.delete(id);
      }));
    }
    return Promise.all(writes).then(() => undefined);
  }

  async function saveCharacter(id?: string): Promise<void> {
    if (id === undefined) {
      await flushPendingSaves();
      return;
    }
    clearTimeout(debounceTimers.get(id));
    debounceTimers.delete(id);
    await persistInFlight.get(id);
    await persistOrThrow(id);
  }

  // Dedicated sheet-render worker: the engine worker returns the cheap sheet
  // model; this worker owns the pdf-lib work on its own thread, so choices and
  // reads never queue behind a PDF render.
  const envForBase = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;
  const sheetTemplateBase = envForBase?.BASE_URL ?? "/";
  let sheetRenderWorker: Worker | null = null;
  let sheetRenderId = 0;
  const pendingSheetRenders = new Map<number, {
    resolve: (bytes: ArrayBuffer) => void;
    reject: (error: Error) => void;
  }>();

  const failAllPendingSheetRenders = (error: Error): void => {
    for (const pending of pendingSheetRenders.values()) pending.reject(error);
    pendingSheetRenders.clear();
  };

  const renderSheetBytes = (model: WireObject, render: SheetRenderOptions): Promise<Uint8Array<ArrayBuffer>> => {
    if (options.sheetRenderer) return options.sheetRenderer(model, sheetTemplateBase, render);
    if (sheetRenderWorker === null) {
      const worker = new Worker(new URL("./sheetRenderWorker.ts", import.meta.url), { type: "module" });
      worker.addEventListener("message", (event) => {
        const response = event.data as SheetRenderResponse;
        if (response === null || typeof response !== "object" || typeof response.id !== "number") return;
        const pending = pendingSheetRenders.get(response.id);
        if (!pending) return;
        pendingSheetRenders.delete(response.id);
        if (response.ok === true) pending.resolve(response.bytes);
        else pending.reject(new Error(response.error));
      });
      worker.addEventListener("error", (event) => {
        sheetRenderWorker = null;
        failAllPendingSheetRenders(new Error(event.message ?? "sheet render worker failed"));
      });
      sheetRenderWorker = worker;
    }
    const id = ++sheetRenderId;
    return new Promise<ArrayBuffer>((resolve, reject) => {
      pendingSheetRenders.set(id, { resolve, reject });
      const request: SheetRenderRequest = {
        id,
        model,
        templateBase: sheetTemplateBase,
        templateSet: render.templateSet,
        layout: render.layout,
        colours: render.colours,
        emphasizeAbilityModifiers: render.emphasizeAbilityModifiers,
        includeAttackNotes: render.includeAttackNotes,
        fonts: render.fonts,
        brandImage: render.brandImage,
        footerText: render.footerText,
      };
      sheetRenderWorker!.postMessage(request);
    }).then((bytes) => new Uint8Array(bytes));
  };

  /**
   * Ensures the character is restored into the engine. When the caller only
   * needs the load guarantee (every mutation path), the already-loaded
   * fast path returns null instead of paying a full detail projection that
   * the caller would discard.
   */
  const ensureLoaded = async (id: string, opts: { detail?: boolean } = {}): Promise<CharacterDetail | null> => {
    const wantDetail = opts.detail !== false;
    const engine = await ensureContentReady();
    if (loadedId === id) {
      return wantDetail ? withPortrait(await invoke(engine, "getCharacter", id), portraitBase64) : null;
    }
    if (characterLoadPromise) {
      await characterLoadPromise;
      if (loadedId === id) {
        return wantDetail ? withPortrait(await invoke(engine, "getCharacter", id), portraitBase64) : null;
      }
    }

    const operation = (async () => {
      const record = await store.getCharacter(id);
      if (!record?.xml) throw new Error(`Character '${id}' was not found on this device.`);
      updateCharacter({ id, active: true, percentage: null, message: "Loading character…", error: null });
      try {
        await invoke(engine, "createCharacter", id);
        await importEngineDocument(engine, id, record.xml);
        undoStacks.delete(id);
        // A dirty character stays dirty under a fresh generation, so a write
        // already under way cannot report the replaced copy as saved.
        if (dirtyGeneration.has(id)) dirtyGeneration.set(id, ++mutationSequence);
        loadedId = id;
        portraitBase64 = record.summary?.portraitBase64 ?? portraitFromXml(record.xml);
        const detail = withPortrait(await invoke(engine, "getCharacter", id), portraitBase64);
        updateCharacter({ active: false, percentage: 100, message: "Character ready", error: null });
        return detail;
      } catch (error) {
        loadedId = null;
        portraitBase64 = null;
        updateCharacter({ active: false, percentage: null, message: "Character could not be loaded", error: error instanceof Error ? error.message : String(error) });
        throw error;
      }
    })();
    characterLoadPromise = operation;
    try {
      return await operation;
    } finally {
      if (characterLoadPromise === operation) characterLoadPromise = null;
    }
  };

  // A mutation resolves to the refreshed character detail when the engine
  // returns one, else to the method's own result (a progression, the attacks).
  // The undo snapshot is the held engine document. When none is held, an
  // export is awaited before the mutation is posted, never sent alongside it:
  // the worker runs a queued write ahead of queued reads, so a busy worker
  // would export the edited document instead. The snapshot is checked again
  // just before the post, in case another edit was posted while it was
  // exported. A change outside the edit history (`undoable: false`, the
  // character's portrait) takes no snapshot.
  const mutateDetail = async <M extends EngineMethodName>(
    id: string,
    method: M,
    args: MethodArgs<M>,
    { undoable = true }: { undoable?: boolean } = {},
  ): Promise<MethodResult<M> | CharacterDetail> => {
    const engine = await ensureBooted();
    await ensureLoaded(id, { detail: false });
    let before = undoable ? engineDocument(id) : null;
    for (let attempt = 0; undoable && before === null && attempt < 3; attempt += 1) {
      try {
        await exportEngineDocument(engine, id);
      } catch {
        break;
      }
      before = engineDocument(id);
    }
    const result = await invoke(engine, method, ...args);
    loadedId = id;
    if (before !== null) pushUndo(id, before);
    await recordEdit(engine, id);
    return isCharacterDetail(result) ? withPortrait(result, portraitBase64) : result;
  };

  // The character's portrait as it stands: the transport's for the loaded
  // character, else the one in the engine's document or the stored copy.
  const currentPortrait = async (id: string): Promise<string | null> => {
    if (loadedId === id) return portraitBase64;
    const xml = engineDocument(id) ?? (await store.getCharacter(id))?.xml;
    return typeof xml === "string" ? summaryFromXml(id, xml).portraitBase64 : null;
  };

  // Durability-critical mutations (delevels, attack edits, companion renames)
  // finish their IndexedDB write before resolving so the change cannot remain
  // only in worker memory when the flow immediately navigates or exports.
  // Manual save covers these too: the user asked for nothing to be written
  // until they save, and the flows that navigate or export read the engine.
  const mutateDetailAndPersist = async <M extends EngineMethodName>(
    id: string,
    method: M,
    args: MethodArgs<M>,
    options: { undoable?: boolean } = {},
  ): Promise<MethodResult<M> | CharacterDetail> => {
    const result = await mutateDetail(id, method, args, options);
    if (autosaveEnabled) await saveCharacter(id);
    return result;
  };

  const loadContentRecords = async (): Promise<ContentFileRecord[]> => {
    const records = await store.listContent();
    return records.map((record: AnyRecord) => ({
      path: String(record.path),
      base64: String(record.base64),
      ...(typeof record.sourceId === "string" ? { sourceId: record.sourceId } : {}),
      ...(typeof record.relativePath === "string" ? { relativePath: record.relativePath } : {}),
    }));
  };

  const engineContentFiles = (records: ContentFileRecord[]) =>
    records.map(({ path, base64 }) => ({ path, base64 }));

  /**
   * Pre-import duplicate guard: the same filenames, folder paths, and exact file
   * contents are already tracked under a different source id. Returns null when
   * the import is new, and also when the source list or a content hash is
   * unavailable — a duplicate check that cannot run must never block an import.
   */
  const findDuplicateImport = async (
    records: ContentFileRecord[],
    sourceId: string,
    priorRecords: ContentFileRecord[],
  ): Promise<DuplicateImport | null> => {
    if (typeof store.listContentSources !== "function") return null;
    try {
      const sources = await store.listContentSources();
      if (!Array.isArray(sources) || !sources.length) return null;
      const description = await findMatchingContentSources(sources, priorRecords, records, {
        excludeSourceId: sourceId,
      });
      return description.matches.length ? description : null;
    } catch {
      return null;
    }
  };

  const removeLiveUploadedFiles = async (engine: EngineClient, paths: Iterable<string>): Promise<WireObject | null> => {
    const uniquePaths = [...new Set(paths)].filter(Boolean).sort();
    if (!uniquePaths.length) return null;
    const result = await invoke(engine, "removeUploaded", { paths: uniquePaths });
    for (const path of uniquePaths) liveUploadedFiles.delete(path);
    return result;
  };

  const ingestLiveUploadedFiles = async (
    engine: EngineClient,
    files: Array<{ path: string; base64: string }>,
  ): Promise<WireObject | null> => {
    if (!files.length) return null;
    const result = await invoke(engine, "ingestUploaded", { files });
    for (const file of files) liveUploadedFiles.set(file.path, file.base64);
    return result;
  };

  const reconcileLiveUploadedFiles = async (
    engine: EngineClient,
    desiredRecords: ContentFileRecord[],
    knownStalePaths: Iterable<string> = [],
  ): Promise<WireObject | null> => {
    const desired = new Map(engineContentFiles(desiredRecords).map((file) => [file.path, file.base64]));
    const changedPaths = new Set(
      [...desired]
        .filter(([path, base64]) => liveUploadedFiles.get(path) !== base64)
        .map(([path]) => path),
    );
    const pathsToRemove = new Set(knownStalePaths);
    for (const path of liveUploadedFiles.keys()) {
      if (!desired.has(path)) pathsToRemove.add(path);
    }
    for (const path of changedPaths) {
      if (liveUploadedFiles.has(path)) pathsToRemove.add(path);
    }
    for (const path of pathsToRemove) {
      if (desired.has(path)) changedPaths.add(path);
    }

    let result = await removeLiveUploadedFiles(engine, pathsToRemove);
    const ingested = await ingestLiveUploadedFiles(
      engine,
      [...changedPaths].map((path) => ({ path, base64: desired.get(path)! })),
    );
    if (ingested) result = ingested;
    liveUploadedFiles = desired;
    return result;
  };

  const restoreLiveUploadedFiles = async (
    engine: EngineClient,
    priorRecords: ContentFileRecord[],
    stagedPaths: Iterable<string> = [],
  ): Promise<void> => {
    await removeLiveUploadedFiles(engine, new Set([...liveUploadedFiles.keys(), ...stagedPaths]));
    liveUploadedFiles = new Map();
    await ingestLiveUploadedFiles(engine, engineContentFiles(priorRecords));
  };

  const mergeContentRecords = (
    priorRecords: ContentFileRecord[],
    nextRecords: ContentFileRecord[],
  ): ContentFileRecord[] => {
    const merged = new Map(priorRecords.map((record) => [record.path, record]));
    for (const record of nextRecords) merged.set(record.path, record);
    return [...merged.values()];
  };

  const installContent = async (
    engine: EngineClient,
    files: ContentFileRecord[],
    contentUrl?: string,
    knownStalePaths: Iterable<string> = [],
  ): Promise<WireObject> => {
    const bundledUrl = contentUrl ?? contentManifestUrl();
    let result: WireObject = {};
    try {
      // One authoritative pass: bundled content and stored uploads become the
      // installed set in a single engine rebuild, replacing whatever was
      // installed (including a snapshot-booted library).
      result = await invoke(engine, "boot", {
        source: "bundled",
        contentUrl: bundledUrl,
        files: engineContentFiles(files),
      });
      liveUploadedFiles = new Map(files.map((file) => [file.path, file.base64]));
      if (!stagingPackage) scheduleSnapshotRebuild(engine);
      return result;
    } catch (error) {
      if (!isUnavailable(error)) throw error;
    }
    const reconciled = await reconcileLiveUploadedFiles(engine, files, knownStalePaths);
    if (reconciled) result = reconciled;
    return result;
  };

  const rebuildContentFromStore = async (
    engine: EngineClient,
    contentUrl?: string,
    knownStalePaths: Iterable<string> = [],
  ) => installContent(engine, await loadContentRecords(), contentUrl, knownStalePaths);

  const contentStatus = async () => {
    const result = await invoke(await ensureContentReady(), "contentStatus");
    // The status contract is an open object; its type counts are a count per element type.
    const typeCounts = (result.typeCounts ?? result.elementTypes ?? {}) as Record<string, number>;
    return { ...result, elementTypes: typeCounts, typeCounts };
  };

  const rebuildContent = async (knownStalePaths: string[] = []): Promise<WireObject> => {
    updateContent({ active: true, phase: "waiting", error: null, message: "Reloading content…" });
    try {
      const result = await rebuildContentFromStore(await ensureContentReady(), undefined, knownStalePaths);
      updateContent({ active: false, phase: "ready", percentage: 100, message: "Content library ready", error: null });
      return result;
    } catch (error) {
      updateContent({ active: false, phase: "error", error: error instanceof Error ? error.message : String(error), message: "Content reload failed" });
      throw error;
    }
  };

  const elementCountOf = (rebuilt: WireObject) => rebuilt.elementCountAfterReload ?? rebuilt.elementCount ?? 0;

  const reloadContent = async (knownStalePaths: string[] = []) => ({
    status: "succeeded",
    elementCountAfterReload: elementCountOf(await rebuildContent(knownStalePaths)),
  });

  const prepareUpload = async (inputs: unknown[], sourceId = createContentSourceId()) => {
    const files = await contentUploadRecords(inputs);
    if (!files.length) throw new Error("No content files were selected.");
    const records = files.map((file) => ({ ...file, path: contentStoragePath(sourceId, file.relativePath), sourceId }));
    const source = {
      id: sourceId,
      kind: "files",
      label: records.length === 1 ? records[0]!.relativePath : `${records.length} files`,
      location: null,
      importedAt: Date.now(),
      fileCount: records.length,
    };
    return { records, source };
  };

  const preparePackage = async (pkg: NonNullable<ReturnType<typeof parseCharacterPackage>>) => {
    const { prepareBundledPacks } = await import("./packBundle.js");
    const { records, revision } = await store.listContentWithRevision();
    const { drafts, files, loose } = await prepareBundledPacks(store, pkg);
    let source = null;
    if (loose.length) {
      const incoming = await prepareUpload(loose);
      if (!await findDuplicateImport(incoming.records, incoming.source.id, records)) {
        source = incoming.source;
        files.push(...incoming.records);
      }
    }
    return { records, revision, files, source, drafts };
  };
  type PackageChanges = Awaited<ReturnType<typeof preparePackage>>;

  const uploadContent = async (inputs: unknown[], category?: string | null, uploadOptions: { sourceId?: string; allowDuplicate?: boolean } = {}) => {
    const { records, source } = await prepareUpload(inputs, uploadOptions.sourceId);
    const sourceId = source.id;
    updateContent({ active: true, phase: "waiting", error: null, message: "Updating content…" });
    try {
      const engine = await ensureContentReady();
      const priorRecords = await loadContentRecords();
      const method = category === "homebrew" ? "patchHomebrew" : "ingestUploaded";
      const replacesTrackedSource = category !== "homebrew" && typeof store.replaceContentSource === "function";
      // Homebrew collections are re-saved constantly and are expected to
      // replace themselves, so only tracked imports are duplicate-checked.
      if (replacesTrackedSource && !uploadOptions.allowDuplicate) {
        const duplicate = await findDuplicateImport(records, sourceId, priorRecords);
        if (duplicate) return { status: "duplicate", duplicate };
      }
      const desiredRecords = replacesTrackedSource
        ? [...priorRecords.filter((record) => record.sourceId !== sourceId), ...records]
        : mergeContentRecords(priorRecords, records);
      let previousRecords: unknown = [];
      try {
        try {
          if (method === "patchHomebrew") {
            for (const file of records) {
              await invoke(engine, "patchHomebrew", { path: file.path, base64: file.base64 });
              liveUploadedFiles.set(file.path, file.base64);
            }
          } else {
            await reconcileLiveUploadedFiles(engine, desiredRecords);
          }
        } catch (error) {
          if (!needsFullContentRebuild(error)) throw error;
        }
        if (!replacesTrackedSource) {
          await store.putContentBatch(records);
        } else {
          previousRecords = await store.replaceContentSource(source, records);
        }
      } catch (error) {
        await restoreLiveUploadedFiles(engine, priorRecords, records.map((record) => record.path)).catch(() => undefined);
        throw error;
      }
      const result = await rebuildContentFromStore(engine, undefined, contentRecordPaths(previousRecords));
      updateContent({ active: false, phase: "ready", percentage: 100, message: "Content library ready", error: null });
      return {
        status: "succeeded",
        files: records.map((record) => uploadFileResult(record)),
        elementCountAfterReload: elementCountOf(result),
        diagnostics: findingsAbout(records, result),
      };
    } catch (error) {
      updateContent({ active: false, phase: "error", error: error instanceof Error ? error.message : String(error), message: "Content update failed" });
      throw error;
    } finally {
      if (contentState.active) updateContent({ active: false, phase: "ready", percentage: 100, message: "Content library ready" });
    }
  };

  const contentApi = {
    onLoadProgress(callback: (state: ProgressState) => void) {
      contentSubscribers.add(callback);
      callback(contentState);
      return () => { contentSubscribers.delete(callback); };
    },
    getLoadState: () => contentState,
    status: contentStatus,
    types: async () => Object.keys((await contentStatus()).elementTypes),
    sources: async () => invoke(await ensureContentReady(), "contentSources"),
    equipmentCategories: async (characterId?: string) =>
      characterId === undefined
        ? invoke(await ensureContentReady(), "equipmentCategories")
        : invoke(await ensureContentReady(), "equipmentCategories", characterId),
    // An aborted call rejects with an AbortError, before it starts or as soon
    // as the signal fires, and never resolves with the late answer.
    elements: async (params: ContentElementsParams = {}, options: AbortOptions = {}) => {
      const { signal } = options;
      if (signal?.aborted) throw abortError();
      // Every field the engine reads is written out here: one the contract
      // declares and this request leaves out is a type error.
      const request = definedFields<ContentElementsQueryDto>({
        type: params.type ?? null,
        source: params.source ?? null,
        search: params.search ?? null,
        skip: Number(params.skip ?? 0),
        take: Number(params.take ?? 100),
        equipSetter: params.equipSetter ?? null,
        itemCategory: params.itemCategory ?? null,
        ruleset: params.ruleset ?? null,
        // The contract's character id and sort are strings or absent, never null.
        characterId: typeof params.characterId === "string" ? params.characterId : undefined,
        equipmentOnly: Boolean(params.equipmentOnly),
        sort: params.sort === "name" || params.sort === "source" ? params.sort : undefined,
        // The aliases stay off the wire: the request sends the canonical fields above.
        sourceId: undefined,
        offset: undefined,
        limit: undefined,
        ...equipmentShoppingFilters(params),
      });
      const engine = await unlessAborted(signal, ensureContentReady());
      return unlessAborted(signal, invoke(engine, "contentElements", request));
    },
    element: async (id: string) => invoke(await ensureContentReady(), "contentElement", id),
    // A loaded element as `<element>` XML, to start a house rule or a reflavour from.
    elementSource: async (id: string) => invoke(await ensureContentReady(), "getElementSource", id),
    // A pack's compiled file checked against the loaded library without loading it.
    checkPack: async (request: PackCheckRequest) =>
      invoke(await ensureContentReady(), "checkPackContent", request),
    // The picks changing a pack element's choices would clear, from the element's two draft versions.
    packChoiceImpact: async (before: CustomPackDraft | null, after: CustomPackDraft) =>
      invoke(await ensureContentReady(), "getPackChoiceImpact", { before, after }),
    clearCache: () => undefined,
    importStatus: async () => ({ status: "succeeded" }),
    reload: reloadContent,
    upload: uploadContent,
    remove: async (paths: string[] | string) => {
      const list = Array.isArray(paths) ? paths : [paths];
      const removed = await store.deleteContentBatch(list);
      const stalePaths = contentRecordPaths(removed);
      const reloaded = await reloadContent(stalePaths.length ? stalePaths : list);
      return { status: "succeeded", removed: removed ?? list, elementCountAfterReload: reloaded.elementCountAfterReload, diagnostics: [] };
    },
    /**
     * Folds the stored copies of one homebrew collection into the single file at its stable path.
     * Earlier versions saved each collection under a new random source id every time, so a
     * collection could hold several stored copies; those are found by the collection's Source
     * element id, the newest is kept (moved to the stable path unless the stable file exists) and
     * the rest are removed. Content that does not declare the marker is never touched.
     */
    consolidateHomebrew: async (request: AnyRecord) => {
      const sourceId = String(request.sourceId ?? "");
      const relativePath = String(request.relativePath ?? "");
      const marker = String(request.marker ?? "");
      if (sourceId === "" || relativePath === "") throw new Error("consolidateHomebrew needs a source id and a file name.");
      const keepPath = contentStoragePath(sourceId, relativePath);
      const stored = ((await store.listContent()) as AnyRecord[]).filter((record) => {
        if (String(record.path) === keepPath) return true;
        if (marker === "") return false;
        try {
          return base64ToUtf8(String(record.base64)).includes(`id="${marker}"`);
        } catch {
          return false;
        }
      });
      const stable = stored.find((record) => String(record.path) === keepPath);
      const strays = stored.filter((record) => String(record.path) !== keepPath);
      if (strays.length === 0) return { status: "succeeded", removed: 0 };
      const newest = [...strays].sort((a, b) => Number(b.uploadedAt ?? 0) - Number(a.uploadedAt ?? 0))[0]!;
      if (stable === undefined) {
        await store.putContentBatch([{ path: keepPath, base64: String(newest.base64), sourceId, relativePath }]);
      }
      const removed = await store.deleteContentBatch(strays.map((record) => String(record.path)));
      const reloaded = await reloadContent(contentRecordPaths(removed));
      return { status: "succeeded", removed: strays.length, elementCountAfterReload: reloaded.elementCountAfterReload };
    },
    listSources: () => store.listContentSources(),
    replaceSource: async (inputs: unknown[], source: AnyRecord, replaceOptions: AnyRecord = {}) => {
      const sourceId = String(source?.id ?? createContentSourceId());
      const uploads = await contentUploadRecords(inputs);
      if (!uploads.length) throw new Error("No content files were selected.");
      const files = uploads.map((upload) => ({
        path: contentStoragePath(sourceId, upload.relativePath),
        relativePath: upload.relativePath,
        base64: upload.base64,
        sourceId,
      }));
      const descriptor = { ...source, id: sourceId, fileCount: files.length };
      const engine = await ensureContentReady();
      const priorRecords = await loadContentRecords();
      // A byte-identical refresh skips the engine rebuild entirely: only the
      // source descriptor's bookkeeping (importedAt, fileCount) is updated.
      const previousOwn = priorRecords.filter((record) => record.sourceId === sourceId);
      if (previousOwn.length) {
        try {
          const [before, after] = await Promise.all([
            fingerprintContentSource(previousOwn, sourceId),
            fingerprintContentSource(files, sourceId),
          ]);
          if (before !== null && before === after) {
            await store.replaceContentSource(descriptor, files);
            const status = await invoke(engine, "contentStatus").catch((): WireObject => ({}));
            return {
              status: "unchanged",
              source: descriptor,
              files: files.map((record) => uploadFileResult(record)),
              elementCountAfterReload: status.elementCount ?? 0,
              diagnostics: [],
            };
          }
        } catch {
          // An unavailable fingerprint must never block a refresh.
        }
      }
      // Refreshing a tracked source replaces its own files, so its previous copy
      // is excluded from the comparison rather than reported against itself.
      if (!replaceOptions.allowDuplicate) {
        const duplicate = await findDuplicateImport(files, sourceId, priorRecords);
        if (duplicate) return { status: "duplicate", duplicate };
      }
      const desiredRecords = [
        ...priorRecords.filter((record) => record.sourceId !== sourceId),
        ...files,
      ];
      let previousRecords: unknown;
      try {
        try {
          await reconcileLiveUploadedFiles(engine, desiredRecords);
        } catch (error) {
          if (!needsFullContentRebuild(error)) throw error;
        }
        previousRecords = await store.replaceContentSource(descriptor, files);
      } catch (error) {
        await restoreLiveUploadedFiles(engine, priorRecords, files.map((file) => file.path)).catch(() => undefined);
        throw error;
      }
      const rebuilt = await rebuildContent(contentRecordPaths(previousRecords));
      return { status: "succeeded", source: descriptor, files: files.map((record) => uploadFileResult(record)), elementCountAfterReload: elementCountOf(rebuilt), diagnostics: findingsAbout(files, rebuilt) };
    },
    removeSource: async (sourceId: string) => {
      const removed = await store.removeContentSource(sourceId);
      const reloaded = await reloadContent(contentRecordPaths(removed));
      return { status: "succeeded", removed, elementCountAfterReload: reloaded.elementCountAfterReload, diagnostics: [] };
    },
    acknowledgeDuplicates: (request: AnyRecord) => store.acknowledgeContentDuplicates(request.sourceIds, request.fingerprint),
    /**
     * Keeps one of a group of duplicate sources and removes the others. The
     * result names the sources that were stored and are now removed (one
     * without files still counts); nothing is removed when the source to keep
     * is not in the group or is not stored, since no copy would then remain.
     */
    resolveDuplicates: async (request: { keepSourceId: string; sourceIds: string[] }) => {
      const sourceIds = Array.isArray(request.sourceIds) ? request.sourceIds.map(String) : [];
      const keepSourceId = String(request.keepSourceId ?? "");
      if (keepSourceId === "" || !sourceIds.includes(keepSourceId)) {
        throw new Error("resolveDuplicates needs the source to keep to be one of the duplicate sources.");
      }
      const stored = new Set(((await store.listContentSources()) as AnyRecord[]).map((source) => String(source.id)));
      if (!stored.has(keepSourceId)) {
        throw new Error("resolveDuplicates cannot keep a source that is not stored: no copy would remain.");
      }
      const removedSourceIds = [...new Set(sourceIds)].filter((sourceId) => sourceId !== keepSourceId && stored.has(sourceId));
      const removed = removedSourceIds.length ? await store.removeContentSources(removedSourceIds) : [];
      const stalePaths = contentRecordPaths(removed);
      const reloaded = stalePaths.length ? await reloadContent(stalePaths) : null;
      return { status: "succeeded", removedSourceIds, elementCountAfterReload: reloaded?.elementCountAfterReload, diagnostics: [] };
    },
  };

  const sheetBytes = async (id: string, opts: SheetBytesOptions = {}) => {
    await ensureLoaded(id);
    // Page choices ride with the model build: a page left out is never laid
    // out, so the saving is the engine's, not just the renderer's.
    const include = typeof opts.include === "object" && opts.include !== null ? opts.include : null;
    // Attack-note overflow is generated by the PDF writer, not the model.
    const modelInclude: SheetPageInclusionsDto | null = include ? Object.fromEntries(Object.entries(include).filter(([key]) => key !== "attackNotes")) : null;
    const model = await invoke(getClient(), "generateSheet", id, {
      lite: Boolean(opts.lite),
      ...(modelInclude ? { include: modelInclude } : {}),
      // Item notes widen the inventory notes column; off sends the old request.
      ...(opts.inventoryNotes === true ? { inventoryNotes: true } : {}),
      // Trackers print by default; only an explicit off sends the new field.
      ...(opts.resourceTrackers === false ? { resourceTrackers: false } : {}),
      // `resourceTrackersEmpty` is deprecated and never sent: printed sheets always start fresh.
      // The Resources list is off unless asked for; only an explicit on sends the new field.
      ...(opts.resourceTrackersList === true ? { resourceTrackersList: true } : {}),
      // Deprecated; a caller that still sends an explicit off gets the older listed layout.
      ...(opts.resourceTrackersInline === false ? { resourceTrackersInline: false } : {}),
      // Card prose is laid out in the body face it will be drawn in.
      ...(typeof opts.fonts?.body === "string" ? { bodyFace: opts.fonts.body } : {}),
    });
    return renderSheetBytes(model, {
      templateSet: typeof opts.templateSet === "string" ? opts.templateSet : undefined,
      // The layout picks the character page template; the model is the same.
      layout: typeof opts.layout === "object" && opts.layout !== null ? opts.layout : undefined,
      emphasizeAbilityModifiers: opts.emphasizeAbilityModifiers === true,
      includeAttackNotes: include?.attackNotes !== false,
      colours: typeof opts.colours === "object" && opts.colours !== null ? opts.colours : undefined,
      fonts: typeof opts.fonts === "object" && opts.fonts !== null ? opts.fonts : undefined,
      brandImage: typeof opts.brandImage === "string" ? opts.brandImage : undefined,
      footerText: typeof opts.footerText === "string" ? opts.footerText : undefined,
    });
  };

  const characterApi = {
    flushPendingSaves,
    flushOnPageHide,
    saveCharacter,
    getAutosaveEnabled: () => autosaveEnabled,
    setAutosaveEnabled: async (enabled: boolean) => {
      autosaveEnabled = enabled;
      if (enabled) await flushPendingSaves();
    },
    hasUnsavedChanges: (id?: string) => (id === undefined ? dirtyIds.size > 0 : dirtyIds.has(id)),
    canUndo: (id: string) => undoStacks.depth(id) > 0,
    // How many changes Undo can step back through, and a notice each time it does.
    undoDepth: (id: string) => undoStacks.depth(id),
    onUndo(callback: (id: string, depth: number) => void) {
      undoSubscribers.add(callback);
      return () => { undoSubscribers.delete(callback); };
    },
    // Restores the character as it stood before its latest edit, keeping its
    // current portrait; null when there is nothing to undo. The result is the
    // refreshed detail, and under autosave the restored state is written like
    // any other change.
    undoLastChange: async (id: string) => {
      const xml = undoStacks.pop(id);
      if (xml === undefined) return null;
      const engine = await ensureBooted();
      // The portrait is not part of the edit history, so the character keeps
      // the one it has now, whatever the restored document holds.
      const portrait = await currentPortrait(id);
      // The restored document is the engine's copy, so it is held without an export.
      await importEngineDocument(engine, id, xml);
      if (summaryFromXml(id, xml).portraitBase64 !== portrait) {
        // The portrait write leaves the restored document no longer held, so
        // the document with the portrait put back is exported and held instead.
        if (portrait === null) await invoke(engine, "removePortrait", id);
        else await invoke(engine, "setPortrait", id, portrait);
        await exportEngineDocument(engine, id).catch(() => undefined);
      }
      loadedId = id;
      portraitBase64 = portrait;
      const detail = withPortrait(await invoke(engine, "getCharacter", id), portraitBase64);
      schedulePersist(id);
      publishUnsaved();
      for (const subscriber of undoSubscribers) subscriber(id, undoStacks.depth(id));
      return detail;
    },
    // Fires with the unsaved ids whenever the unsaved set or an undo history
    // changes; subscribers read canUndo/hasUnsavedChanges for the detail.
    onUnsavedChange(callback: (ids: string[]) => void) {
      unsavedSubscribers.add(callback);
      callback([...dirtyIds]);
      return () => { unsavedSubscribers.delete(callback); };
    },
    // Drops the in-memory edits: the next open re-imports the stored copy.
    discardUnsavedChanges: (id: string) => {
      undoStacks.delete(id);
      forgetDirty(id);
      publishUnsaved();
      if (loadedId === id) { loadedId = null; portraitBase64 = null; }
    },
    // The engine copy is about to be replaced from storage, so nothing unsaved
    // remains recoverable; callers flush first.
    invalidateLoadedCharacter: () => {
      loadedId = null;
      portraitBase64 = null;
      dirtyIds.clear();
      dirtyGeneration.clear();
      engineDocuments.clear();
      undoStacks.clear();
      publishUnsaved();
    },
    onLoadProgress(callback: (state: ProgressState) => void) { characterSubscribers.add(callback); callback(characterState); return () => { characterSubscribers.delete(callback); }; },
    getLoadState: () => characterState,
    list: async ({ includeRules = false } = {}) => (await store.listCharacters()).map((record: AnyRecord) => {
      if (!includeRules) return record.summary ?? summaryFromXml(String(record.id), String(record.xml ?? ""));
      // Read the edition from the existing document, including older saves
      // and imports. The persisted card summary and file format stay intact.
      const xml = typeof record.xml === "string" ? record.xml : "";
      const mode = xml.match(/<ruleset\b[^>]*?\bmode=["']([^"']+)["']/i)?.[1];
      return {
        ...((record.summary as CharacterSummary | undefined) ?? summaryFromXml(String(record.id), xml)),
        rulesetMode: normalizeRulesetMode(mode) ?? "all",
      };
    }),
    create: async (name: string, selectedMode?: string) => {
      const characterId = name.trim();
      if (!characterId) throw new Error("Enter a character name.");
      if (await store.getCharacter(characterId)) throw nameConflict(characterId);
      const engine = await ensureContentReady();
      const restrictedSourceIds = await readDefaultRestrictedSourceIds(store);
      const rulesetMode = normalizeRulesetMode(selectedMode) ?? await readDefaultRulesetMode(store);
      await invoke(engine, "createCharacter", characterId);
      try {
        if (restrictedSourceIds.length || typeof engine.setCharacterSources === "function") {
          await invoke(engine, "setCharacterSources", characterId, { restrictedSourceIds });
        }
        if (rulesetMode === "2014" || rulesetMode === "2024") {
          await invoke(engine, "setRulesetMode", characterId, { mode: rulesetMode });
        }
        const created = withPortrait(await invoke(engine, "getCharacter", characterId), null);
        await saveNewCharacter(engine, characterId);
        loadedId = characterId;
        portraitBase64 = null;
        return created;
      } catch (error) {
        await invoke(engine, "deleteCharacter", characterId).catch(() => undefined);
        throw error;
      }
    },
    get: async (id: string) => ensureLoaded(id),
    sources: (id: string) => invoke(getClient(), "getCharacterSources", id),
    setSources: (id: string, sourceIds: string[]) => mutateDetail(id, "setCharacterSources", [id, { restrictedSourceIds: normalizeRestrictedSourceIds(sourceIds) }]),
    optionalRules: (id: string) => invoke(getClient(), "getOptionalRules", id),
    ruleset: (id: string) => invoke(getClient(), "getRulesetMode", id),
    setRuleset: (id: string, mode: string) => mutateDetail(id, "setRulesetMode", [id, { mode }]),
    adjustments: (id: string) => invoke(getClient(), "getCharacterAdjustments", id),
    setCharacterControl: (id: string, key: string, enabled: boolean) => mutateDetail(id, "setCharacterControl", [id, { key, enabled }]),
    remove: async (id: string) => {
      const engine = await ensureBooted();
      clearTimeout(debounceTimers.get(id));
      debounceTimers.delete(id);
      await persistInFlight.get(id);
      await store.deleteCharacter(id);
      latestWrite.set(id, ++writeSequence);
      if (loadedId === id) {
        await invoke(engine, "deleteCharacter", id).catch(() => undefined);
        loadedId = null;
        portraitBase64 = null;
      }
      await forgetPlayData(id, { delete: async (key) => store.deleteMeta?.(key) });
      undoStacks.delete(id);
      forgetDirty(id);
      return null;
    },
    // Portrait changes persist immediately: the character grid re-reads the
    // stored summary on the upload's completion callback, so a debounced
    // write would make a successful upload look like a silent no-op. They are
    // made from the Characters list, not the workspace, so they are not part
    // of the edit history: Undo neither steps back through them nor changes
    // the portrait.
    setPortrait: async (id: string, value: string) => { portraitBase64 = value; return mutateDetailAndPersist(id, "setPortrait", [id, value], { undoable: false }); },
    removePortrait: async (id: string) => { portraitBase64 = null; return mutateDetailAndPersist(id, "removePortrait", [id], { undoable: false }); },
    updateDetails: (id: string, details: WireObject) => mutateDetail(id, "updateDetails", [id, details]),
    setAbilities: (id: string, values: AbilityScoresDto) => mutateDetail(id, "setAbilities", [id, values]),
    selectionOptions: async (id: string, ruleId: string, number?: number) => {
      const engine = await ensureContentReady();
      await ensureLoaded(id);
      return number === undefined
        ? invoke(engine, "getSelectionOptions", id, ruleId)
        : invoke(engine, "getSelectionOptions", id, ruleId, { number });
    },
    setSelection: (id: string, ruleId: string, selectionId: string, number = 1) => mutateDetail(id, "setSelection", [id, ruleId, { selectionId, number }]),
    clearSelection: (id: string, ruleId: string, number = 1) => mutateDetail(id, "clearSelection", [id, ruleId, { number }]),
    levelUp: (id: string) => mutateDetail(id, "levelUp", [id, { mode: "main" }]),
    levelUpMode: (id: string, mode: LevelUpMode, classId?: string) => mutateDetail(id, "levelUp", [id, { mode, ...(classId ? { classId } : {}) }]),
    levelUpTo: (id: string, level: number) => mutateDetail(id, "levelUpTo", [id, { level }]),
    levelDown: (id: string) => mutateDetail(id, "levelDown", [id]),
    delevel: (id: string, mode: DelevelMode, classId?: string) => mutateDetailAndPersist(id, "delevel", [id, { mode, ...(classId ? { classId } : {}) }]),
    undoDelevel: (id: string) => mutateDetailAndPersist(id, "undoDelevel", [id]),
    setHitPointRoll: (id: string, classId: string, classLevel: number, value: number) => mutateDetail(id, "setHitPointRoll", [id, { classId, classLevel, value }]),
    progression: (id: string) => invoke(getClient(), "getProgression", id),
    statistics: async (id: string) => invoke(getClient(), "getStatistics", id),
    spellcasting: (id: string) => invoke(getClient(), "getSpellcasting", id),
    setPrepared: async (id: string, casterId: string, spellId: string, prepared: boolean) => { await ensureLoaded(id); const result = await invoke(getClient(), "setPrepared", id, casterId, { spellId, prepared }); await recordEdit(getClient(), id); return result; },
    spellBrowse: (id: string, ruleId: string) => invoke(getClient(), "getSpellBrowse", id, ruleId),
    // The caster that casts the spell travels with it; without one the request is the plain grant.
    addSpell: (id: string, spellId: string, caster?: string | null) =>
      mutateDetail(id, "addGrantedSpell", [id, { spellId, ...(caster ? { caster } : {}) }]),
    // A spell's own name and note on this character; an ordinary undoable edit that reaches storage.
    setSpellAlias: (id: string, spellId: string, alias: { name?: string; note?: string }) =>
      mutateDetail(id, "setSpellAlias", [id, spellId, alias]),
    missingGrants: (id: string) => invoke(getClient(), "getMissingGrants", id),
    // The Play tab: everything the character can roll and use, and the one
    // write that pays an action's document-held costs (an undoable edit).
    playSheet: (id: string) => invoke(getClient(), "getPlaySheet", id),
    applyPlayCosts: (id: string, request: ApplyPlayCostsRequest) =>
      mutateDetail(id, "applyPlayCosts", [id, request]),
    // Trackers and switches. A spend or a rest is an ordinary undoable edit that reaches storage.
    resources: (id: string) => invoke(getClient(), "getResources", id),
    setTrackerUsed: (id: string, trackerId: string, used: number) =>
      mutateDetail(id, "setTrackerUsed", [id, { trackerId, used }]),
    // Tracking a tracker or not is stored with the character, so it is an undoable edit too.
    setTrackerTracked: (id: string, trackerId: string, tracked: boolean) =>
      mutateDetail(id, "setTrackerTracked", [id, { trackerId, tracked }]),
    setResourceSwitch: (id: string, name: string, on: boolean) =>
      mutateDetail(id, "setResourceSwitch", [id, { name, on }]),
    rest: (id: string, kind: "short" | "long") => mutateDetail(id, "restCharacter", [id, { kind }]),
    saveManualTracker: (id: string, tracker: TrackerDef) => mutateDetail(id, "saveManualTracker", [id, { tracker }]),
    deleteManualTracker: (id: string, trackerId: string) => mutateDetail(id, "deleteManualTracker", [id, { trackerId }]),
    removeSpell: (id: string, spellId: string) => mutateDetail(id, "removeGrantedSpell", [id, { spellId }]),
    addFeat: (id: string, featId: string) => mutateDetail(id, "addGrantedFeat", [id, { featId }]),
    removeFeat: (id: string, featId: string) => mutateDetail(id, "removeGrantedFeat", [id, { featId }]),
    addAbilityScore: (id: string, ids: string[]) => mutateDetail(id, "addGrantedAbilityScore", [id, { abilityElementIds: ids }]),
    removeAbilityScore: (id: string, idToRemove: string) => mutateDetail(id, "removeGrantedAbilityScore", [id, { abilityElementId: idToRemove }]),
    dmGrants: (id: string) => invoke(getClient(), "getDmGrants", id),
    // The character's own pack. A save stores the draft in the character file,
    // so it goes through the same dirty-mark and persist path as any edit.
    customContent: (id: string) => invoke(getClient(), "getCustomContent", id),
    saveCustomDraft: (id: string, draft: CustomEntryDraft, options: { grant?: boolean; amount?: number; notes?: string; caster?: string } = {}) =>
      mutateDetail(id, "saveCustomDraft", [
        id,
        {
          draft,
          ...(options.grant === false ? { grant: false } : {}),
          ...(typeof options.amount === "number" ? { amount: options.amount } : {}),
          ...(typeof options.notes === "string" && options.notes !== "" ? { notes: options.notes } : {}),
          ...(typeof options.caster === "string" && options.caster !== "" ? { caster: options.caster } : {}),
        },
      ]),
    deleteCustomDraft: (id: string, draftId: string) => mutateDetail(id, "deleteCustomDraft", [id, { draftId }]),
    promoteCustomDraft: (id: string, draftId: string, source: string) =>
      invoke(getClient(), "promoteCustomDraft", id, { draftId, source }),
    choiceIdentityImpact: (id: string, draft: CustomEntryDraft) => invoke(getClient(), "getChoiceIdentityImpact", id, { draft }),
    previewCustomItem: (id: string, draft: CustomEntryDraft) => invoke(getClient(), "previewCustomItem", id, { draft }),
    previewCustomSpell: (id: string, draft: CustomEntryDraft, caster?: string) =>
      invoke(getClient(), "previewCustomSpell", id, { draft, ...(caster ? { caster } : {}) }),
    companion: (id: string) => invoke(getClient(), "getCompanion", id),
    setCompanionName: (id: string, name: string) => mutateDetailAndPersist(id, "setCompanionName", [id, { name }]),
    setCompanionPortrait: (id: string, base64: string) =>
      mutateDetailAndPersist(id, "setCompanionPortrait", [id, base64]),
    removeCompanionPortrait: (id: string) => mutateDetailAndPersist(id, "removeCompanionPortrait", [id]),
    inventory: (id: string) => invoke(getClient(), "getInventory", id),
    itemOptions: (id: string, itemId: string) => invoke(getClient(), "getItemBaseOptions", id, itemId),
    addItem: (id: string, itemId: string, amount = 1, baseElementId: string | null = null, options: { cardPolicy?: "all" | "significant" } = {}) =>
      mutateDetail(id, "addItem", [id, { itemId, amount, baseElementId, ...(options.cardPolicy ? { cardPolicy: options.cardPolicy } : {}) }]),
    removeItem: (id: string, identifier: string, amount?: number) =>
      mutateDetail(id, "removeItem", amount === undefined ? [id, identifier] : [id, identifier, amount]),
    setItemAmount: (id: string, identifier: string, amount: number) => mutateDetail(id, "setItemAmount", [id, identifier, { amount }]),
    extractItem: (
      id: string,
      identifier: string,
      selections?: Record<string, string>,
      options: { cardPolicy?: "all" | "significant" } = {},
    ) =>
      mutateDetail(
        id,
        "extractItem",
        options.cardPolicy
          ? [id, identifier, selections ?? {}, { cardPolicy: options.cardPolicy }]
          : selections === undefined
            ? [id, identifier]
            : [id, identifier, selections],
      ),
    equipItem: (id: string, identifier: string, location: string) => mutateDetail(id, "equipItem", [id, identifier, { location }]),
    setItemStorage: (id: string, identifier: string, storage: string | null, amount?: number) =>
      mutateDetail(id, "setItemStorage", amount === undefined ? [id, identifier, { storage }] : [id, identifier, { storage, amount }]),
    attuneItem: (id: string, identifier: string, attuned: boolean) => mutateDetail(id, "attuneItem", [id, identifier, { attuned }]),
    setItemPresentation: (id: string, identifier: string, presentation: { card?: boolean; sidebar?: boolean }) =>
      mutateDetail(id, "setItemPresentation", [
        id,
        {
          identifier,
          ...(typeof presentation.card === "boolean" ? { card: presentation.card } : {}),
          ...(typeof presentation.sidebar === "boolean" ? { sidebar: presentation.sidebar } : {}),
        },
      ]),
    setItemCards: (id: string, policy: "all" | "significant" | "none") => mutateDetail(id, "setItemCards", [id, { policy }]),
    // A record's own name and notes; a field left out is left alone.
    setItemDetails: (id: string, identifier: string, details: { name?: string; notes?: string }) =>
      mutateDetail(id, "setItemDetails", [
        id,
        identifier,
        {
          ...(typeof details.name === "string" ? { name: details.name } : {}),
          ...(typeof details.notes === "string" ? { notes: details.notes } : {}),
        },
      ]),
    setCoins: (id: string, coins: CoinageDto) => mutateDetail(id, "setCoins", [id, coins]),
    attacks: (id: string) => invoke(getClient(), "getAttacks", id),
    attackOptions: (id: string) => invoke(getClient(), "getAttackOptions", id),
    createAttack: (id: string, request: WireObject) => mutateDetailAndPersist(id, "createAttack", [id, request]),
    updateAttack: (id: string, attackId: string, request: WireObject) => mutateDetailAndPersist(id, "updateAttack", [id, attackId, request]),
    setAttackVisibility: (id: string, attackId: string, visible: boolean) => mutateDetailAndPersist(id, "setAttackVisibility", [id, attackId, { isDisplayed: visible }]),
    moveAttack: (id: string, attackId: string, direction: AttackDirection) => mutateDetailAndPersist(id, "moveAttack", [id, attackId, { direction }]),
    deleteAttack: (id: string, attackId: string) => mutateDetailAndPersist(id, "deleteAttack", [id, attackId]),
    appearanceSuggestions: (id: string, seed?: number) => invoke(getClient(), "getAppearanceSuggestions", id, seed ?? 0),
    sheetBytes,
    sheet: async (id: string, opts: SheetBytesOptions = {}) => URL.createObjectURL(new Blob([await sheetBytes(id, opts)], { type: "application/pdf" })),
    sheetUrl: () => undefined,
    export: async (id: string) => { await ensureLoaded(id); const xml = base64ToUtf8((await invoke(getClient(), "exportCharacterXml", id)).base64); return { filename: `${id}.dnd5e`, blob: new Blob([xml], { type: "application/xml" }) }; },
    exportPackage: async (id: string) => {
      await ensureLoaded(id);
      const xml = base64ToUtf8((await invoke(getClient(), "exportCharacterXml", id)).base64);
      // Bundle every stored custom-content file: the package must open on a
      // device that has none of this library, so over-including is the safe side.
      const records = typeof store.listContent === "function" ? ((await store.listContent()) as AnyRecord[] | null) ?? [] : [];
      // The packs behind that content travel as packs too, so they open editable on arrival.
      const homebrew = typeof store.listHomebrew === "function" ? ((await store.listHomebrew()) as AnyRecord[] | null) ?? [] : [];
      const { bundledPacks } = await import("./packBundle.js");
      const packs = bundledPacks(homebrew, xml);
      const envelope = {
        format: CHARACTER_PACKAGE_TOKEN,
        version: 1,
        character: { id, xml },
        content: records
          .filter((record) => typeof record.path === "string" && typeof record.base64 === "string")
          .map((record) => ({ path: record.path, base64: record.base64 })),
        ...(packs.length > 0 ? { packs } : {}),
      };
      return { filename: `${id}.dnd5e-pkg`, blob: new Blob([JSON.stringify(envelope)], { type: "application/json" }) };
    },
    import: async (file: File) => {
      const { pkg, xml, requestedName } = characterFile(await file.text(), file.name);
      // Recheck on confirmation in case another tab has saved a copy.
      const id = availableCharacterId(requestedName, await store.listCharacters());
      const engine = await ensureContentReady();
      let changes: PackageChanges | undefined;
      let created = false;
      const unrestored: string[] = [];
      let failure = "Could not read the character.";
      updateCharacter({ id, active: true, percentage: null, message: "Importing character…", error: null });
      try {
        if (pkg) {
          // Spares a hopeless file the work below; the engine reads the document itself.
          if (!/<character[\s/>]/.test(xml)) throw new Error(failure);
          failure = "Could not load the package files.";
          if (pkg.content.length || pkg.packs.length) changes = await preparePackage(pkg);
          if (changes?.files.length) {
            stagingPackage = true;
            updateContent({ active: true, phase: "waiting", error: null, message: "Checking package files…" });
            await installContent(engine, mergeContentRecords(changes.records, changes.files));
          }
        }
        failure = "Could not read the character.";
        await invoke(engine, "createCharacter", id);
        created = true;
        await invoke(engine, "importCharacterXml", id, utf8ToBase64(xml));
        failure = "Could not save the character.";
        const portrait = portraitFromXml(xml);
        await saveNewCharacter(engine, id, changes);
        loadedId = id;
        portraitBase64 = portrait;
        const restoredPacks = changes?.drafts.map(({ pack }) => pack.name) ?? [];
        updateCharacter({ active: false, percentage: 100, message: "Character ready", error: null });
        return { id, bundledContent: Boolean(pkg?.content.length), ...(restoredPacks.length ? { restoredPacks } : {}) };
      } catch (error) {
        if (created) {
          await invoke(engine, "deleteCharacter", id).catch(() => unrestored.push(id));
        }
        let problem = error;
        if (pkg) {
          if (error instanceof Error && error.name === "QuotaExceededError") failure = "Storage is full.";
          if (error instanceof Error && error.name === "AbortError") failure = "The library changed. Try again.";
          if (error instanceof Error && error.name === "ConstraintError") failure = nameConflict(id).message;

          if (changes?.files.length) {
            const paths = changes.files.map((file) => file.path);
            try {
              await rebuildContentFromStore(engine, undefined, paths);
            } catch {
              const names = new Map(changes.drafts.map(({ pack }) => [`homebrew-${pack.id}`, pack.name]));
              for (const file of changes.files) {
                const pack = names.get(file.sourceId);
                unrestored.push(pack ? `${pack} (${file.relativePath})` : file.relativePath);
              }
            }
          }
          const outcome = unrestored.length
            ? `Could not restore ${unrestored.join(", ")}. Reload the page.`
            : "Nothing was changed.";
          problem = new Error(`${failure} ${outcome}`, { cause: error });
        }
        updateCharacter({ active: false, percentage: null, message: "Character import failed", error: problem instanceof Error ? problem.message : String(problem) });
        throw problem;
      } finally {
        if (changes?.files.length) {
          stagingPackage = false;
          if (unrestored.length) {
            if (snapshotRebuildTimer !== null) clearTimeout(snapshotRebuildTimer);
            updateContent({ active: false, phase: "error", message: "Content reload failed", error: characterState.error });
          } else {
            updateContent({ active: false, phase: "ready", percentage: 100, message: "Content library ready", error: null });
            scheduleSnapshotRebuild(engine);
          }
        }
      }
    },
  };

  const api = {
    health: async () => { await ensureBooted(); return { status: "healthy", engine: "forge-character-builder" }; },
    content: contentApi,
    characters: characterApi,
    BUILD_SECTIONS: [],
    fastStart: {
      status: async () => {
        if (typeof store.getFastStartSummary === "function") {
          try {
            const summary = await store.getFastStartSummary();
            return {
              ...fastStartState,
              lastBuildAt: summary.lastBuildAt ?? fastStartState.lastBuildAt,
              snapshotSizeBytes: summary.snapshotSizeBytes || fastStartState.snapshotSizeBytes,
              hasRawContentPack: Boolean(summary.hasRawContentPack),
              readiness: summary.hasSnapshot ? "ready" : fastStartState.readiness,
            };
          } catch {
            return fastStartState;
          }
        }
        return fastStartState;
      },
      subscribe: (callback: (state: AnyRecord) => void) => {
        fastStartSubscribers.add(callback);
        callback(fastStartState);
        return () => { fastStartSubscribers.delete(callback); };
      },
      rebuild: async () => {
        const engine = await ensureContentReady();
        await buildFastStartSnapshot(engine);
        if (fastStartState.error) throw new Error(String(fastStartState.error));
        return fastStartState;
      },
      remove: async () => {
        if (snapshotRebuildTimer !== null) {
          clearTimeout(snapshotRebuildTimer);
          snapshotRebuildTimer = null;
        }
        await store.clearFastStartData?.();
        updateFastStart({ readiness: "not-built", lastBuildAt: null, snapshotSizeBytes: 0, usedSnapshot: false, error: null });
      },
    },
    onBootProgress(callback: (state: BootState) => void) { bootSubscribers.add(callback); callback(bootState); return () => { bootSubscribers.delete(callback); }; },
    getBootState: () => bootState,
    startBoot: () => { void ensureBooted(); },
    retryBoot: () => { bootPromise = null; contentBootPromise = null; contentBootError = null; void ensureBooted(); },
    getLoadState: () => bootState,
    onLoadProgress: (callback: (state: BootState) => void) => { bootSubscribers.add(callback); callback(bootState); return () => { bootSubscribers.delete(callback); }; },
  };
  return api;
}

/** The nested surface the UI calls, typed from the engine contract through `invoke`. */
export type EngineApi = ReturnType<typeof createEngineApi>;

export { CHARACTER_LOAD_IDENTITY, FAST_START_IDENTITY };
