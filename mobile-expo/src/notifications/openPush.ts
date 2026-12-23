import type { NavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from '../navigation/types';
import { parsePushTarget, planPushRoute } from './routing';

interface SessionApi {
  signedIn: () => Promise<boolean>;
  readRole: () => Promise<string>;
  fetchMustChangePassword: () => Promise<boolean>;
}

type Navigator = Pick<NavigationContainerRef<RootStackParamList>, 'navigate' | 'reset' | 'getRootState'>;

/** Opens the screen a tapped notification points at, with the same gates as a normal entry. */
export async function openPush(
  api: SessionApi,
  navigator: Navigator,
  data: unknown,
  pushId: string,
  adminEdition: boolean,
): Promise<void> {
  const target = parsePushTarget(data);
  if (!target) return;
  const signedIn = await api.signedIn();
  const route = planPushRoute(
    target,
    {
      signedIn,
      role: signedIn ? await api.readRole() : '',
      mustChangePassword: signedIn && (await api.fetchMustChangePassword()),
    },
    pushId,
    adminEdition,
  );
  if (!route) return;

  // `pop` returns to a shell that is already open instead of stacking a second one.
  // From a cold start Home stays underneath, so the shell's back button works.
  if (route.screen === 'MerchantShell') {
    navigator.navigate('MerchantShell', route.params, { pop: true });
  } else if (route.screen === 'MerchantLogin') {
    navigator.navigate('MerchantLogin', route.params, { pop: true });
  } else if (route.screen === 'ForceChangePassword') {
    navigator.navigate('ForceChangePassword', undefined, { pop: true });
  } else if (adminEdition && !navigator.getRootState()?.routes.some((r) => r.name === 'PlatformAdminShell')) {
    // The admin edition's root is the login screen, which must not stay underneath.
    navigator.reset({ index: 0, routes: [{ name: 'PlatformAdminShell', params: route.params }] });
  } else {
    navigator.navigate('PlatformAdminShell', route.params, { pop: true });
  }
}
