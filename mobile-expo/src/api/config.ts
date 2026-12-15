import Constants from 'expo-constants';

export type Edition = 'subscriber' | 'superadmin';

interface ExtraShape {
  edition?: string;
  apiBaseUrl?: string;
  allowOfflineDemo?: boolean | string;
  appLinksHost?: string;
  firebase?: {
    apiKey?: string;
    projectId?: string;
    messagingSenderId?: string;
    appId?: string;
  };
}

export const DEFAULT_BASE_URL = 'https://z-qr-menu.vercel.app';
export const DEMO_SHOP_SLUG = 'nile-cafe';

function readExtra(): ExtraShape {
  const extra = Constants.expoConfig?.extra;
  return (extra ?? {}) as ExtraShape;
}

export const extra = readExtra();

export const EDITION: Edition = extra.edition === 'superadmin' ? 'superadmin' : 'subscriber';

export const IS_ADMIN_EDITION = EDITION === 'superadmin';

/** The build-time base URL baked in by `app.config.ts`. */
export const BUILD_BASE_URL = (extra.apiBaseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');

/**
 * `__DEV__` is true in Expo Go, in a dev client and in a Metro development
 * build; false in an exported production bundle. Release builds refuse plain
 * HTTP exactly like the Dart client does.
 */
export const IS_RELEASE = !__DEV__;

export const ALLOW_OFFLINE_DEMO = extra.allowOfflineDemo === true || extra.allowOfflineDemo === 'true';

export const APPLINKS_HOST = extra.appLinksHost ?? 'z-qr-menu.vercel.app';

/**
 * Strip trailing slashes and refuse plain HTTP outside development.
 * Mirrors `ZQrApiClient._sanitizeBaseUrl`.
 */
export function sanitizeBaseUrl(raw: string, isDev: boolean = __DEV__): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!isDev && trimmed.toLowerCase().startsWith('http://')) {
    throw new Error('Plain HTTP is forbidden in production builds; use HTTPS only.');
  }
  return trimmed;
}
