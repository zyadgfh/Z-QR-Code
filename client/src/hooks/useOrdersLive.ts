import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../stores/auth';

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
      const res = await fetch('/api/shop/orders', {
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
    const stream = async () => {
      try {
        const res = await fetch('/api/shop/orders/stream', {
          headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error('فشل اتصال الطلبات اللحظي');
        if (mounted) setLive(true);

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
        if (!controller.signal.aborted && mounted) setLive(false);
      }
    };
    stream();
    // قناة احتياطية رخيصة (ETag → 304 غالبًا)
    const poll = setInterval(load, POLL_MS);
    const onRefresh = () => {
      etag.current = null;
      void load();
    };
    window.addEventListener('qm-orders-refresh', onRefresh);
    return () => {
      mounted = false;
      controller.abort();
      clearInterval(poll);
      window.removeEventListener('qm-orders-refresh', onRefresh);
    };
  }, [token, load]);

  return { orders, error, load, live };
}
