import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useColorScheme } from 'react-native';
import { tokensFor, type ColorSchemeName, type Tokens } from './tokens';

export type ThemeMode = 'system' | 'light' | 'dark';

interface ThemeContextValue {
  tokens: Tokens;
  scheme: ColorSchemeName;
  mode: ThemeMode;
  /** true when the resolved scheme is dark */
  isDark: boolean;
  setMode: (mode: ThemeMode) => void;
  cycleMode: () => void;
  /** the shop menu screen overrides the tint with the shop's own brand colour */
  setBrandTint: (hex: string | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  children,
  initialMode = 'system',
}: {
  children: React.ReactNode;
  initialMode?: ThemeMode;
}): React.ReactElement {
  const systemScheme = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>(initialMode);
  const [brandTint, setBrandTint] = useState<string | null>(null);

  const scheme: ColorSchemeName =
    mode === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : mode;

  const tokens = useMemo(() => tokensFor(scheme, brandTint ?? undefined), [scheme, brandTint]);

  const cycleMode = useCallback(() => {
    setMode((current) => (current === 'system' ? 'light' : current === 'light' ? 'dark' : 'system'));
  }, []);

  // keep the OS status/navigation bar readable against the paper palette
  useEffect(() => {
    void (async () => {
      try {
        const SystemUI = await import('expo-system-ui');
        await SystemUI.setBackgroundColorAsync(tokens.bg);
      } catch {
        // web has no system UI surface; ignore
      }
    })();
  }, [tokens.bg]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      tokens,
      scheme,
      mode,
      isDark: scheme === 'dark',
      setMode,
      cycleMode,
      setBrandTint,
    }),
    [tokens, scheme, mode, cycleMode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
