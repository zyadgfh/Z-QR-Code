import { useEffect } from 'react';
import { useApi } from '../api/ApiProvider';
import { IS_ADMIN_EDITION } from '../api/config';
import { navigationRef } from '../navigation/rootNavigation';
import { openPush } from './openPush';
import { installNotificationHandler, listenForPushTaps } from './push';

/**
 * Display and tap handling for the whole app. Taps wait for the navigation
 * container: a push that starts the app arrives before any screen exists.
 */
export function usePushTaps(navigationReady: boolean): void {
  const api = useApi();

  useEffect(() => {
    installNotificationHandler();
  }, []);

  useEffect(() => {
    if (!navigationReady) return;
    const subscription = listenForPushTaps((data, id) => {
      void openPush(api, navigationRef, data, id, IS_ADMIN_EDITION).catch(() => {});
    });
    return () => subscription?.remove();
  }, [api, navigationReady]);
}
