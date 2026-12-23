/**
 * Where a tapped notification leads. Pure, so the rules are testable without a
 * device: the server's `data` keys in, a screen out.
 *
 * Senders: `server/services/merchantNotifications.js` (orders, subscription
 * notices) and `server/services/platformNotifications.js` (platform admin).
 */
import { asObject, str } from '../api/types';

export type AdminPushTab = 'overview' | 'signups' | 'payments';

export type PushTarget =
  | { kind: 'order'; orderId: string; shopId: string | null }
  | { kind: 'shop'; shopId: string | null }
  | { kind: 'platform'; tab: AdminPushTab };

/** What the merchant shell needs to act on a tap. `id` makes each tap distinct. */
export interface MerchantPushParam {
  id: string;
  orderId: string | null;
  shopId: string | null;
}

export interface PushSession {
  signedIn: boolean;
  role: string;
  mustChangePassword: boolean;
}

export type PushRoute =
  | { screen: 'MerchantLogin'; params: { initialRole: 'merchant' | 'platform_admin'; lockRole: boolean } }
  | { screen: 'ForceChangePassword' }
  | { screen: 'MerchantShell'; params: { role: string; push: MerchantPushParam } }
  | { screen: 'PlatformAdminShell'; params: { tab: AdminPushTab; pushId: string } };

export function parsePushTarget(raw: unknown): PushTarget | null {
  const data = asObject(raw);
  const type = str(data.type);
  const shopId = str(data.shop_id) || null;
  const orderId = str(data.order_id);
  if (type === 'order_new' || type === 'order_cancelled') {
    return orderId ? { kind: 'order', orderId, shopId } : { kind: 'shop', shopId };
  }
  if (type === 'subscription') return { kind: 'shop', shopId };
  if (type.startsWith('signup_')) return { kind: 'platform', tab: 'signups' };
  if (type.startsWith('payment_')) return { kind: 'platform', tab: 'payments' };
  if (type.startsWith('ops_')) return { kind: 'platform', tab: 'overview' };
  return null;
}

/**
 * A tap never bypasses the gates of the normal entry: no session goes to the
 * login, a temporary password goes to the change screen, and a session of the
 * other kind (merchant against platform admin) opens nothing.
 */
export function planPushRoute(
  target: PushTarget,
  session: PushSession,
  pushId: string,
  adminEdition: boolean,
): PushRoute | null {
  const forPlatform = target.kind === 'platform';
  if (adminEdition && !forPlatform) return null;
  if (!session.signedIn) {
    return {
      screen: 'MerchantLogin',
      params: { initialRole: forPlatform ? 'platform_admin' : 'merchant', lockRole: adminEdition },
    };
  }
  if ((session.role === 'platform_admin') !== forPlatform) return null;
  if (session.mustChangePassword) return { screen: 'ForceChangePassword' };
  if (target.kind === 'platform') {
    return { screen: 'PlatformAdminShell', params: { tab: target.tab, pushId } };
  }
  return {
    screen: 'MerchantShell',
    params: {
      role: session.role,
      push: {
        id: pushId,
        orderId: target.kind === 'order' ? target.orderId : null,
        shopId: target.shopId,
      },
    },
  };
}
