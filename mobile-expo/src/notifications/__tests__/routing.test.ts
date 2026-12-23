import { openPush } from '../openPush';
import { parsePushTarget, planPushRoute, type PushSession } from '../routing';

const owner: PushSession = { signedIn: true, role: 'owner', mustChangePassword: false };
const admin: PushSession = { signedIn: true, role: 'platform_admin', mustChangePassword: false };
const orderData = { type: 'order_new', shop_id: 'shop_a', order_id: 'o1' };

describe('parsePushTarget', () => {
  it('reads every type the server sends', () => {
    expect(parsePushTarget(orderData)).toEqual({ kind: 'order', orderId: 'o1', shopId: 'shop_a' });
    expect(parsePushTarget({ ...orderData, type: 'order_cancelled' })?.kind).toBe('order');
    expect(parsePushTarget({ type: 'subscription', shop_id: 'shop_a' })).toEqual({ kind: 'shop', shopId: 'shop_a' });
    expect(parsePushTarget({ type: 'signup_created' })).toEqual({ kind: 'platform', tab: 'signups' });
    expect(parsePushTarget({ type: 'payment_created' })).toEqual({ kind: 'platform', tab: 'payments' });
    expect(parsePushTarget({ type: 'ops_daily' })).toEqual({ kind: 'platform', tab: 'overview' });
  });

  it('ignores anything else', () => {
    for (const data of [undefined, null, 'order_new', {}, { type: 'unknown' }]) {
      expect(parsePushTarget(data)).toBeNull();
    }
  });
});

describe('planPushRoute', () => {
  const order = parsePushTarget(orderData)!;

  it('opens the order for a signed-in owner', () => {
    expect(planPushRoute(order, owner, 'n1', false)).toEqual({
      screen: 'MerchantShell',
      params: { role: 'owner', push: { id: 'n1', orderId: 'o1', shopId: 'shop_a' } },
    });
  });

  it('keeps the login and temporary-password gates', () => {
    expect(planPushRoute(order, { ...owner, signedIn: false }, 'n1', false)?.screen).toBe('MerchantLogin');
    expect(planPushRoute(order, { ...owner, mustChangePassword: true }, 'n1', false)?.screen).toBe('ForceChangePassword');
  });

  it('never opens a shell for a session of the other kind', () => {
    expect(planPushRoute(order, admin, 'n1', false)).toBeNull();
    expect(planPushRoute({ kind: 'platform', tab: 'signups' }, owner, 'n1', false)).toBeNull();
    expect(planPushRoute(order, admin, 'n1', true)).toBeNull();
  });
});

describe('openPush', () => {
  const api = (session: PushSession) => ({
    signedIn: async () => session.signedIn,
    readRole: async () => session.role,
    fetchMustChangePassword: async () => session.mustChangePassword,
  });
  const navigator = (...names: string[]) => ({
    navigate: jest.fn(),
    reset: jest.fn(),
    getRootState: jest.fn(() => ({ routes: names.map((name) => ({ name })) })),
  });

  it('returns to an open merchant shell instead of stacking another', async () => {
    const nav = navigator('Home');
    await openPush(api(owner), nav as never, orderData, 'n1', false);
    expect(nav.navigate).toHaveBeenCalledWith(
      'MerchantShell',
      { role: 'owner', push: { id: 'n1', orderId: 'o1', shopId: 'shop_a' } },
      { pop: true },
    );
  });

  it('does not leave the login under the admin shell in the admin edition', async () => {
    const cold = navigator('MerchantLogin');
    await openPush(api(admin), cold as never, { type: 'signup_created' }, 'n1', true);
    expect(cold.reset).toHaveBeenCalledWith({
      index: 0,
      routes: [{ name: 'PlatformAdminShell', params: { tab: 'signups', pushId: 'n1' } }],
    });
    const open = navigator('PlatformAdminShell');
    await openPush(api(admin), open as never, { type: 'signup_created' }, 'n2', true);
    expect(open.reset).not.toHaveBeenCalled();
    expect(open.navigate).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an unknown notification', async () => {
    const nav = navigator('Home');
    await openPush(api(owner), nav as never, { type: 'marketing' }, 'n1', false);
    expect(nav.navigate).not.toHaveBeenCalled();
  });
});
