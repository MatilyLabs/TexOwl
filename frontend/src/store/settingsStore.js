import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const useSettingsStore = create(
  persist(
    (set) => ({
      theme: 'dark',
      fontSize: 14,
      wordWrap: true,
      autoCompile: false,
      // When a compile needs a package that is not installed: 'ask' | 'always' | 'never'
      missingPackages: 'ask',
      
      setTheme: (theme) => set({ theme }),
      setFontSize: (fontSize) => set({ fontSize }),
      setWordWrap: (wordWrap) => set({ wordWrap }),
      setAutoCompile: (autoCompile) => set({ autoCompile }),
      setMissingPackages: (missingPackages) => set({ missingPackages }),
    }),
    {
      name: 'texowl-settings', // localStorage unique key
    }
  )
);
