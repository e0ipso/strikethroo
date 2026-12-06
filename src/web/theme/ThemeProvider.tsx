import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  type Theme,
  readStoredTheme,
  persistTheme,
  resolveTheme,
  prefersDark,
  applyTheme,
  subscribeSystem,
} from './theme';

interface ThemeContextValue {
  theme: Theme;
  /** The concrete scheme after resolving `system` against the OS. */
  resolved: 'light' | 'dark';
  setTheme: (t: Theme) => void;
}

const ThemeCtx = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readStoredTheme);
  const [resolved, setResolved] = useState(() => resolveTheme(readStoredTheme(), prefersDark()));

  useEffect(() => {
    const apply = (pref: Theme) => {
      const effective = resolveTheme(pref, prefersDark());
      applyTheme(effective);
      setResolved(effective);
    };
    apply(theme);
    // An OS change matters only while the stored preference is `system`.
    return subscribeSystem(() => {
      if (readStoredTheme() === 'system') apply('system');
    });
  }, [theme]);

  const setTheme = (t: Theme) => {
    persistTheme(t);
    setThemeState(t);
  };

  return <ThemeCtx.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeCtx.Provider>;
}

export function useTheme(): ThemeContextValue {
  const v = useContext(ThemeCtx);
  if (!v) throw new Error('useTheme must be used within ThemeProvider');
  return v;
}
