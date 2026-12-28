// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useShellTheme from '../useShellTheme.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('useShellTheme', () => {
  let root;
  let current;
  let setItem;

  function Probe() {
    current = useShellTheme();
    return null;
  }
  const mount = () => act(() => root.render(<Probe />));
  const changeInAnotherTab = (value) => {
    localStorage.setItem('theme', value);
    setItem.mockClear();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'theme', newValue: value }));
    });
  };

  beforeEach(() => {
    localStorage.clear();
    root = createRoot(document.createElement('div'));
    setItem = vi.spyOn(Storage.prototype, 'setItem');
  });

  afterEach(() => {
    act(() => root.unmount());
    setItem.mockRestore();
  });

  it('takes up the stored theme without storing anything', () => {
    localStorage.setItem('theme', 'light');
    setItem.mockClear();
    mount();
    expect(current.theme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('follows another tab without writing its choice back', () => {
    mount();
    changeInAnotherTab('light');
    expect(current.theme).toBe('light');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('stores the theme chosen here, and ignores one it does not know', () => {
    mount();
    act(() => current.selectTheme('light'));
    expect(localStorage.getItem('theme')).toBe('light');
    act(() => current.selectTheme('neon'));
    expect(current.theme).toBe('light');
    expect(localStorage.getItem('theme')).toBe('light');
  });
});
