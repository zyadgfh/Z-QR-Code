import React, { act } from 'react';
import { AppState } from 'react-native';
import { createRoot } from 'test-renderer';
import * as push from '../push';
import { useMerchantPush } from '../useMerchantPush';

jest.mock('../push', () => ({
  registerMerchantPush: jest.fn(),
  submitMerchantToken: jest.fn(),
  listenForTokenRotation: jest.fn(),
}));

const mocked = jest.mocked(push);
const api = {
  signedIn: jest.fn(async () => true),
  registerMerchantFcmToken: jest.fn(async () => ({ ok: true, code: null })),
  unregisterMerchantFcmToken: jest.fn(async () => true),
};

let rotate: (token: string) => void;
let appState: (state: 'active' | 'background') => void;
let hook: ReturnType<typeof useMerchantPush>;

function Probe({ shopId, role = 'owner' }: { shopId: string | null; role?: string }): null {
  hook = useMerchantPush(api, role, shopId);
  return null;
}

async function mount(shopId: string | null) {
  const root = createRoot();
  const show = (next: string | null) => act(async () => root.render(<Probe shopId={next} />));
  await show(shopId);
  return { show, unmount: () => act(async () => root.unmount()) };
}

beforeEach(() => {
  jest.clearAllMocks();
  mocked.registerMerchantPush.mockResolvedValue({ ok: true, token: 'token-1' });
  mocked.submitMerchantToken.mockImplementation(async (_api, token) => ({ ok: true, token }));
  mocked.listenForTokenRotation.mockImplementation((listener) => {
    rotate = listener;
    return { remove: jest.fn() };
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appState = listener as typeof appState;
    return { remove: jest.fn() } as never;
  });
});

it('waits for the shop, then registers, and registers again for another shop', async () => {
  const view = await mount(null);
  expect(mocked.registerMerchantPush).not.toHaveBeenCalled();
  expect(hook.state).toEqual({ status: 'waiting' });

  await view.show('shop_a');
  expect(mocked.registerMerchantPush).toHaveBeenCalledTimes(1);
  expect(hook.state).toEqual({ status: 'done', ok: true, token: 'token-1' });

  await view.show('shop_b');
  expect(mocked.registerMerchantPush).toHaveBeenCalledTimes(2);
});

it('never overlaps two registrations, so the last shop wins', async () => {
  let finishFirst!: (result: push.PushResult) => void;
  mocked.registerMerchantPush.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)));
  const view = await mount('shop_a');
  await view.show('shop_b');
  expect(mocked.registerMerchantPush).toHaveBeenCalledTimes(1);
  await act(async () => finishFirst({ ok: true, token: 'token-1' }));
  expect(mocked.registerMerchantPush).toHaveBeenCalledTimes(2);
});

it('stores a rotated token and ignores the event of the token it already has', async () => {
  await mount('shop_a');
  await act(async () => rotate('token-1'));
  expect(mocked.submitMerchantToken).not.toHaveBeenCalled();
  await act(async () => rotate('token-2'));
  expect(mocked.submitMerchantToken).toHaveBeenCalledWith(api, 'token-2');

  await act(async () => hook.unregister());
  expect(api.unregisterMerchantFcmToken).toHaveBeenCalledWith('token-2');
});

it('retries a fixable failure on return to the app without prompting again', async () => {
  mocked.registerMerchantPush.mockResolvedValueOnce({ ok: false, reason: 'permission_denied' });
  await mount('shop_a');
  expect(hook.state).toMatchObject({ ok: false, reason: 'permission_denied' });
  await act(async () => appState('active'));
  expect(mocked.registerMerchantPush).toHaveBeenLastCalledWith(api, 'owner', { prompt: false });
  expect(hook.state).toMatchObject({ ok: true });

  await act(async () => appState('active'));
  expect(mocked.registerMerchantPush).toHaveBeenCalledTimes(2);
});

it('does not retry what only a new build can fix', async () => {
  mocked.registerMerchantPush.mockResolvedValueOnce({ ok: false, reason: 'not_configured' });
  await mount('shop_a');
  await act(async () => appState('active'));
  expect(mocked.registerMerchantPush).toHaveBeenCalledTimes(1);
});

it('removes a token whose registration was still running at logout', async () => {
  let finish!: (result: push.PushResult) => void;
  mocked.registerMerchantPush.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  await mount('shop_a');
  await act(async () => {
    const leaving = hook.unregister();
    finish({ ok: true, token: 'late-token' });
    await leaving;
  });
  expect(api.unregisterMerchantFcmToken).toHaveBeenCalledWith('late-token');
});
