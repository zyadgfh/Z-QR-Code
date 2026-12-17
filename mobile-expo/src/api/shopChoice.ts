/**
 * Shop selection for a signed-in merchant (tenant isolation).
 *
 * The server resolves the shop from the `x-shop-id` header, and refuses an
 * ambiguous request with `400 SHOP_REQUIRED` when the account has more than one
 * active membership. This module owns the client half of that contract:
 *
 * - only *active* memberships count, exactly like `server/lib/shopContext.js`
 * - a saved choice survives a restart as long as it is still an active membership
 * - an account with a single shop never needs a header, so it never sees a picker
 * - an account with several shops must choose once, explicitly
 *
 * It is deliberately pure so the rules are testable without React or a device.
 */
import { asArray, asObject, str } from './types';

export interface ShopMembership {
  shop_id: string;
  role: string;
  active: boolean;
  branch_id: string | null;
  display_name: string | null;
  shop: { id: string; slug: string; name: string; currency: string } | null;
}

/** `/api/auth/me` membership -> the fields the picker and the header need. */
export function mapMembership(raw: unknown): ShopMembership | null {
  const m = asObject(raw);
  const shopId = str(m.shop_id);
  if (!shopId) return null;
  const shop = asObject(m.shop);
  const shopName = str(shop.name);
  return {
    shop_id: shopId,
    role: str(m.role, 'staff'),
    // the server already folds a disabled user into the membership flag
    active: m.active !== false,
    branch_id: str(m.branch_id) || null,
    display_name: str(m.display_name) || null,
    shop: shopName
      ? {
          id: str(shop.id, shopId),
          slug: str(shop.slug),
          name: shopName,
          currency: str(shop.currency, 'EGP'),
        }
      : null,
  };
}

/** Memberships that can actually be opened. A suspended one opens nothing. */
export function activeMemberships(list: readonly ShopMembership[]): ShopMembership[] {
  return list.filter((m) => m && m.active !== false && Boolean(m.shop_id));
}

/**
 * The shop this device should act on:
 * the saved choice when it is still an active membership, otherwise the only
 * membership, otherwise nothing (which means "ask the user").
 */
export function resolveShopChoice(
  list: readonly ShopMembership[],
  saved: string | null,
): string | null {
  const active = activeMemberships(list);
  if (!active.length) return null;
  if (saved && active.some((m) => m.shop_id === saved)) return saved;
  return active.length === 1 ? (active[0]?.shop_id ?? null) : null;
}

/** A picker is needed only when there is a real choice to make. */
export function needsShopPicker(list: readonly ShopMembership[], shopId: string | null): boolean {
  return !shopId && activeMemberships(list).length > 1;
}

/** The membership behind the current shop, for the header label. */
export function membershipFor(
  list: readonly ShopMembership[],
  shopId: string | null,
): ShopMembership | undefined {
  if (!shopId) return undefined;
  return activeMemberships(list).find((m) => m.shop_id === shopId);
}
