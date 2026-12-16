// Leaving the page must not lose an edit. Under autosave the transport holds
// each write back briefly, so hiding or unloading the page starts every
// pending write at once (the browser will not wait for it to finish). With
// autosave off nothing is written: closing the tab would lose the edits held
// in the engine, and the browser's own prompt is the only reliable guard.
//
// Returns the function that removes the listeners.
export function watchPageLeave({
  characters,
  autosaveEnabled,
  win = globalThis.window,
  doc = globalThis.document,
}) {
  const flushPendingEdits = () => {
    if (!autosaveEnabled()) return;
    if (!characters.hasUnsavedChanges?.()) return;
    void characters.flushOnPageHide?.();
  };
  const flushWhenHidden = () => {
    if (doc.visibilityState === 'hidden') flushPendingEdits();
  };
  const warnBeforeUnload = (event) => {
    if (autosaveEnabled()) {
      flushPendingEdits();
      return;
    }
    if (!characters.hasUnsavedChanges?.()) return;
    event.preventDefault();
    event.returnValue = '';
  };
  win.addEventListener('beforeunload', warnBeforeUnload);
  win.addEventListener('pagehide', flushPendingEdits);
  doc.addEventListener('visibilitychange', flushWhenHidden);
  return () => {
    win.removeEventListener('beforeunload', warnBeforeUnload);
    win.removeEventListener('pagehide', flushPendingEdits);
    doc.removeEventListener('visibilitychange', flushWhenHidden);
  };
}
