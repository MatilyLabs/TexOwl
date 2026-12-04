import { useEffect } from 'react';
import { useSettingsStore } from '../store/settingsStore.js';

/**
 * App theme hook. Dark ("Midnight Harbor") is the default;
 * light ("Porcelain") applies via the `light` class on <html>.
 * Persisted through settingsStore (localStorage).
 */
export default function useTheme() {
  const { theme, setTheme } = useSettingsStore();
  const isDark = theme !== 'light';

  useEffect(() => {
    document.documentElement.classList.toggle('light', !isDark);
  }, [isDark]);

  const toggleTheme = () => setTheme(isDark ? 'light' : 'dark');

  return { theme, setTheme, toggleTheme, isDark };
}
