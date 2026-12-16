// @vitest-environment happy-dom
// Hiding or unloading the page starts the pending autosave writes; with
// autosave off it only warns.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchPageLeave } from '../pageLeaveSaves.js';

let stop = () => undefined;
afterEach(() => stop());

function watch({ autosave = true, unsaved = true } = {}) {
  const characters = {
    hasUnsavedChanges: vi.fn(() => unsaved),
    flushOnPageHide: vi.fn(async () => undefined),
  };
  stop = watchPageLeave({ characters, autosaveEnabled: () => autosave });
  return characters;
}

function hide() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  delete document.visibilityState;
}

function beforeUnload() {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

describe('leaving the page', () => {
  it('flushes when the page is hidden, on pagehide and on beforeunload', () => {
    const characters = watch();
    hide();
    expect(characters.flushOnPageHide).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(characters.flushOnPageHide).toHaveBeenCalledTimes(2);
    expect(beforeUnload().defaultPrevented).toBe(false);
    expect(characters.flushOnPageHide).toHaveBeenCalledTimes(3);
  });

  it('does not flush when the page becomes visible or nothing is unsaved', () => {
    const characters = watch({ unsaved: false });
    hide();
    window.dispatchEvent(new Event('pagehide'));
    expect(characters.flushOnPageHide).not.toHaveBeenCalled();

    stop();
    const visible = watch();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(visible.flushOnPageHide).not.toHaveBeenCalled();
  });

  it('saves nothing with autosave off, and warns before unloading unsaved edits', () => {
    const characters = watch({ autosave: false });
    hide();
    window.dispatchEvent(new Event('pagehide'));
    expect(beforeUnload().defaultPrevented).toBe(true);
    expect(characters.flushOnPageHide).not.toHaveBeenCalled();
  });

  it('stops listening once removed', () => {
    const characters = watch();
    stop();
    hide();
    window.dispatchEvent(new Event('pagehide'));
    beforeUnload();
    expect(characters.flushOnPageHide).not.toHaveBeenCalled();
  });
});
