import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { localStore } from '../transport/localStore';

// The notice about content a character uses and this library does not have.
//
// The character's file keeps such a pick or item, and the engine reports it in
// `detail.loadIssues` every time, until its content is imported or the player
// picks something else. So the detail in hand is always the whole list. Only
// what the player dismissed is remembered, on this device (IndexedDB,
// localStore meta, key `migration:{characterId}`).

const PICK = 'selectionInvalidated';
const ITEM = 'equipmentMissing';

const issueKey = (issue) =>
  [issue.kind ?? '', issue.ruleType ?? '', issue.ruleName ?? '', issue.previousElementId ?? ''].join('|');

const metaKeyFor = (id) => `migration:${id}`;

/**
 * The picks and items whose content is missing, each once. The other issues
 * are left out: a pick that has a name is still in the library and only not
 * allowed any more, a list pick is a line of text that comes and goes with its
 * background, and a feature follows whatever grants it.
 */
export function missingContent(detail) {
  const found = new Map();
  for (const issue of detail?.loadIssues ?? []) {
    const missingPick = issue.kind === PICK && issue.ruleType !== 'List' && issue.previousElementName == null;
    if (missingPick || issue.kind === ITEM) found.set(issueKey(issue), issue);
  }
  return [...found.values()];
}

/** The choice a missing pick was made in and its 1-based slot there. Items have none. */
export function choiceOf(issue, rules) {
  if (issue.kind !== PICK) return null;
  for (const rule of rules ?? []) {
    if (rule.type !== issue.ruleType || rule.name !== issue.ruleName) continue;
    const index = (rule.selectedElementIds ?? []).indexOf(issue.previousElementId);
    if (index >= 0) return { rule, slot: index + 1 };
  }
  return null;
}

/** "2 choices and 1 item" */
export function missingContentCount(pending) {
  const items = pending.filter((issue) => issue.kind === ITEM).length;
  const count = (n, noun) => (n > 0 ? [`${n} ${noun}${n === 1 ? '' : 's'}`] : []);
  return [...count(pending.length - items, 'choice'), ...count(items, 'item')].join(' and ');
}

export function useMigrationIssues({ id, detail, notify }) {
  const [dismissed, setDismissed] = useState({ id: null, keys: [] });
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Characters whose drawer has opened by itself this session.
  const autoOpened = useRef(new Set());
  const listed = useRef({ id: null, count: 0 });

  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    localStore.getMeta(metaKeyFor(id)).catch(() => null).then((stored) => {
      if (alive) setDismissed({ id, keys: stored?.dismissed ?? [] });
    });
    return () => { alive = false; };
  }, [id]);

  const ready = Boolean(detail) && dismissed.id === id;
  const pending = useMemo(
    () => (ready ? missingContent(detail).filter((issue) => !dismissed.keys.includes(issueKey(issue))) : []),
    [ready, detail, dismissed],
  );

  useEffect(() => {
    if (!ready) return;
    const before = listed.current.id === id ? listed.current.count : 0;
    listed.current = { id, count: pending.length };
    if (pending.length > 0 && !autoOpened.current.has(id)) {
      autoOpened.current.add(id);
      setDrawerOpen(true);
    } else if (pending.length === 0 && before > 0) {
      setDrawerOpen(false);
      notify?.('Nothing is missing any more');
    }
  }, [ready, id, pending, notify]);

  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  // Puts the list away for good. The choices themselves still ask for a pick.
  const dismissAll = useCallback(() => {
    const keys = [...new Set([...dismissed.keys, ...pending.map(issueKey)])];
    listed.current = { id, count: 0 };
    setDismissed({ id, keys });
    setDrawerOpen(false);
    return localStore.putMeta(metaKeyFor(id), { dismissed: keys }).catch(() => {});
  }, [id, dismissed, pending]);

  return { pending, drawerOpen, openDrawer, closeDrawer, dismissAll };
}
