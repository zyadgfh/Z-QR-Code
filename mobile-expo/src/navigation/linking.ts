import type { LinkingOptions } from '@react-navigation/native';
import type { RootStackParamList } from './types';

/**
 * Deep links, mirroring the Flutter App Links: `/slug/t/table` opens the menu
 * for a table, `/slug/o/orderId` opens a live order. Both resolve through
 * `parseQrUrl` so a scanned code and a deep link land on the same screen.
 */
export const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['zqrmenu://', 'https://z-qr-menu.vercel.app'],
  config: {
    screens: {
      Home: '',
      Menu: {
        path: ':slug/t/:table',
        parse: { table: (value: string) => Number.parseInt(value, 10) || null },
      },
      OrderStatus: {
        path: ':slug/o/:orderId',
        parse: { orderId: (value: string) => value },
      },
    },
  },
};

export interface ParsedQr {
  slug: string;
  table: number | null;
}

/**
 * Port of `QrScannerSheet.parseQrUrl`: accepts a full URL or a bare path and
 * extracts `{slug, table}` from the `/slug/t/table` and `/slug/o/...` shapes.
 * Reserved first segments are rejected so admin URLs never open a menu.
 */
export function parseQrUrl(raw: string): ParsedQr | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let path = trimmed;
  let search = '';
  const schemeIndex = trimmed.indexOf('://');
  if (schemeIndex >= 0) {
    // For https://host/slug/t/3 the slug is the first path segment.
    // For a custom scheme such as zqrmenu://slug/t/3 the authority is the slug,
    // so the host is kept as the first segment.
    const scheme = trimmed.slice(0, schemeIndex).toLowerCase();
    const afterScheme = trimmed.slice(schemeIndex + 3);
    const slash = afterScheme.indexOf('/');
    const host = slash >= 0 ? afterScheme.slice(0, slash) : afterScheme;
    const rest = slash >= 0 ? afterScheme.slice(slash) : '';
    path = scheme === 'https' || scheme === 'http' ? rest : `${host}${rest}`;
  }
  const queryIndex = path.indexOf('?');
  if (queryIndex >= 0) {
    search = path.slice(queryIndex + 1);
    path = path.slice(0, queryIndex);
  }
  const hashIndex = path.indexOf('#');
  if (hashIndex >= 0) path = path.slice(0, hashIndex);

  const segments = path.split('/').filter((s) => s.length > 0);
  const first = segments[0];
  if (!first) return null;
  if (first === 'api' || first === 'dash' || first === 'admin') return null;

  let table: number | null = null;
  const second = segments[1];
  const third = segments[2];
  if (segments.length >= 3 && second === 't' && third) {
    const parsed = Number.parseInt(third, 10);
    table = Number.isFinite(parsed) ? parsed : null;
  } else if (search) {
    const params = new URLSearchParams(search);
    const t = params.get('t');
    if (t) {
      const parsed = Number.parseInt(t, 10);
      table = Number.isFinite(parsed) ? parsed : null;
    }
  }
  return { slug: first, table };
}
