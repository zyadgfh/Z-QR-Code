import React, { createContext, useContext, useMemo, useEffect } from 'react';
import { ApiClient } from './client';
import { secureStore } from './storage';
import { BUILD_BASE_URL } from './config';
import { useLang } from '../i18n/LangProvider';

const ApiContext = createContext<ApiClient | null>(null);

export function ApiProvider({
  children,
  client,
}: {
  children: React.ReactNode;
  client?: ApiClient;
}): React.ReactElement {
  const { lang } = useLang();
  const api = useMemo(
    () => client ?? new ApiClient({ store: secureStore, baseUrl: BUILD_BASE_URL }),
    [client],
  );

  // user-facing error text follows the interface language
  useEffect(() => {
    api.lang = lang;
  }, [api, lang]);

  return <ApiContext.Provider value={api}>{children}</ApiContext.Provider>;
}

export function useApi(): ApiClient {
  const ctx = useContext(ApiContext);
  if (!ctx) throw new Error('useApi must be used inside ApiProvider');
  return ctx;
}
