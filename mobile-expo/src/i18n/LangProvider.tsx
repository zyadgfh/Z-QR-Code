import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { strings, type AppLang, type Strings } from './strings';

interface LangContextValue {
  lang: AppLang;
  strings: Strings;
  isRtl: boolean;
  setLang: (lang: AppLang) => void;
  toggleLang: () => void;
}

const LangContext = createContext<LangContextValue | null>(null);

export function LangProvider({
  children,
  initialLang = 'ar',
}: {
  children: React.ReactNode;
  initialLang?: AppLang;
}): React.ReactElement {
  // Arabic is the default on first launch, matching the Flutter app.
  const [lang, setLang] = useState<AppLang>(initialLang);

  const toggleLang = useCallback(() => {
    setLang((current) => (current === 'ar' ? 'en' : 'ar'));
  }, []);

  const value = useMemo<LangContextValue>(
    () => ({
      lang,
      strings: strings(lang),
      // The language drives direction explicitly. `I18nManager.allowRTL(true)`
      // is called at startup (never `forceRTL`, which needs a restart), but the
      // layout itself is built from logical edges and follows this flag so an
      // in-app language switch takes effect immediately.
      isRtl: lang === 'ar',
      setLang,
      toggleLang,
    }),
    [lang, toggleLang],
  );

  return <LangContext.Provider value={value}>{children}</LangContext.Provider>;
}

export function useLang(): LangContextValue {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error('useLang must be used inside LangProvider');
  return ctx;
}
