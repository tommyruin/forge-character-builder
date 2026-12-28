import { useCallback, useEffect, useState } from 'react';
import { shell } from '@shell';

const { theme: themeApi } = shell;

/**
 * The shell's theme, applied to the document and followed across tabs. Only a
 * choice made here is stored: saving on load, or while following another tab,
 * would replace what was chosen elsewhere.
 */
export default function useShellTheme() {
  const [theme, setTheme] = useState(() => themeApi.readStoredTheme() || themeApi.DEFAULT_THEME);

  useEffect(() => {
    themeApi.applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key === null || event.key === 'theme') setTheme(themeApi.readStoredTheme());
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Picks a theme by name; anything the shell does not know is ignored.
  const selectTheme = useCallback((value) => {
    const next = themeApi.normalizeTheme(value);
    if (next) setTheme(themeApi.storeTheme(next));
  }, []);

  return { theme, selectTheme };
}
