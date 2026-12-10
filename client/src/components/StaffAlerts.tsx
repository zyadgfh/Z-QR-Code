import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { ensureAudio, playAlertIfEnabled } from '../lib/sound';
import { toast } from '../lib/toast';
import { AnimIcon, AnimatedCheck, Btn, Err, Modal, Segmented, Textarea } from './ui';
import { visibleInterval } from '../lib/visiblePoll';
import { pollMs, useLiveRef, useShopSignal } from '../lib/signal';

export type StaffAlertItem = {
  id: string;
  kind: 'pickup_call' | 'barista_note';
  target: 'owner' | 'cashier' | 'both';
  target_roles: string[];
  order_id: string | null;
  order_short: string | null;
  table_number: number | null;
  service: string | null;
  branch_name: string | null;
  message: string;
  sender_name: string;
  sender_role: string;
  ring_count: number;
  created_at: number;
  updated_at: number;
};

/**
 * بانر التنبيهات الحية لفريق العمل:
 * 1) جرس الباريستا لاستلام الطلبات الجاهزة (يظهر للويتر والكاشير والمدير مع صوت تنبيه متكرر).
 * 2) رسائل وتنبيهات الباريستا النصية للمدير أو الكاشير بخصوص ما يحتاج تعديلًا أو متابعة.
 */
export function StaffAlertsBanner({ onOrderUpdated }: { onOrderUpdated?: () => void } = {}) {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [alerts, setAlerts] = useState<StaffAlertItem[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const seenStampsRef = useRef<Map<string, number>>(new Map());
  const initializedRef = useRef(false);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(tick);
  }, []);

  const load = useCallback(async () => {
    try {
      const list = await api<StaffAlertItem[]>('/api/shop/staff-alerts');
      let shouldBeep = false;
      const nextMap = new Map<string, number>();
      for (const item of list) {
        const prevStamp = seenStampsRef.current.get(item.id);
        const curStamp = item.updated_at || item.created_at;
        nextMap.set(item.id, curStamp);
        if (prevStamp === undefined || curStamp > prevStamp) {
          shouldBeep = true;
        }
      }
      seenStampsRef.current = nextMap;
      initializedRef.current = true;
      setAlerts(list);
      setError(null);
      if (shouldBeep && list.length > 0) {
        playAlertIfEnabled();
      }
    } catch (e: any) {
      if (!initializedRef.current) setAlerts([]);
      if (e && e.status && e.status !== 401 && e.status !== 403) {
        setError(e.message || null);
      }
    }
  }, []);

  // إشارة لحظية من Firestore؛ والاستطلاع احتياطي كل 30 ثانية لما تكون شغالة
  const stopRef = useRef<ReturnType<typeof visibleInterval> | null>(null);
  const live = useShopSignal('alerts', () => void load());
  const liveRef = useLiveRef(live, () => stopRef.current?.reschedule());

  useEffect(() => {
    load();
    const stop = visibleInterval(load, () => pollMs(liveRef.current, 5000), { hiddenMs: () => (liveRef.current ? null : 30000) });
    stopRef.current = stop;
    const onLive = () => { void load(); };
    window.addEventListener('qm-shop-changed', onLive);
    return () => {
      stop();
      stopRef.current = null;
      window.removeEventListener('qm-shop-changed', onLive);
    };
  }, [load, liveRef]);

  // تكرار النغمة الصوتية طالما هناك نداء استلام أو تنبيه معلق لم يُعتمد بعد
  useEffect(() => {
    if (!alerts || alerts.length === 0) return;
    const iv = setInterval(() => {
      playAlertIfEnabled();
    }, 4000);
    return () => clearInterval(iv);
  }, [alerts]);

  if (!alerts || (alerts.length === 0 && !error)) return null;

  const resolveAlert = async (alert: StaffAlertItem) => {
    ensureAudio();
    setBusyId(alert.id);
    setError(null);
    try {
      await api(`/api/shop/staff-alerts/${alert.id}/resolve`, { method: 'POST' });
      window.dispatchEvent(new CustomEvent('qm-orders-refresh'));
      onOrderUpdated?.();
      await load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusyId(null);
  };

  const pickupAndMarkReady = async (alert: StaffAlertItem) => {
    if (!alert.order_id) return resolveAlert(alert);
    ensureAudio();
    setBusyId(alert.id + ':ready');
    setError(null);
    try {
      await api(`/api/shop/orders/${alert.order_id}/stage`, {
        method: 'POST',
        body: { stage: 'ready' },
      });
      window.dispatchEvent(new CustomEvent('qm-orders-refresh'));
      onOrderUpdated?.();
      await load();
    } catch (e: any) {
      // إن كان الطلب قد نُقل بالفعل، نغلق التنبيه فقط
      await api(`/api/shop/staff-alerts/${alert.id}/resolve`, { method: 'POST' }).catch(() => {});
      await load();
      if (e && e.code !== 'INVALID_TRANSITION') setError(e.message);
    }
    setBusyId(null);
  };

  const pickupAlerts = alerts.filter((a) => a.kind === 'pickup_call');
  const noteAlerts = alerts.filter((a) => a.kind === 'barista_note');

  return (
    <div className="no-print mb-4 space-y-3">
      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-700">{error}</p>}

      {pickupAlerts.length > 0 && (
        <div className="rounded-[22px] border border-emerald-300 bg-emerald-50/95 p-4 shadow-apple">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-extrabold text-emerald-950">
            <AnimIcon name="bell" size={16} live className="text-emerald-700" />
            <span>{ar ? 'جرس استلام الطلبات من الباريستا' : 'Barista order pickup bell'}</span>
            <span className="rounded-full bg-emerald-700 px-2 py-0.5 text-[11px] font-black text-white">
              {pickupAlerts.length}
            </span>
          </h2>
          <div className="space-y-2">
            {pickupAlerts.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-white p-3 shadow-sm">
                <span className="animate-pulse rounded-xl bg-emerald-100 px-2.5 py-1 text-xs font-black text-emerald-900">
                  #{a.order_short || (a.order_id ? a.order_id.slice(-4) : '')}
                </span>
                <span className="rounded-xl bg-stone-100 px-2.5 py-1 text-xs font-extrabold text-stone-800">
                  {a.table_number
                    ? ar
                      ? `ترابيزة ${a.table_number}`
                      : `Table ${a.table_number}`
                    : a.service === 'delivery'
                      ? ar
                        ? 'توصيل'
                        : 'Delivery'
                      : ar
                        ? 'تيك أواي'
                        : 'Takeaway'}
                </span>
                {a.ring_count > 1 && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-black text-amber-900">
                    {ar ? `نداء ×${a.ring_count}` : `Ring ×${a.ring_count}`}
                  </span>
                )}
                <span className="min-w-0 flex-1 text-xs font-bold text-stone-700">
                  {ar ? `الطلب جاهز عند البار (${a.sender_name})` : `Ready at the bar (${a.sender_name})`}
                </span>
                <span className="text-[11px] font-bold text-stone-400">{timeAgo(lang, a.updated_at, now)}</span>
                <div className="ms-auto flex items-center gap-1.5">
                  {a.order_id && (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => pickupAndMarkReady(a)}
                      className="inline-flex items-center gap-1.5 rounded-2xl bg-emerald-700 px-3.5 py-1.5 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-50"
                    >
                      <AnimatedCheck variant="stroke" tone="white" size={14} />
                      <span>{ar ? 'تم الاستلام للتقديم' : 'Picked up'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => resolveAlert(a)}
                    className="inline-flex items-center gap-1 rounded-2xl bg-stone-100 px-3 py-1.5 text-xs font-extrabold text-stone-600 transition active:scale-95 disabled:opacity-50"
                  >
                    <span>{ar ? 'إخفاء' : 'Dismiss'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {noteAlerts.length > 0 && (
        <div className="rounded-[22px] border border-amber-300 bg-amber-50/95 p-4 shadow-apple">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-extrabold text-amber-950">
            <AnimIcon name="warning" size={16} live className="text-amber-700" />
            <span>{ar ? 'تنبيهات وملاحظات فريق التحضير' : 'Barista & kitchen alerts'}</span>
            <span className="rounded-full bg-amber-700 px-2 py-0.5 text-[11px] font-black text-white">
              {noteAlerts.length}
            </span>
          </h2>
          <div className="space-y-2">
            {noteAlerts.map((a) => (
              <div key={a.id} className="flex flex-wrap items-start gap-2.5 rounded-2xl bg-white p-3.5 shadow-sm">
                <span className="rounded-xl bg-amber-100 px-2.5 py-1 text-xs font-extrabold text-amber-900">
                  {a.sender_name}
                </span>
                <span className="rounded-xl bg-stone-100 px-2 py-1 text-[11px] font-bold text-stone-600">
                  {a.target === 'owner'
                    ? ar
                      ? 'إلى المدير'
                      : 'To Manager'
                    : a.target === 'cashier'
                      ? ar
                        ? 'إلى الكاشير'
                        : 'To Cashier'
                      : ar
                        ? 'إلى المدير والكاشير'
                        : 'To Manager & Cashier'}
                </span>
                <p className="min-w-[180px] flex-1 whitespace-pre-wrap break-words text-sm font-bold text-stone-800" dir="auto">
                  {a.message}
                </p>
                <div className="ms-auto flex items-center gap-2">
                  <span className="text-[11px] font-bold text-stone-400">{timeAgo(lang, a.created_at, now)}</span>
                  <button
                    type="button"
                    disabled={busyId === a.id}
                    onClick={() => resolveAlert(a)}
                    className="inline-flex items-center gap-1.5 rounded-2xl bg-teal-700 px-3.5 py-1.5 text-xs font-extrabold text-white transition active:scale-95 disabled:opacity-50"
                  >
                    <AnimatedCheck variant="stroke" tone="white" size={14} />
                    <span>{ar ? 'تم الاطلاع' : 'Acknowledge'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * زر ومودال للباريستا لإرسال تنبيه نصي مخصص للمدير أو الكاشير بخصوص شيء يحتاج تعديلًا أو إصلاحًا.
 */
export function BaristaReportButton({ dark = false }: { dark?: boolean }) {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<'both' | 'owner' | 'cashier'>('both');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    const clean = message.trim();
    if (clean.length < 2) return;
    ensureAudio();
    setBusy(true);
    setError(null);
    try {
      await api('/api/shop/staff-alerts', {
        method: 'POST',
        body: { target, message: clean },
      });
      setMessage('');
      setOpen(false);
      window.dispatchEvent(new CustomEvent('qm-shop-changed'));
      toast(ar ? 'تم إرسال التنبيه فورًا بالصوت' : 'Alert sent immediately');
    } catch (e: any) {
      setError(e.message || (ar ? 'تعذر إرسال التنبيه' : 'Failed to send alert'));
    }
    setBusy(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          ensureAudio();
          setError(null);
          setOpen(true);
        }}
        className={
          dark
            ? 'inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-4 py-2 text-xs font-extrabold text-amber-200 ring-1 ring-amber-400/30 transition hover:bg-amber-500/30 active:scale-95'
            : 'inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3.5 py-1.5 text-xs font-extrabold text-amber-900 shadow-sm transition hover:bg-amber-200 active:scale-95'
        }
      >
        <AnimIcon name="send" size={14} />
        <span>{ar ? 'تنبيه للمدير / الكاشير' : 'Notify Manager / Cashier'}</span>
      </button>

      <Modal
        open={open}
        onClose={() => !busy && setOpen(false)}
        title={ar ? 'إرسال تنبيه للمدير أو الكاشير' : 'Send alert to Manager or Cashier'}
      >
        <div className="space-y-3" dir={ar ? 'rtl' : 'ltr'}>
          <p className="text-xs font-semibold text-stone-500">
            {ar
              ? 'اكتب أي ملاحظة تحتاج متابعة أو تعديلًا (مثل نقص خامات، إيقاف صنف مؤقتًا، أو صيانة معدة) ليصلهم إشعار فوري بصوت تنبيه.'
              : 'Write anything that needs attention or adjustment (e.g. ingredient shortage, pausing an item, or equipment issue) to notify them immediately with sound.'}
          </p>
          <div>
            <label className="mb-1.5 block text-xs font-extrabold text-stone-600">
              {ar ? 'إرسال إلى' : 'Send to'}
            </label>
            <Segmented<'both' | 'owner' | 'cashier'>
              value={target}
              onChange={setTarget}
              options={[
                { value: 'both', label: ar ? 'المدير والكاشير' : 'Both' },
                { value: 'owner', label: ar ? 'المدير فقط' : 'Manager' },
                { value: 'cashier', label: ar ? 'الكاشير فقط' : 'Cashier' },
              ]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-extrabold text-stone-600">
              {ar ? 'نص التنبيه' : 'Alert message'}
            </label>
            <Textarea
              aria-label={ar ? 'نص التنبيه' : 'Alert message'}
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value.slice(0, 400))}
              placeholder={
                ar
                  ? 'مثال: حليب الشوفان أوشك على النفاد — يرجى إيقاف اللاتيه النباتي مؤقتًا أو توفير بديل…'
                  : 'Example: Oat milk is running out — please pause vegan latte or restock…'
              }
            />
          </div>
          {error && <Err error={error} />}
          <div className="flex items-center justify-end gap-2 pt-1">
            <Btn variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
              {ar ? 'إلغاء' : 'Cancel'}
            </Btn>
            <Btn onClick={send} disabled={busy || message.trim().length < 2}>
              <AnimIcon name="send" size={14} />
              <span>{busy ? '…' : ar ? 'إرسال التنبيه الآن' : 'Send alert now'}</span>
            </Btn>
          </div>
        </div>
      </Modal>
    </>
  );
}
