import { useEffect } from 'react';
import * as Linking from 'expo-linking';
import { navigationRef } from './rootNavigation';
import { parseQrUrl } from './linking';

/**
 * Android App Links / iOS universal links. `/slug/t/table` opens the customer
 * menu for that table; `/slug/o/orderId` opens the live order. Both go through
 * `parseQrUrl`, the same parser the scanner uses.
 */
export function useDeepLinks(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;

    const route = (url: string): void => {
      if (!navigationRef.isReady()) return;
      const parsed = parseQrUrl(url);
      if (!parsed) return;
      const orderMatch = /\/o\/([^/?#]+)/.exec(url);
      if (orderMatch?.[1]) {
        navigationRef.navigate('OrderStatus', { orderId: orderMatch[1], currency: 'EGP' });
        return;
      }
      navigationRef.navigate('Menu', { slug: parsed.slug, table: parsed.table });
    };

    void Linking.getInitialURL()
      .then((url) => {
        if (url) route(url);
      })
      .catch(() => {});

    const subscription = Linking.addEventListener('url', ({ url }) => route(url));
    return () => subscription.remove();
  }, [enabled]);
}
