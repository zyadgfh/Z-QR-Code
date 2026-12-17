import { api } from './api';
import { deviceId } from './clientSession';

/**
 * كود الجلسة للزبون (طلب المالك 2026-12-07):
 * - أول فتح للمنيو: جلسة جديدة وكود ٦ أرقام، محفوظ على الجهاز.
 * - كود كل ترابيزة بيعرض طلباتها بس، حتى لو الكاشير جمع حسابها مع ترابيزات تانية.
 * - الكود يفتح نفس الجلسة على أي جهاز للزبون نفسه، ويموت بعد المحاسبة.
 */

export type SessionStart = { session: GuestSession | null; fresh: boolean; needsCode?: boolean; table_number?: string | null };

export type GuestSession = {
  id: string;
  code: string;
  status: 'open' | 'closed';
  guest_name: string | null;
  table_number: string | null;
  branch_id?: string | null;
  created_at: number;
  closed_at: number | null;
  order_ids: string[];
  orders?: unknown[];
};

const key = (slug: string) => `qm-session:${slug}`;
const seenKey = (slug: string, id: string) => `qm-session-seen:${slug}:${id}`;

export function readSessionId(slug: string): string | null {
  try {
    return localStorage.getItem(key(slug));
  } catch {
    return null;
  }
}

export function saveSessionId(slug: string, id: string) {
  try {
    localStorage.setItem(key(slug), id);
  } catch {
    /* وضع التصفح الخاص */
  }
}

export function clearSessionId(slug: string) {
  try {
    localStorage.removeItem(key(slug));
  } catch {
    /* ignore */
  }
}

/** هل عرضنا الكود للزبون على الجهاز ده؟ (مرة واحدة لكل جلسة) */
export function wasCodeShown(slug: string, id: string): boolean {
  try {
    return localStorage.getItem(seenKey(slug, id)) === '1';
  } catch {
    return true;
  }
}

export function markCodeShown(slug: string, id: string) {
  try {
    localStorage.setItem(seenKey(slug, id), '1');
  } catch {
    /* ignore */
  }
}

/** استرجاع الجلسة المحفوظة على الجهاز */
export async function fetchSession(slug: string, id: string): Promise<GuestSession | null> {
  try {
    return await api<GuestSession>(`/api/public/sessions/${encodeURIComponent(id)}?slug=${encodeURIComponent(slug)}`, { clientToken: deviceId() });
  } catch {
    return null;
  }
}

/**
 * ضمان وجود جلسة للجهاز: يرجّع المحفوظة لو مفتوحة، وإلا ينشئ واحدة جديدة.
 * `fresh` = true لما الجلسة تكون جديدة فعلًا (نعرض الكود).
 */
export async function ensureSession(
  slug: string,
  meta: { name?: string; phone?: string; table?: string; branchId?: string } = {},
): Promise<SessionStart> {
  const existingId = readSessionId(slug);
  if (existingId) {
    const existing = await fetchSession(slug, existingId);
    if (existing && existing.status === 'open' && (existing.table_number || '') === (meta.table || '')
      && (existing.branch_id || '') === (meta.branchId || '')) return { session: existing, fresh: false };
    clearSessionId(slug);
  }
  try {
    const created = await api<GuestSession & { requires_code?: boolean; table_number?: string | null }>(
      `/api/public/shops/${encodeURIComponent(slug)}/sessions`,
      {
        method: 'POST',
        body: { name: meta.name || undefined, phone: meta.phone || undefined, table: meta.table || undefined, branch_id: meta.branchId || undefined },
        clientToken: deviceId(),
      },
    );
    // ترابيزة عليها جلسة مفتوحة: مفيش جلسة جديدة — الزبون يدخل كود الجلسة القائمة
    if ((created as any).requires_code) {
      return { session: null, fresh: false, needsCode: true, table_number: (created as any).table_number || null };
    }
    saveSessionId(slug, created.id);
    return { session: created, fresh: true };
  } catch {
    return { session: null, fresh: false };
  }
}

/** الرجوع بكود الزبون نفسه من أي جهاز */
export async function openWithCode(slug: string, code: string): Promise<GuestSession> {
  const digits = String(code || '').replace(/\D/g, '').slice(0, 6);
  const session = await api<GuestSession>(`/api/public/shops/${encodeURIComponent(slug)}/sessions/open`, {
    method: 'POST',
    body: { code: digits },
    clientToken: deviceId(),
  });
  saveSessionId(slug, session.id);
  return session;
}

/** ربط الطلب بالجلسة — كل طلب على جلسة واحدة وفاتورة واحدة */
export async function attachOrderToSession(slug: string, orderId: string): Promise<void> {
  const id = readSessionId(slug);
  if (!id || !orderId) return;
  try {
    await api(`/api/public/sessions/${encodeURIComponent(id)}/orders?slug=${encodeURIComponent(slug)}`, {
      method: 'POST',
      body: { order_id: orderId },
      clientToken: deviceId(),
    });
  } catch {
    /* الربط لا يُسقط الطلب */
  }
}

export async function closeSession(slug: string): Promise<void> {
  const id = readSessionId(slug);
  if (!id) return;
  try {
    await api(`/api/public/sessions/${encodeURIComponent(id)}/close?slug=${encodeURIComponent(slug)}`, {
      method: 'POST',
      body: { reason: 'left' },
      clientToken: deviceId(),
    });
  } catch {
    /* ignore */
  }
  clearSessionId(slug);
}
