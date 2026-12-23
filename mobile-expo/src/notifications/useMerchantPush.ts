import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  listenForTokenRotation,
  registerMerchantPush,
  submitMerchantToken,
  type MerchantPushApi,
  type PushFailureReason,
  type PushResult,
} from './push';

export type MerchantPushState = { status: 'waiting' } | { status: 'registering' } | ({ status: 'done' } & PushResult);

/** Failures the user or the network can fix without a new build. */
const RETRYABLE: readonly PushFailureReason[] = ['permission_denied', 'no_token', 'rejected'];

/** Logout must not hang on a registration that is stuck on a dead network. */
const LOGOUT_WAIT_MS = 3000;

/**
 * Keeps this device's FCM token registered for the selected shop.
 *
 * `shopId` is null until the shop is known. Registering earlier is refused by
 * the server for an owner of several shops (400 SHOP_REQUIRED), and a choice
 * left over from another account is refused as well (403). Changing the shop
 * registers again, because the server binds each token to one shop.
 */
export function useMerchantPush(
  api: MerchantPushApi,
  role: string,
  shopId: string | null,
): { state: MerchantPushState; retry: () => void; unregister: () => Promise<void> } {
  const [state, setState] = useState<MerchantPushState>({ status: 'waiting' });
  const stateRef = useRef<MerchantPushState>(state);
  const tokenRef = useRef<string | null>(null);
  const runRef = useRef(0);
  // One request at a time: two overlapping ones could leave the older shop stored.
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  const enqueue = useCallback((work: () => Promise<PushResult | null>): void => {
    const run = runRef.current;
    queueRef.current = queueRef.current
      .then(async () => {
        if (run !== runRef.current) return;
        const result = await work();
        if (!result) return;
        // Recorded even when superseded: the server has it, so logout must remove it.
        if (result.ok) tokenRef.current = result.token;
        if (run !== runRef.current) return;
        stateRef.current = { status: 'done', ...result };
        setState(stateRef.current);
      })
      .catch(() => {});
  }, []);

  const register = useCallback(
    (prompt: boolean): void => {
      stateRef.current = { status: 'registering' };
      setState(stateRef.current);
      enqueue(() => registerMerchantPush(api, role, { prompt }));
    },
    [api, enqueue, role],
  );

  useEffect(() => {
    if (!shopId) return;
    register(true);

    const rotation = listenForTokenRotation((next) => {
      enqueue(async () => {
        // Only a replacement of a stored token; the first one is `register`'s job.
        if (!tokenRef.current || tokenRef.current === next) return null;
        return submitMerchantToken(api, next);
      });
    });
    const appState = AppState.addEventListener('change', (next) => {
      const now = stateRef.current;
      if (next !== 'active' || now.status !== 'done' || now.ok) return;
      if (RETRYABLE.includes(now.reason)) register(false);
    });
    return () => {
      runRef.current += 1;
      rotation?.remove();
      appState.remove();
    };
  }, [api, enqueue, register, shopId]);

  const retry = useCallback((): void => {
    if (shopId) register(true);
  }, [register, shopId]);

  const unregister = useCallback(async (): Promise<void> => {
    runRef.current += 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      queueRef.current,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, LOGOUT_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    const token = tokenRef.current;
    tokenRef.current = null;
    if (token) await api.unregisterMerchantFcmToken(token).catch(() => false);
  }, [api]);

  return { state, retry, unregister };
}
