/**
 * The play store: one character's play state and roll log, kept in memory,
 * written through a small storage adapter, and observable by the UI.
 *
 * Storage is the builder's existing key/value records by default
 * (`play:<id>` and `playlog:<id>`); a host that keeps characters elsewhere
 * supplies its own adapter. The log is stored apart from the state so that a
 * hit point change never rewrites it.
 */

import { defaultPlayState, parsePlayState, serialisePlayState, type PlayState } from "./state.js";
import type { RollTerm } from "./dice.js";

export interface PlayStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}

/**
 * One roll in the log. The top-level fields are the Table's roll log entry,
 * field for field, so a sheet roll can be forwarded there as it is; `play`
 * carries what only the character sheet knows.
 */
export interface RollRecord {
  id: string;
  /** Epoch ms. */
  at: number;
  expr: string;
  label: string;
  total: number;
  terms: RollTerm[];
  visibility: "public" | "dm" | "self";
  rollerId: string;
  tokenId: string | null;
  kind: "roll" | "initiative";
  event: null;
  encounterId: string | null;
  play: {
    characterId: string;
    actionId: string | null;
    rollKind: string;
    mode: "normal" | "advantage" | "disadvantage";
    crit: "crit" | "fumble" | null;
    /** What the roll was for: "to hit", "fire damage", "healing". */
    detail: string;
    dc?: number;
    /** What the action did, in words: "Healed 7", "Used 1 Mending Tonic". */
    applied: string[];
    undone?: boolean;
  };
}

/** What Undo needs to take one action back. */
export interface PlayUndoEntry {
  actionId: string;
  label: string;
  before: PlayState;
  logIds: string[];
  /** The depth of the character's own undo history right after the action's write, when it made one. */
  engineDepth: number | null;
}

export interface PlaySnapshot {
  ready: boolean;
  state: PlayState;
  log: RollRecord[];
  undo: PlayUndoEntry | null;
}

export const PLAY_LOG_LIMIT = 100;
const SAVE_DELAY_MS = 300;

export const playStateKey = (characterId: string): string => `play:${characterId}`;
export const playLogKey = (characterId: string): string => `playlog:${characterId}`;

export interface PlayStore {
  readonly characterId: string;
  subscribe(listener: () => void): () => void;
  getSnapshot(): PlaySnapshot;
  /** Loads the stored state and log; safe to call more than once. */
  hydrate(): Promise<void>;
  /** Applies a state change with no log entry (a hit point tap, a condition). */
  update(change: (state: PlayState) => PlayState): void;
  /** Commits one action: its state, its log entries, and how to undo it. */
  commit(next: PlayState, records: RollRecord[], undo: PlayUndoEntry | null): void;
  /** Puts back the state from before the latest action and marks its rolls undone. */
  revert(actionId: string): PlayUndoEntry | null;
  setUndoDepth(actionId: string, depth: number | null): void;
  clearLog(): void;
  /** Called with every new roll, for a host that shows rolls elsewhere. */
  subscribeRolls(listener: (record: RollRecord) => void): () => void;
  /** Writes anything pending now. */
  flush(): Promise<void>;
}

interface ManagedPlayStore extends PlayStore {
  dispose(): Promise<void>;
}

export function createPlayStore(characterId: string, storage: PlayStorage): ManagedPlayStore {
  let snapshot: PlaySnapshot = { ready: false, state: defaultPlayState(), log: [], undo: null };
  const listeners = new Set<() => void>();
  const rollListeners = new Set<(record: RollRecord) => void>();
  let hydration: Promise<void> | null = null;
  let stateDirty = false;
  let logDirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const pendingWrites = new Set<Promise<unknown>>();

  const publish = (next: PlaySnapshot): void => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const flush = async (): Promise<void> => {
    if (disposed) return;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const writes: Promise<unknown>[] = [];
    if (stateDirty) {
      stateDirty = false;
      writes.push(storage.put(playStateKey(characterId), serialisePlayState(snapshot.state)));
    }
    if (logDirty) {
      logDirty = false;
      writes.push(storage.put(playLogKey(characterId), snapshot.log));
    }
    for (const write of writes) pendingWrites.add(write);
    await Promise.allSettled(writes);
    for (const write of writes) pendingWrites.delete(write);
  };

  const schedule = (): void => {
    if (disposed || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      void flush();
    }, SAVE_DELAY_MS);
  };

  return {
    characterId,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    hydrate() {
      hydration ??= (async () => {
        const [state, log] = await Promise.all([
          storage.get(playStateKey(characterId)).catch(() => undefined),
          storage.get(playLogKey(characterId)).catch(() => undefined),
        ]);
        // Anything done before the stored copy arrived wins over it.
        publish({
          ready: true,
          state: stateDirty ? snapshot.state : parsePlayState(state),
          log: logDirty || !Array.isArray(log) ? snapshot.log : (log as RollRecord[]).slice(-PLAY_LOG_LIMIT),
          undo: snapshot.undo,
        });
      })();
      return hydration;
    },
    update(change) {
      const next = change(snapshot.state);
      if (next === snapshot.state) return;
      stateDirty = true;
      // Sheet reconciliation can invalidate the prior Undo snapshot (a new HP or slot cap).
      publish({ ...snapshot, state: next, undo: null });
      schedule();
    },
    commit(next, records, undo) {
      stateDirty = stateDirty || next !== snapshot.state;
      logDirty = logDirty || records.length > 0;
      publish({
        ...snapshot,
        state: next,
        log: records.length === 0 ? snapshot.log : [...snapshot.log, ...records].slice(-PLAY_LOG_LIMIT),
        undo: undo ?? snapshot.undo,
      });
      for (const record of records) for (const listener of rollListeners) listener(record);
      schedule();
    },
    revert(actionId) {
      const entry = snapshot.undo;
      if (entry === null || entry.actionId !== actionId) return null;
      stateDirty = true;
      logDirty = true;
      const undone = new Set(entry.logIds);
      publish({
        ...snapshot,
        state: entry.before,
        log: snapshot.log.map((record) => (undone.has(record.id) ? { ...record, play: { ...record.play, undone: true } } : record)),
        undo: null,
      });
      schedule();
      return entry;
    },
    setUndoDepth(actionId, depth) {
      if (snapshot.undo?.actionId !== actionId) return;
      publish({ ...snapshot, undo: { ...snapshot.undo, engineDepth: depth } });
    },
    clearLog() {
      if (snapshot.log.length === 0) return;
      logDirty = true;
      publish({ ...snapshot, log: [] });
      schedule();
    },
    subscribeRolls(listener) {
      rollListeners.add(listener);
      return () => rollListeners.delete(listener);
    },
    flush,
    async dispose() {
      // A late unmount or a completed action must never save over a reused id.
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      await Promise.allSettled(pendingWrites);
    },
  };
}

const stores = new Map<string, ManagedPlayStore>();

/** The shared store of a character (one per character for the life of the page). */
export function playStoreFor(characterId: string, storage: PlayStorage): PlayStore {
  let store = stores.get(characterId);
  if (store === undefined) {
    store = createPlayStore(characterId, storage);
    stores.set(characterId, store);
  }
  return store;
}

/** Writes every open store's pending changes (page hide, character switch). */
export const flushPlayStores = (): Promise<void> =>
  Promise.all([...stores.values()].map((store) => store.flush())).then(() => undefined);

/** Drops a deleted character's store and stored play data. */
export async function forgetPlayData(characterId: string, storage: Pick<PlayStorage, "delete">): Promise<void> {
  const previous = stores.get(characterId);
  stores.delete(characterId);
  await previous?.dispose();
  await Promise.allSettled([storage.delete(playStateKey(characterId)), storage.delete(playLogKey(characterId))]);
}
