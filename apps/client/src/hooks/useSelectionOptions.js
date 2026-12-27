import { useEffect, useState } from 'react';
import { api } from '../api';
import { useWorkspace } from '../components/WorkspaceContext';

// Options depend on the numbered slot and on the character's other picks.
// A late reply must neither populate a different slot nor survive an edit.
export default function useSelectionOptions(characterId, ruleId, slot, enabled) {
  const { getCachedResource, mutationTick } = useWorkspace() ?? {};
  const key = `selection-options:${characterId}:${ruleId}:${slot ?? 'single'}`;
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let current = true;
    const load = () => api.characters.selectionOptions(characterId, ruleId, slot);
    const request = getCachedResource ? getCachedResource(key, load) : load();
    const save = (data) => {
      if (current) setResult({ key, mutationTick, attempt, ...data });
    };
    request.then(
      (options) => save({ options }),
      () => save({ error: 'Could not load these choices.' }),
    );
    return () => { current = false; };
  }, [enabled, key, characterId, ruleId, slot, getCachedResource, mutationTick, attempt]);

  const ready = result?.key === key && result.mutationTick === mutationTick && result.attempt === attempt;
  return {
    options: ready ? result.options : null,
    error: ready ? result.error : null,
    retry: () => setAttempt((n) => n + 1),
  };
}
