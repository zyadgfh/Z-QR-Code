import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../stores/auth';
import { API_BASE } from '../lib/api';
import { visibleInterval } from '../lib/visiblePoll';

export type OrderItem = {
  item_id: string;
  name: string;
  name_en: string | null;
  qty: number;
  unit_price: number;
  options: { group_name: string; option_name: string; price_delta: number }[];
  line_total: number;
};

export type TelegramNoticeStatus = 'sent' | 'failed' | 'not_linked' | 'no_phone' | 'not_configured';
/** آخر إشعار أُرسل للزبون عن الطلب: Telegram تلقائيًا + رسالة واتساب جاهزة */
export type CustomerNotice = { kind: 'accepted' | 'ready' | 'cancelled'; text: string; whatsapp_url: string; telegram: TelegramNoticeStatus; at?: number };

export type Order = {
  id: string;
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
  status: 'pending' | 'preparing' | 'ready' | 'done' | 'cancelled';
  cancel_reason?: string | null;
  customer_notice?: CustomerNotice | null;
  eta_minutes: number | null;
  created_at: number;
  accepted_at: number | null;
  pickup_called_at?: number | null;
  pickup_called_by?: string | null;
  pickup_call_count?: number;
  items: OrderItem[];
};

const POLL_MS = 4000;
/** التبويب مخفي والبث مقطوع: استطلاع أبطأ يكفي لتنبيه الطلبات الجديدة صوتيًا */
const HIDDEN_FALLBACK_MS = 15000;
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 30000;

/**
 * طلبات المحل لحظيًا (F-01): بث SSE كإشارة تحديث + استقصاء رخيص بـ ETag
 * (304 بلا جسم) كقناة احتياطية دائمة — يعمل في Vercel وRender معًا.
 */
export function useOrdersLive() {
  const token = useAuth((s) => s.token);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [live, setLive] = useState(false);
  const etag = useRef<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(async () => {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await fetch(`${API_BASE}/api/shop/orders`, {
        headers: {
          authorization: `Bearer ${token}`,
          ...(etag.current ? { 'if-none-match': etag.current } : {}),
        },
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
    }
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let mounted = true;
    load();

    // البث اللحظي عبر fetch streaming حتى لا يظهر التوكن في عنوان URL أو السجلات.
    // BUG-06: Vercel يقطع الدالة كل ≤60 ث — نعيد الاتصال بتراجع أسي، و live=false أثناء الانقطاع.
    const liveRef = { current: false };
    let stopPoll: ReturnType<typeof visibleInterval> | null = null;
    const markLive = (v: boolean) => {
      const changed = liveRef.current !== v;
      liveRef.current = v;
      if (mounted) setLive(v);
      if (changed) stopPoll?.reschedule();
    };
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let backoff = RECONNECT_MIN_MS;
    const stream = async () => {
      let connectedAt = 0;
      try {
        const res = await fetch(`${API_BASE}/api/shop/orders/stream`, {
          headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (res.status === 401 || res.status === 403) {
          markLive(false);
          return; // جلسة منتهية: لا إعادة محاولة (الاستطلاع سيكشف الخروج)
        }
        if (!res.ok || !res.body) throw new Error('فشل اتصال الطلبات اللحظي');
        connectedAt = Date.now();
        markLive(true);
        // ما فات أثناء الانقطاع
        if (backoff > RECONNECT_MIN_MS) void load();

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (mounted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split(/\n\n/);
          buffer = events.pop() || '';
          for (const event of events) {
            if (event.split(/\r?\n/).some((line) => line === 'data: changed')) {
              window.dispatchEvent(new CustomEvent('qm-shop-changed'));
              await load();
            }
          }
        }
      } catch {
        /* انقطاع شبكة أو إيقاف الدالة — نعيد المحاولة أدناه */
      }
      if (!mounted || controller.signal.aborted) return;
      markLive(false);
      // اتصال عاش طويلًا (انتهاء مهلة الدالة الطبيعي) يعيد الاتصال سريعًا؛ الفشل المتكرر يتباطأ حتى 30 ث
      backoff = connectedAt && Date.now() - connectedAt > 20000 ? RECONNECT_MIN_MS : Math.min(backoff * 2, RECONNECT_MAX_MS);
      retryTimer = setTimeout(() => void stream(), backoff);
    };
    void stream();
    // قناة احتياطية رخيصة (ETag → 304 غالبًا) — PERF-04: متوقفة في التبويب المخفي ما دام البث حيًا
    stopPoll = visibleInterval(load, POLL_MS, { hiddenMs: () => (liveRef.current ? null : HIDDEN_FALLBACK_MS) });
    const onRefresh = () => {
      etag.current = null;
      void load();
    };
    window.addEventListener('qm-orders-refresh', onRefresh);
    return () => {
      mounted = false;
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
      stopPoll?.();
      window.removeEventListener('qm-orders-refresh', onRefresh);
    };
  }, [token, load]);

  return { orders, error, load, live };
}
