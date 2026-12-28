import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from '../../../api';
import { createLatestRequestGate } from '../../workspaceData';
import { useWorkspace } from '../../WorkspaceContext';
import { performAction, rollSpecNow, undoAction } from '../../../play/performAction';
import { clampToSheet } from '../../../play/state';

// The Play tab's data: the engine's play sheet (what can be rolled and used), this character's
// play store (hit points, slots, the roll log), and the calls that run an action against both.

export const playEngine = {
  applyCosts: (id, request) => api.characters.applyPlayCosts(id, request),
  rest: (id, kind) => api.characters.rest(id, kind),
  undoDepth: (id) => api.characters.undoDepth?.(id) ?? 0,
  undoLastChange: (id) => api.characters.undoLastChange(id),
};

const touchesDocument = (action, choice) =>
  choice.part !== 'damage' &&
  !choice.skipCosts &&
  !choice.free &&
  (action.kind === 'rest' ||
    choice.ammunition !== undefined ||
    action.costs.some((cost) => cost.kind === 'item' || cost.kind === 'tracker' || cost.kind === 'ammunition'));

export default function usePlay() {
  const { id, mutationTick, run, notify, playStore: store } = useWorkspace();
  const [sheet, setSheet] = useState(null);
  const [error, setError] = useState(null);
  const gate = useRef(createLatestRequestGate());
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  // The sheet follows the character: it is read again after every edit made anywhere.
  useEffect(() => {
    const request = gate.current.begin();
    api.characters
      .playSheet(id)
      .then((next) => {
        if (!gate.current.isCurrent(request)) return;
        setError(null);
        setSheet(next);
      })
      .catch((e) => {
        if (gate.current.isCurrent(request)) setError(e.message);
      });
  }, [id, mutationTick]);

  // A level or slot change made elsewhere can leave stored play state outside the sheet's limits.
  useEffect(() => {
    if (sheet && snapshot.ready) store.update((state) => {
      const fitted = clampToSheet(state, sheet);
      return JSON.stringify(fitted) === JSON.stringify(state) ? state : fitted;
    });
  }, [sheet, snapshot.ready, store]);

  const undo = useCallback(
    async (actionId) => {
      const entry = store.getSnapshot().undo;
      if (!entry || entry.actionId !== actionId) return;
      const context = { characterId: id, store, engine: playEngine };
      const complete = entry.engineDepth == null
        ? await undoAction(actionId, context)
        : await run(() => undoAction(actionId, context), { invalidateSelectionOptions: false });
      notify(
        complete
          ? `Undid ${entry.label}.`
          : `Undid the roll for ${entry.label}. The character has changed since, so restore what it used on the Equipment or Manage tab.`,
        complete ? undefined : { ms: 7000 },
      );
    },
    [id, notify, run, store],
  );

  const perform = useCallback(
    async (action, choice = {}) => {
      if (!sheet) return null;
      const context = { characterId: id, sheet, store, engine: playEngine };
      try {
        const result = touchesDocument(action, choice)
          ? await run(() => performAction(action, choice, context), { invalidateSelectionOptions: false })
          : await performAction(action, choice, context);
        if (result.applied.length > 0) {
          notify(`${action.label}: ${result.applied.join(', ').toLowerCase()}.`, {
            ms: 6000,
            action: { label: 'Undo', onAction: () => void undo(result.actionId) },
          });
        }
        return result;
      } catch (e) {
        notify(e.message, { ms: 6000 });
        return null;
      }
    },
    [id, notify, run, sheet, store, undo],
  );

  const rollSpec = useCallback(
    (spec, mode) => (sheet ? rollSpecNow(spec, mode, { characterId: id, sheet, store, engine: playEngine }) : null),
    [id, sheet, store],
  );

  return { id, sheet, error, store, snapshot, perform, rollSpec, undo };
}
