import { useEffect, useMemo } from 'react';
import { api } from '../api';
import { localStore } from '../transport/localStore';
import { playStoreFor } from '../play/playStore';

// Play state lives in the builder's own key/value records, beside the character.
const storage = {
  get: (key) => localStore.getMeta(key),
  put: (key, value) => localStore.putMeta(key, value),
  delete: (key) => localStore.deleteMeta(key),
};

// The header, Resources and Play share hit points, rest effects and Undo.
// Keep the listeners alive when switching tabs, even while Play is unmounted.
export default function useCharacterPlayStore(id) {
  const store = useMemo(() => playStoreFor(id, storage), [id]);

  useEffect(() => {
    void store.hydrate();
  }, [store]);

  // Nothing typed at the table should be lost to a closed tab.
  useEffect(() => {
    const flush = () => void store.flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flush);
      flush();
    };
  }, [store]);

  // The builder's own Undo can step back over an action's document change; the play state it
  // made goes back with it.
  useEffect(
    () =>
      api.characters.onUndo?.((undoneId, depth) => {
        const entry = store.getSnapshot().undo;
        if (undoneId === id && entry?.engineDepth != null && depth === entry.engineDepth - 1) store.revert(entry.actionId);
      }),
    [id, store],
  );

  return store;
}
