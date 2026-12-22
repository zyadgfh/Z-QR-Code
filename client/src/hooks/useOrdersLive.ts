import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../stores/auth';
import { API_BASE, authHeaders} from '../lib/api';
import { visibleInterval } from '../lib/visiblePoll';
import { pollMs, useLiveRef, useShopSignal } from '../lib/signal';

/** حالة السطر الواحد داخل الطلب — بتتحرك للأمام فقط، والمسلَّم/الملغي نهائي */
export type LineStatus = 'pending' | 'preparing' | 'ready' | 'served' | 'voided';

export type OrderItem = {
  item_id: string;
  name: string;
  name_en: string | null;
  qty: number;
  unit_price: number;
  note?: string | null;
  options: { group_name: string; option_name: string; price_delta: number }[];
  line_total: number;
  /** محطة التحضير اللي الصنف بيتحضر فيها (مطبخ/بار/محطة المحل) */
  station?: string | null;
  status?: LineStatus;
  served_at?: number | null;
  voided_at?: number | null;
  voided_by?: string | null;
  voided_reason?: string | null;
};

export type TelegramNoticeStatus = 'sent' | 'failed' | 'not_linked' | 'no_phone' | 'not_configured';
/** آخر إشعار أُرسل للزبون عن الطلب: Telegram تلقائيًا + رسالة واتساب جاهزة */
export type CustomerNotice = { kind: 'accepted' | 'ready' | 'cancelled'; text: string; whatsapp_url: string; telegram: TelegramNoticeStatus; at?: number };

export type Order = {
  id: string;
  /** الرقم اليومي لكل فرع — بيتصفّر كل يوم، وهو اللي بيتطبع على التذكرة */
  order_no?: number | null;
  order_day?: string | null;
  table_number: number | null;
  service?: 'dine_in' | 'takeaway' | 'delivery' | 'pos';
  source?: 'qr' | 'pos';
  payment_method?: 'cash' | 'card' | 'instapay' | 'wallet' | 'unpaid';
  payment_status?: 'paid' | 'unpaid' | 'refunded';
  branch_name?: string | null;
  loyalty_points_used?: number;
  loyalty_discount?: number;
  points_earned?: number;
  customer_phone?: string | null;
  note: string;
  total: number;
  subtotal?: number;
  discount_code?: string | null;
  discount_amount?: number;
  delivery_fee?: number;
  tax_percent?: number;
  tax_total?: number;
  tip?: number;
  status: 'scheduled' | 'pending' | 'preparing' | 'ready' | 'done' | 'cancelled';
  /** وقت الطلب المجدول (ms) — الطلب ما بيظهرش للمطبخ قبل وقته */
  scheduled_for?: number | null;
  /** طلب مجدول فات وقته: عدد الدقايق اللي عدّت بعد فترة السماح */
  late?: boolean;
  late_minutes?: number;
  cancel_reason?: string | null;
  customer_notice?: CustomerNotice | null;
  eta_minutes: number | null;
  created_at: number;
  accepted_at: number | null;
  pickup_called_at?: number | null;
  pickup_called_by?: string | null;
  pickup_call_count?: number;
  items: OrderItem[];
  /** عدد مرات تعديل الطلب بعد إرساله (كل تعديل مسجَّل باسم صاحبه) */
  edit_count?: number;
};

const POLL_MS = 4000;
/** التبويب مخفي والإشارة مش شغالة: استطلاع أبطأ يكفي لتنبيه الطلبات الجديدة صوتيًا */
const HIDDEN_FALLBACK_MS = 15000;

/**
 * طلبات المحل لحظيًا: إشارة Firestore مباشرة (signals/<hmac>) بتقول "فيه جديد"، فنجيب الطلبات
 * بـ ETag (304 من غير جسم لو مفيش تغيير). والإشارة شغالة، الاستطلاع بيبقى احتياطي كل 30 ثانية بس،
 * وبيقف خالص في التبويب المخفي لأن الإشارة نفسها بتفضل تسمع. لو الإشارة مش متاحة نرجع للاستطلاع العادي.
 */
export function useOrdersLive() {
  const session = useAuth((s) => s.session);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const etag = useRef<string | null>(null);
  const inFlight = useRef(false);
  const again = useRef(false);
  const stopPoll = useRef<ReturnType<typeof visibleInterval> | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    // تغيير وصل والطلب لسه شغال: نعيد التحميل بعده عشان مانفوّتش حاجة
    if (inFlight.current) {
      again.current = true;
      return;
    }
    inFlight.current = true;
    try {
      const res = await fetch(`${API_BASE}/api/shop/orders`, {
        credentials: 'include',
        headers: authHeaders(etag.current ? { 'if-none-match': etag.current } : undefined),
      });
      if (res.status === 304) {
        setError(null);
        return;
      }
      if (!res.ok) throw new Error('فشل تحميل الطلبات');
      etag.current = res.headers.get('etag');
      setOrders((await res.json()) as Order[]);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      inFlight.current = false;
      if (again.current) {
        again.current = false;
        void load();
      }
    }
  }, [session]);

  const live = useShopSignal('orders', () => void load());
  const liveRef = useLiveRef(live, () => {
    stopPoll.current?.reschedule();
    // الإشارة رجعت بعد انقطاع: نجيب اللي فات
    if (live) void load();
  });

  useEffect(() => {
    if (!session) return;
    load();
    const stop = visibleInterval(load, () => pollMs(liveRef.current, POLL_MS), {
      hiddenMs: () => (liveRef.current ? null : HIDDEN_FALLBACK_MS),
    });
    stopPoll.current = stop;
    const onRefresh = () => {
      etag.current = null;
      void load();
    };
    window.addEventListener('qm-orders-refresh', onRefresh);
    return () => {
      stop();
      stopPoll.current = null;
      window.removeEventListener('qm-orders-refresh', onRefresh);
    };
  }, [session, load, liveRef]);

  return { orders, error, load, live };
}
