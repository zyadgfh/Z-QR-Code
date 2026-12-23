import { useEffect, useMemo, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api, API_BASE, authHeaders} from '../../lib/api';
import { dashT, timeAgo, money } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { alertBeep, ensureAudio, isSoundEnabled, playAlertIfEnabled, setSoundEnabled } from '../../lib/sound';
import { toast } from '../../lib/toast';
import {
  AnimIcon,
  AnimatedCheck,
  AnimatedStar,
  Btn,
  Chip,
  Err,
  Input,
  Label,
  LiquidSegmented,
  LivePulseDot,
  Modal,
  RollingNumber,
  Skeleton,
  SocialBrandIcon,
} from '../../components/ui';
import { staggerCards } from '../../lib/anim';
import { useOrdersLive, type Order, type CustomerNotice, type TelegramNoticeStatus } from '../../hooks/useOrdersLive';
import { enablePush, disablePush } from '../../lib/push';
import { useAuth, type StaffRole, currentMembership} from '../../stores/auth';
import ChatSessions from '../../components/ChatSessions';
import WaiterCalls from '../../components/WaiterCalls';
import { BaristaReportButton } from '../../components/StaffAlerts';

export type { Order };
export type { OrderItem } from '../../hooks/useOrdersLive';

export default function DashOrders() {
  const { mem } = useOutletContext<{ mem: { role: StaffRole } }>();
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';

  const isBarista = mem.role === 'barista';
  const canAccept = mem.role === 'owner' || mem.role === 'cashier' || mem.role === 'staff';
  const canCallPickup = mem.role === 'barista' || mem.role === 'owner' || mem.role === 'staff' || mem.role === 'cashier';
  const canSetReady = mem.role !== 'waiter';
  const canDeliver = !isBarista;

  const { orders, error, load, live } = useOrdersLive();
  const [now, setNow] = useState(Date.now());
  const [accepting, setAccepting] = useState<Order | null>(null);
  const [cancelling, setCancelling] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelResult, setCancelResult] = useState<{ order: Order; notice: CustomerNotice } | null>(null);
  const [eta, setEta] = useState(15);
  const [defaultEta, setDefaultEta] = useState(15);
  const [statusFilter, setStatusFilter] = useState<'all' | Order['status']>('all');
  // تعديل طلب بعد إرساله: كل ضغطة عملية واحدة على الخادم، والفلوس بتترجع محسوبة منه
  const [editing, setEditing] = useState<Order | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [menuItems, setMenuItems] = useState<{ id: string; name: string; name_en: string | null; price: number }[]>([]);
  const [addItemId, setAddItemId] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef<number | null>(null);
  const lastMM = useRef<{ revert: () => void } | null>(null);
  const [pushOn, setPushOn] = useState(() => localStorage.getItem('qm-push') === '1');
  const [pushError, setPushError] = useState<string | null>(null);

  // الصوت: مفعل افتراضيًا ويفتح تلقائيًا مع أول لمسة
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());
  useEffect(() => {
    const sync = () => setSoundOn(isSoundEnabled());
    window.addEventListener('qm-sound-changed', sync);
    return () => window.removeEventListener('qm-sound-changed', sync);
  }, []);

  const pendingCount = useMemo(() => orders?.filter((o) => o.status === 'pending').length ?? 0, [orders]);
  // ملاحظة الإيصال (الطور 5) — فشل الجلب (صلاحية) يعني طباعة بلا ختامية
  const [receiptNote, setReceiptNote] = useState('');
  useEffect(() => {
    api<any>('/api/shop/settings')
      .then((st) => { setReceiptNote(String(st.receipt_note || '')); if (Number.isFinite(Number(st.default_eta_minutes))) setDefaultEta(Number(st.default_eta_minutes)); })
      .catch(() => {});
  }, []);
  const shopName = useAuth((s) => currentMembership(s.me, s.shopId)?.shop.name) || '';
  // توقيت المحل: وقت الطلب المجدول بيتعرض بتوقيته، مش بتوقيت جهاز الكاشير
  const shopTimezone = useAuth((s) => (currentMembership(s.me, s.shopId)?.shop as { timezone?: string })?.timezone) || undefined;
  const currency = useAuth((s) => currentMembership(s.me, s.shopId)?.shop.currency) || 'EGP';
  const seenStatesRef = useRef<Set<string> | null>(null);

  // دخول متدرج للبطاقات عند أول تحميل وكل وصول دفعة طلبات جديدة
  useEffect(() => {
    if (orders && orders.length && orders.length !== lastCount.current) {
      lastCount.current = orders.length;
      lastMM.current?.revert();
      lastMM.current = staggerCards(listRef.current);
    }
  }, [orders]);
  useEffect(() => () => lastMM.current?.revert(), []);

  // عدّاد الوقت لأعمار الطلبات
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(tick);
  }, []);

  // تنبيه صوتي فوري لكل انتقال مهم حسب دور الموظف (طلب جديد / دخول للتحضير / جاهز للتسليم)
  useEffect(() => {
    if (!orders) return;
    const nextSet = new Set<string>();
    let shouldChime = false;
    for (const o of orders) {
      const key = `${o.id}:${o.status}`;
      nextSet.add(key);
      if (seenStatesRef.current && !seenStatesRef.current.has(key)) {
        if (o.status === 'pending' && canAccept) shouldChime = true;
        if (o.status === 'preparing' && (isBarista || mem.role === 'owner')) shouldChime = true;
        if (o.status === 'ready' && (mem.role === 'waiter' || mem.role === 'cashier' || mem.role === 'owner' || mem.role === 'staff')) {
          shouldChime = true;
        }
      }
    }
    seenStatesRef.current = nextSet;
    if (shouldChime) playAlertIfEnabled();
  }, [orders, canAccept, isBarista, mem.role]);

  // صفير متكرر ما دام هناك طلبات جديدة تنتظر القبول
  useEffect(() => {
    if (!soundOn || !canAccept || pendingCount === 0) return;
    playAlertIfEnabled();
    const iv = setInterval(playAlertIfEnabled, 3500);
    return () => clearInterval(iv);
  }, [soundOn, canAccept, pendingCount]);

  const toggleSound = () => {
    ensureAudio();
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) setTimeout(alertBeep, 120);
  };

  // تنبيهات المتصفح (NOTIF-01): تظهر حتى والتبويب مغلق
  const togglePush = async () => {
    if (pushOn) {
      await disablePush();
      setPushOn(false);
      localStorage.removeItem('qm-push');
      return;
    }
    const r = await enablePush();
    if (r === 'ok') {
      setPushOn(true);
      localStorage.setItem('qm-push', '1');
    } else if (r === 'denied') {
      setPushError(t('pushBlocked'));
    } else {
      setPushError(t('pushUnsupported'));
    }
  };

  const executeAndReload = async (request: () => Promise<unknown>) => {
    await request();
    await load();
  };

  // إشعار الزبون بعد القبول/الجاهزية: تأكيد Telegram، وإلا تذكير بزر واتساب على البطاقة
  const noticeToast = (n?: CustomerNotice | null) => {
    if (!n) return;
    if (n.telegram === 'sent') toast(ar ? 'تم إبلاغ الزبون عبر Telegram' : 'Customer notified on Telegram');
    else if (n.telegram !== 'no_phone') toast(ar ? 'الزبون غير مرتبط بـ Telegram — أبلغه بزر واتساب على البطاقة' : 'Customer not on Telegram — use the WhatsApp button on the card');
  };
  const stageOrder = (o: Order, stage: 'ready' | 'done') =>
    executeAndReload(async () => {
      const out = await api<Order & { notice?: CustomerNotice | null }>(`/api/shop/orders/${o.id}/stage`, { method: 'POST', body: { stage } });
      noticeToast(out.notice);
    });

  // إلغاء/رفض الطلب (MISS-01): نافذة بسبب إلزامي، ثم نتيجة إشعار الزبون (تيليجرام + واتساب)
  const cancelOrder = canAccept
    ? (o: Order) => {
        setCancelling(o);
        setCancelReason('');
        setCancelError(null);
        setCancelResult(null);
      }
    : undefined;
  const closeCancel = () => {
    setCancelling(null);
    setCancelResult(null);
    setCancelError(null);
  };
  const confirmCancel = async () => {
    if (!cancelling || cancelBusy) return;
    setCancelBusy(true);
    setCancelError(null);
    try {
      const out = await api<Order & { notice: CustomerNotice }>(`/api/shop/orders/${cancelling.id}/cancel`, { method: 'POST', body: { reason: cancelReason } });
      setCancelResult({ order: out, notice: out.notice });
      await load();
    } catch (e: any) {
      setCancelError(e?.message || (ar ? 'تعذر إلغاء الطلب' : 'Could not cancel the order'));
    }
    setCancelBusy(false);
  };

  /** فتح نافذة التعديل: بنجيب المنيو مرة واحدة لاختيار صنف للإضافة */
  const openEdit = async (o: Order) => {
    setEditing(o);
    setEditError(null);
    setAddItemId('');
    if (!menuItems.length) {
      try {
        const d = await api<{ items: { id: string; name: string; name_en: string | null; price: number; available?: boolean; sold_out?: boolean }[] }>('/api/shop/menu');
        setMenuItems((d.items || []).filter((it) => it.available !== false && it.sold_out !== true));
      } catch {
        /* بلا منيو: الإضافة مش متاحة، التعديل على الأسطر الحالية شغال */
      }
    }
  };

  /** تنفيذ عملية تعديل واحدة ثم تحديث القائمة والنافذة بالنسخة الراجعة من الخادم */
  const runEdit = async (o: Order, operations: { op: string; index?: number; qty?: number; item_id?: string; reason?: string }[]) => {
    setEditBusy(true);
    setEditError(null);
    try {
      const out = await api<Order>(`/api/shop/orders/${o.id}/edit`, { method: 'POST', body: { operations } });
      setEditing(out);
      await load();
      toast(ar ? 'تم تعديل الطلب' : 'Order updated');
    } catch (e: any) {
      setEditError(e?.message || (ar ? 'تعذر تعديل الطلب' : 'Could not edit the order'));
    } finally {
      setEditBusy(false);
    }
  };

  if (error) return <div className="p-4"><Err error={error} /></div>;
  if (!orders)
    return (
      <div className="space-y-3 p-4" aria-label={t('loading')}>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );

  const scheduled = orders.filter((o) => o.status === 'scheduled');
  const pending = orders.filter((o) => o.status === 'pending');
  const preparing = orders.filter((o) => o.status === 'preparing');
  const ready = orders.filter((o) => o.status === 'ready');
  const done = orders.filter((o) => o.status === 'done').slice(0, 8);
  const cancelled = orders.filter((o) => o.status === 'cancelled').slice(0, 8);
  const statusCounts = { all: orders.length, scheduled: scheduled.length, pending: pending.length, preparing: preparing.length, ready: ready.length, done: orders.filter((o) => o.status === 'done').length, cancelled: orders.filter((o) => o.status === 'cancelled').length } as const;
  const visible = (status: Order['status'], rows: Order[]) => statusFilter === 'all' || statusFilter === status ? rows : [];

  return (
    <div ref={listRef} className="space-y-4">
      {/* شريط الحالة */}
      <div className="flex flex-wrap items-center gap-2">
        <span className={`flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-extrabold text-stone-600 shadow-sm ${live ? '' : 'opacity-60'}`}>
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-75 motion-reduce:animate-none" />
            <span className={`relative inline-flex h-2 w-2 rounded-full ${live ? 'bg-green-500' : 'bg-stone-400'}`} />
          </span>
          {t('live')}
        </span>
        <span className="rounded-full bg-white px-3 py-1.5 text-xs font-extrabold text-stone-600 shadow-sm">
          {t('newOrders')}: <span className={pendingCount ? 'text-red-600' : ''}><RollingNumber value={pendingCount} /></span>
        </span>
        <button
          onClick={togglePush}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-extrabold shadow-sm transition ${
            pushOn ? 'bg-teal-700 text-white' : 'bg-white text-stone-600 hover:bg-stone-50'
          }`}
        >
          <AnimIcon name={pushOn ? 'bell' : 'bell-off'} size={14} />
          <span>{pushOn ? t('pushOn') : t('pushEnable')}</span>
        </button>
        {mem.role === 'owner' && (
          <button
            onClick={async () => {
              try {
                const res = await fetch(`${API_BASE}/api/shop/orders/export`, {
                  credentials: 'include',
                  headers: authHeaders(),
                });
                if (!res.ok) {
                  // 413 لما الفترة تعدّي السقف: الرسالة بتقول العدد والسقف — تظهر للمالك
                  let msg = ar ? 'تعذر تصدير الطلبات' : 'Could not export orders';
                  try { const body = await res.json(); if (body?.error?.message) msg = body.error.message; } catch { /* بلا JSON */ }
                  toast(msg, 'error');
                  return;
                }
                const blob = await res.blob();
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'orders.csv';
                a.click();
                URL.revokeObjectURL(a.href);
              } catch { /* فشل الشبكة */ }
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-extrabold text-stone-600 shadow-sm transition hover:bg-stone-50"
          >
            <AnimIcon name="download" size={14} />
            <span>{t('exportOrders')}</span>
          </button>
        )}
        <BaristaReportButton />
        <button
          onClick={toggleSound}
          className={`ms-auto inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-extrabold shadow-sm transition ${
            soundOn ? 'bg-teal-700 text-white' : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
          }`}
        >
          <AnimIcon name={soundOn ? 'bell' : 'bell-off'} size={14} />
          <span>{soundOn ? t('muteSound') : t('enableSound')}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-3xl bg-white/80 p-2 shadow-sm">
        <LiquidSegmented<'all' | Order['status']>
          value={statusFilter}
          onChange={setStatusFilter}
          size="md"
          options={(['all', 'scheduled', 'pending', 'preparing', 'ready', 'done', 'cancelled'] as const).map((status) => ({
            value: status,
            label: (
              <>
                {status === 'cancelled' ? (ar ? 'ملغاة' : 'Cancelled') : status === 'scheduled' ? (ar ? 'مجدولة' : 'Scheduled') : t(status === 'all' ? 'allOrders' : status === 'pending' ? 'newOrders' : status === 'preparing' ? 'preparing' : status === 'ready' ? 'ready' : 'done')}
                <span className="ms-1 opacity-65">{statusCounts[status]}</span>
              </>
            ),
          }))}
        />
        <Chip color="teal">{t('showingOrders')}: {statusCounts[statusFilter]}</Chip>
      </div>

      {!soundOn && pendingCount > 0 && (
        <div className="inline-flex w-full items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-extrabold text-amber-800">
          <AnimIcon name="warning" size={16} />
          <span>{t('soundOffWarn')}</span>
        </div>
      )}

      {pushError && (
        <div className="inline-flex w-full items-center gap-2 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm font-extrabold text-red-700">
          <AnimIcon name="warning" size={16} />
          <span>{pushError}</span>
        </div>
      )}

      {/* نداءات الويتر بضغطة واحدة — طاولة تطلب الويتر وقادم إليك */}
      <WaiterCalls />

      {/* محادثات الترابيزات — جلسة لكل ترابيزة تُحذف بعد المحاسبة */}
      <ChatSessions />

      {orders.length === 0 && (
        <div className="rounded-3xl bg-white p-10 text-center shadow-sm">
          <div className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 text-stone-400">
            <AnimIcon name="receipt" size={26} />
          </div>
          <p className="text-sm font-bold text-stone-400">{t('emptyOrders')}</p>
        </div>
      )}

      <Group
        title={
          <>
            <AnimIcon name="timer" size={16} className="text-violet-600" />
            <span>{ar ? 'طلبات مجدولة' : 'Scheduled orders'}</span>
          </>
        }
        orders={visible('scheduled', scheduled)}
        tone="sky"
        now={now}
        t={t}
        lang={lang}
        onEdit={canAccept ? openEdit : undefined}
        onCancel={cancelOrder}
        shopName={shopName}
        receiptNote={receiptNote}
        currency={currency}
        shopTimezone={shopTimezone}
      />
      <Group
        title={
          <>
            <LivePulseDot tone="red" size={10} />
            <span>{t('newOrders')}</span>
          </>
        }
        orders={visible('pending', pending)}
        tone="red"
        now={now}
        t={t}
        lang={lang}
        onAccept={
          canAccept
            ? (o) => {
                setAccepting(o);
                setEta(defaultEta);
              }
            : undefined
        }
        onStage={canSetReady ? stageOrder : undefined}
        onCancel={cancelOrder}
        onEdit={canAccept ? openEdit : undefined}
        shopName={shopName}
        receiptNote={receiptNote}
        currency={currency}
        shopTimezone={shopTimezone}
      />
      <Group
        title={
          <>
            <AnimIcon name="chef" size={16} live={preparing.length > 0} className="text-sky-600" />
            <span>{t('preparing')}</span>
          </>
        }
        orders={visible('preparing', preparing)}
        tone="sky"
        now={now}
        t={t}
        lang={lang}
        onCallPickup={
          canCallPickup
            ? (o) =>
                executeAndReload(async () => {
                  await api(`/api/shop/orders/${o.id}/call-pickup`, { method: 'POST' });
                  toast(ar ? 'تم إرسال جرس الاستلام للويتر والكاشير فورًا' : 'Waiter & cashier notified immediately');
                })
            : undefined
        }
        onStage={canSetReady ? stageOrder : undefined}
        onCancel={cancelOrder}
        onEdit={canAccept ? openEdit : undefined}
        shopName={shopName}
        receiptNote={receiptNote}
        currency={currency}
        shopTimezone={shopTimezone}
      />
      <Group
        title={
          <>
            <AnimatedCheck variant="badge" tone="emerald" size={18} />
            <span>{t('ready')}</span>
          </>
        }
        orders={visible('ready', ready)}
        tone="green"
        now={now}
        t={t}
        lang={lang}
        onStage={canDeliver ? stageOrder : undefined}
        onCancel={cancelOrder}
        onEdit={canAccept ? openEdit : undefined}
        shopName={shopName}
        receiptNote={receiptNote}
        currency={currency}
        shopTimezone={shopTimezone}
      />
      {visible('done', done).length > 0 && (
        <details className="group-card p-4">
          <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-extrabold text-stone-500">
            <AnimatedCheck variant="stroke" tone="teal" size={15} />
            <span>{t('done')} ({visible('done', done).length})</span>
          </summary>
          <div className="mt-3 space-y-2 opacity-70">
            {visible('done', done).map((o) => <OrderCard key={o.id} o={o} now={now} t={t} lang={lang} shopName={shopName} receiptNote={receiptNote} currency={currency} />)}
          </div>
        </details>
      )}

      {cancelled.length > 0 && (statusFilter === 'all' || statusFilter === 'cancelled') && (
        <details className="group-card p-4" open={statusFilter === 'cancelled'}>
          <summary className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-extrabold text-stone-500">
            <AnimIcon name="ban" size={15} />
            <span>{ar ? 'ملغاة' : 'Cancelled'} ({cancelled.length})</span>
          </summary>
          <div className="mt-3 space-y-2">
            {cancelled.map((o) => <OrderCard key={o.id} o={o} now={now} t={t} lang={lang} shopName={shopName} receiptNote={receiptNote} currency={currency} />)}
          </div>
        </details>
      )}

      {/* تعديل الطلب بعد إرساله: كل تغيير عملية واحدة على الخادم، والإجمالي بيتحسب هناك */}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={ar ? 'تعديل الطلب' : 'Edit order'}>
        {editing && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-stone-500">
              <span dir="ltr">#{editing.order_no ?? String(editing.id).slice(-4)}</span>
              <span>·</span>
              <span>{t('table')} {editing.table_number ?? '-'}</span>
              <span>·</span>
              <span className="font-black text-stone-800">{money(lang, editing.total, currency)}</span>
            </div>
            <div className="space-y-2">
              {editing.items.map((it, index) => {
                const done = it.status === 'served' || it.status === 'voided';
                return (
                  <div key={index} className={`rounded-2xl border p-3 ${done ? 'border-stone-100 bg-stone-50 opacity-70' : 'border-stone-200 bg-white'}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-extrabold text-stone-800">
                          {lang === 'en' && it.name_en ? it.name_en : it.name} · {money(lang, it.line_total, currency)}
                        </div>
                        {it.options.length > 0 && (
                          <div className="text-xs text-stone-400">{it.options.map((op) => op.option_name).join(' · ')}</div>
                        )}
                        {done && (
                          <div className="mt-1 text-[11px] font-black text-stone-400">
                            {it.status === 'voided' ? (ar ? 'ملغي — ما ينفعش يتعدل' : 'Voided — locked') : (ar ? 'اتسلّم — ما ينفعش يتعدل' : 'Served — locked')}
                          </div>
                        )}
                      </div>
                      {!done && (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={editBusy || it.qty <= 1}
                            onClick={() => void runEdit(editing, [{ op: 'set_qty', index, qty: it.qty - 1 }])}
                            className="h-8 w-8 rounded-full bg-stone-100 text-lg font-black text-stone-700 disabled:opacity-40"
                            aria-label={ar ? 'تقليل الكمية' : 'Decrease quantity'}
                          >
                            −
                          </button>
                          <span className="min-w-6 text-center text-sm font-black tabular-nums">{it.qty}</span>
                          <button
                            type="button"
                            disabled={editBusy || it.qty >= 10}
                            onClick={() => void runEdit(editing, [{ op: 'set_qty', index, qty: it.qty + 1 }])}
                            className="h-8 w-8 rounded-full bg-stone-100 text-lg font-black text-stone-700 disabled:opacity-40"
                            aria-label={ar ? 'زيادة الكمية' : 'Increase quantity'}
                          >
                            +
                          </button>
                          <button
                            type="button"
                            disabled={editBusy}
                            onClick={() => void runEdit(editing, [{ op: 'remove', index, reason: ar ? 'اتشال في تعديل الطلب' : 'Removed in an order edit' }])}
                            className="ms-1 rounded-full bg-red-50 px-2.5 py-1 text-xs font-extrabold text-red-700 disabled:opacity-40"
                          >
                            {ar ? 'حذف' : 'Remove'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {menuItems.length > 0 && (
              <div className="rounded-2xl border border-stone-200 bg-stone-50 p-3">
                <Label>{ar ? 'إضافة صنف' : 'Add an item'}</Label>
                <div className="flex gap-2">
                  <select
                    value={addItemId}
                    onChange={(e) => setAddItemId(e.target.value)}
                    className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm font-bold"
                    aria-label={ar ? 'اختر صنفًا لإضافته' : 'Choose an item to add'}
                  >
                    <option value="">{ar ? 'اختر صنفًا…' : 'Choose an item…'}</option>
                    {menuItems.map((it) => (
                      <option key={it.id} value={it.id}>
                        {(lang === 'en' && it.name_en ? it.name_en : it.name) + ' · ' + money(lang, it.price, currency)}
                      </option>
                    ))}
                  </select>
                  <Btn
                    disabled={editBusy || !addItemId}
                    onClick={() => void runEdit(editing, [{ op: 'add', item_id: addItemId, qty: 1 }])}
                  >
                    {ar ? 'إضافة' : 'Add'}
                  </Btn>
                </div>
              </div>
            )}
            <div className="rounded-2xl bg-stone-900 p-3 text-white">
              <div className="flex items-center justify-between text-sm font-bold">
                <span>{ar ? 'الإجمالي بعد التعديل' : 'Total after the edit'}</span>
                <span className="text-lg font-black tabular-nums">{money(lang, editing.total, currency)}</span>
              </div>
              {(editing.edit_count || 0) > 0 && (
                <div className="mt-1 text-[11px] font-bold opacity-70">
                  {ar ? `عدد التعديلات: ${editing.edit_count}` : `Edits: ${editing.edit_count}`}
                </div>
              )}
            </div>
            {editError && <p className="text-sm font-bold text-red-600">{editError}</p>}
            <Btn variant="ghost" className="w-full" onClick={() => setEditing(null)}>
              {ar ? 'تم' : 'Done'}
            </Btn>
          </div>
        )}
      </Modal>

      {/* إلغاء الطلب + إشعار الزبون */}
      <Modal open={Boolean(cancelling)} onClose={closeCancel} title={ar ? 'إلغاء الطلب' : 'Cancel order'}>
        {cancelling && !cancelResult && (
          <div className="space-y-3">
            <p className="text-sm text-stone-500">
              #{cancelling.order_no ?? cancelling.id.slice(-4)} · {t('table')} {cancelling.table_number ?? '-'} · {money(lang, cancelling.total, currency)}
            </p>
            <Label>{ar ? 'سبب الإلغاء (يظهر للزبون)' : 'Reason (shown to the customer)'}</Label>
            <div className="flex flex-wrap gap-1.5">
              {(ar ? ['نفد الصنف', 'المحل مزدحم حاليًا', 'طلب مكرر', 'بناءً على طلب الزبون'] : ['Item sold out', 'Too busy right now', 'Duplicate order', 'Customer request']).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setCancelReason(r)}
                  className={`rounded-full px-3 py-1 text-xs font-extrabold transition ${cancelReason === r ? 'bg-stone-900 text-white' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`}
                >
                  {r}
                </button>
              ))}
            </div>
            <Input value={cancelReason} maxLength={200} onChange={(e) => setCancelReason(e.target.value)} placeholder={ar ? 'أو اكتب السبب' : 'Or type a reason'} aria-label={ar ? 'سبب الإلغاء (يظهر للزبون)' : 'Reason (shown to the customer)'} />
            {cancelError && <p className="text-sm font-bold text-red-600">{cancelError}</p>}
            <Btn variant="danger" className="w-full py-2.5" disabled={cancelBusy || cancelReason.trim().length < 2} onClick={confirmCancel}>
              <AnimIcon name="ban" size={15} />
              <span>{cancelBusy ? (ar ? 'جارٍ الإلغاء…' : 'Cancelling…') : ar ? 'تأكيد الإلغاء' : 'Confirm cancellation'}</span>
            </Btn>
          </div>
        )}
        {cancelResult && (
          <div className="space-y-3">
            <TelegramNoticeLine status={cancelResult.notice.telegram} ar={ar} />
            <pre className="whitespace-pre-wrap rounded-2xl bg-stone-50 p-3 text-sm font-bold text-stone-700" dir="auto">{cancelResult.notice.text}</pre>
            <a
              href={cancelResult.notice.whatsapp_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-4 py-2.5 text-sm font-extrabold text-white transition hover:brightness-105"
            >
              <SocialBrandIcon platform="whatsapp" size={16} />
              <span>{ar ? 'إرسال الرسالة عبر واتساب' : 'Send via WhatsApp'}</span>
            </a>
            {!cancelResult.order.customer_phone && (
              <p className="text-xs font-bold text-stone-400">{ar ? 'لا يوجد رقم للزبون على الطلب — سيفتح واتساب لتختار جهة الاتصال.' : 'No customer number on this order — WhatsApp will ask you to pick a contact.'}</p>
            )}
            <Btn variant="ghost" className="w-full" onClick={closeCancel}>{ar ? 'تم' : 'Done'}</Btn>
          </div>
        )}
      </Modal>

      {/* قبول بالوقت المتوقع */}
      <Modal open={Boolean(accepting)} onClose={() => setAccepting(null)} title={t('accept')}>
        {accepting && (
          <div className="space-y-3">
            <p className="text-sm text-stone-500">
              {t('table')} {accepting.table_number} · {accepting.items.reduce((s, i) => s + i.qty, 0)} items
            </p>
            <Label htmlFor="eta-minutes">{t('etaLabel')}</Label>
            <Input id="eta-minutes" type="number" min={1} max={300} value={eta} onChange={(e) => setEta(Number(e.target.value))} />
            <Btn
              className="w-full py-2.5"
              onClick={() => {
                const id = accepting.id;
                setAccepting(null);
                executeAndReload(async () => {
                  const out = await api<Order & { notice?: CustomerNotice | null }>(`/api/shop/orders/${id}/accept`, { method: 'POST', body: { eta_minutes: eta } });
                  noticeToast(out.notice);
                });
              }}
            >
              <AnimIcon name="timer" size={15} />
              <span>{t('confirmAccept')}</span>
            </Btn>
          </div>
        )}
      </Modal>
    </div>
  );
}

/** إشعار الزبون المطابق لحالة البطاقة الحالية (قبول ← قيد التحضير، جاهز، ملغى) */
function noticeForCard(o: Order): CustomerNotice | null {
  const n = o.customer_notice;
  if (!n || !n.whatsapp_url) return null;
  const expected = o.status === 'preparing' ? 'accepted' : o.status === 'ready' ? 'ready' : o.status === 'cancelled' ? 'cancelled' : null;
  return n.kind === expected ? n : null;
}

function TelegramNoticeLine({ status, ar }: { status: TelegramNoticeStatus; ar: boolean }) {
  const map: Record<TelegramNoticeStatus, { ok: boolean; ar: string; en: string }> = {
    sent: { ok: true, ar: 'تم إبلاغ الزبون تلقائيًا عبر Telegram', en: 'Customer notified on Telegram' },
    failed: { ok: false, ar: 'تعذر الإرسال عبر Telegram — أرسل الرسالة عبر واتساب', en: 'Telegram delivery failed — send via WhatsApp' },
    not_linked: { ok: false, ar: 'الزبون لم يربط رقمه ببوت Telegram — أرسل الرسالة عبر واتساب', en: 'Customer has not linked Telegram — send via WhatsApp' },
    no_phone: { ok: false, ar: 'لا يوجد رقم للزبون على الطلب', en: 'No customer number on this order' },
    not_configured: { ok: false, ar: 'بوت Telegram غير مهيأ على المنصة', en: 'Telegram bot is not configured' },
  };
  const m = map[status] || map.not_configured;
  return (
    <div className={`flex items-center gap-2 rounded-2xl px-3 py-2 text-sm font-extrabold ${m.ok ? 'bg-sky-50 text-sky-800' : 'bg-amber-50 text-amber-800'}`}>
      <AnimIcon name={m.ok ? 'send' : 'warning'} size={15} />
      <span>{ar ? m.ar : m.en}</span>
    </div>
  );
}

const TONES: Record<string, string> = {
  red: '!border-red-200 !bg-red-50/70',
  sky: '!border-sky-200 !bg-sky-50/70',
  green: '!border-green-200 !bg-green-50/70',
};

/** طباعة إيصال الطلب (الطور 5) — نافذة طباعة معزولة بتنسيق إيصال */
function printReceipt(o: Order, shopName: string, note: string, currency = 'EGP') {
  const esc = (v: unknown) => String(v ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
  const L = o.items
    .map(
      (i) => `<tr>
      <td>${esc(i.qty)} × ${esc(i.name)}</td>
      <td style="text-align:left">${i.line_total}</td>
    </tr>${i.options.length ? `<tr><td colspan="2" style="font-size:10px;color:#555">+ ${i.options.map((x) => esc(x.option_name)).join(' · ')}</td></tr>` : ''}`
    )
    .join('');
  const rows = [
    o.subtotal != null ? `<tr><td>المجموع قبل الخصم</td><td style="text-align:left">${o.subtotal}</td></tr>` : '',
    o.discount_amount ? `<tr><td>خصم ${esc(o.discount_code || '')}</td><td style="text-align:left">− ${o.discount_amount}</td></tr>` : '',
    o.loyalty_discount ? `<tr><td>خصم النقاط</td><td style="text-align:left">− ${o.loyalty_discount}</td></tr>` : '',
    o.tax_total ? `<tr><td>الضريبة (${o.tax_percent ?? 0}%)</td><td style="text-align:left">${o.tax_total}</td></tr>` : '',
    o.delivery_fee ? `<tr><td>رسوم التوصيل</td><td style="text-align:left">${o.delivery_fee}</td></tr>` : '',
    o.tip ? `<tr><td>إكرامية</td><td style="text-align:left">${o.tip}</td></tr>` : '',
  ].join('');
  const w = window.open('', '_blank', 'width=380,height=560');
  if (!w) return;
  w.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(shopName)} — إيصال</title>
  <style>
    body{font-family:'IBM Plex Sans Arabic',system-ui,sans-serif;max-width:320px;margin:16px auto;color:#111}
    h2{margin:0 0 2px;text-align:center} .sub{text-align:center;color:#555;font-size:12px;margin-bottom:10px}
    table{width:100%;border-collapse:collapse;font-size:13px} td{padding:3px 0}
    .total td{font-weight:900;border-top:1px dashed #999;padding-top:6px;font-size:15px}
    .note{margin-top:10px;text-align:center;font-size:12px;color:#444;white-space:pre-wrap}
  </style></head><body>
  <h2>${esc(shopName)}</h2>
  <div class="sub">#${esc(o.order_no ?? o.id.slice(0, 8))} · ${new Date(o.created_at).toLocaleString('ar-EG')}${o.table_number ? ` · ترابيزة ${o.table_number}` : ''}${o.branch_name ? ` · ${esc(o.branch_name)}` : ''}</div>
  <table>${L}</table><br/>
  <table>${rows}<tr class="total"><td>الإجمالي</td><td style="text-align:left">${o.total} ${currency === 'EGP' ? 'ج.م' : currency}</td></tr></table>
  ${note ? `<div class="note">${esc(note)}</div>` : ''}
  </body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

function Group({
  title,
  orders,
  tone,
  now,
  t,
  lang,
  onAccept,
  onCallPickup,
  onStage,
  onCancel,
  onEdit,
  shopName,
  receiptNote,
  currency = 'EGP',
  shopTimezone,
}: {
  title: React.ReactNode;
  orders: Order[];
  tone: 'red' | 'sky' | 'green';
  now: number;
  t: (k: any) => string;
  lang: 'ar' | 'en';
  onAccept?: (o: Order) => void;
  onCallPickup?: (o: Order) => void;
  onStage?: (o: Order, stage: 'ready' | 'done') => void;
  onCancel?: (o: Order) => void;
  onEdit?: (o: Order) => void;
  shopName: string;
  receiptNote: string;
  currency?: string;
  shopTimezone?: string;
}) {
  const seenRef = useRef<Set<string> | null>(null);
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    const ids = new Set(orders.map((o) => o.id));
    const prev = seenRef.current;
    if (prev) {
      const added = [...ids].filter((id) => !prev.has(id));
      if (added.length) setFreshIds(new Set(added));
    }
    seenRef.current = ids;
  }, [orders]);
  if (!orders.length) return null;
  return (
    <section>
      <h3 className="mb-2 inline-flex items-center gap-2 text-sm font-extrabold text-stone-600">
        {title}
        <span>({orders.length})</span>
      </h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {orders.map((o) => (
          <OrderCard key={o.id} o={o} now={now} t={t} lang={lang} tone={tone} isNew={freshIds.has(o.id)} onAccept={onAccept} onCallPickup={onCallPickup} onStage={onStage} onCancel={onCancel} onEdit={onEdit} shopName={shopName} receiptNote={receiptNote} currency={currency} shopTimezone={shopTimezone} />
        ))}
      </div>
    </section>
  );
}

function OrderCard({
  o,
  now,
  t,
  lang,
  tone,
  onAccept,
  onCallPickup,
  onStage,
  onCancel,
  onEdit,
  shopName,
  receiptNote,
  currency = 'EGP',
  shopTimezone,
  isNew = false,
}: {
  o: Order;
  now: number;
  t: (k: any) => string;
  lang: 'ar' | 'en';
  tone?: 'red' | 'sky' | 'green';
  isNew?: boolean;
  onAccept?: (o: Order) => void;
  onCallPickup?: (o: Order) => void;
  onStage?: (o: Order, stage: 'ready' | 'done') => void;
  onCancel?: (o: Order) => void;
  onEdit?: (o: Order) => void;
  shopName: string;
  receiptNote: string;
  currency?: string;
  shopTimezone?: string;
}) {
  return (
    <div data-card className={`group-card p-4 ${tone ? TONES[tone] : ''} ${isNew ? 'qm-new-order' : ''}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-stone-800 px-3 py-1 text-xs font-black text-white">
          {o.table_number ? (
            `${t('table')} ${o.table_number}`
          ) : o.service === 'delivery' ? (
            <>
              <AnimIcon name="delivery" size={13} />
              <span>{t('serviceDelivery')}</span>
            </>
          ) : (
            <>
              <AnimIcon name="takeaway" size={13} />
              <span>{t('serviceTakeaway')}</span>
            </>
          )}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-extrabold text-indigo-800">
          {o.source === 'pos' ? (
            <>
              <AnimIcon name="cart" size={12} />
              <span>{lang === 'ar' ? 'كاشير' : 'POS'}</span>
            </>
          ) : (
            <>
              <AnimIcon name="qr" size={12} />
              <span>QR</span>
            </>
          )}
        </span>
        {o.branch_name && (
          <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-1 text-xs font-extrabold text-teal-800">
            <AnimIcon name="building" size={12} />
            <span>{o.branch_name}</span>
          </span>
        )}
        {o.customer_phone && <span className="text-xs font-bold text-stone-400" dir="ltr">{o.customer_phone}</span>}
        {o.loyalty_discount ? (
          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-teal-700" dir="auto">
            <AnimatedStar size={12} className="text-amber-500" />
            <span>−{o.loyalty_discount}</span>
          </span>
        ) : null}
        <span className="inline-flex items-center rounded-full bg-stone-900 px-2.5 py-1 text-xs font-black text-white" dir="ltr">
          #{o.order_no ?? String(o.id).slice(-4)}
        </span>
        {o.scheduled_for && (
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-extrabold ${o.late ? 'bg-red-100 text-red-800' : 'bg-violet-100 text-violet-800'}`}>
            <AnimIcon name="timer" size={12} />
            <span>
              {o.status === 'scheduled'
                ? `${lang === 'ar' ? 'مجدول' : 'Scheduled'} ${new Date(o.scheduled_for).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: shopTimezone })}`
                : o.late
                  ? `${lang === 'ar' ? 'متأخر' : 'Late'} ${o.late_minutes || 0} ${t('min')}`
                  : `${lang === 'ar' ? 'مجدول' : 'Scheduled'} ${new Date(o.scheduled_for).toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: shopTimezone })}`}
            </span>
          </span>
        )}
        <span className="text-xs font-bold text-stone-400">{t('minAgo')} {Math.max(1, Math.floor((now - o.created_at) / 60000))} {t('min')}</span>
        {o.status === 'preparing' && o.eta_minutes && (
          <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-extrabold text-teal-700">
            <AnimIcon name="timer" size={12} />
            <span>{o.eta_minutes} {t('min')}</span>
          </span>
        )}
        {o.status === 'preparing' && o.pickup_called_at && (
          <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-black text-emerald-900">
            <AnimIcon name="bell" size={12} live />
            <span>{lang === 'ar' ? 'جرس استلام' : 'Pickup bell'}</span>
          </span>
        )}
        <span className="ms-auto text-sm font-black text-stone-700">{money(lang, o.total, currency)}</span>
      </div>
      {(o.payment_method || o.payment_status) && (
        <div className="mb-2 flex flex-wrap gap-2 text-[11px] font-extrabold">
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">
            {lang === 'ar' ? 'الدفع: ' : 'Payment: '}
            {o.payment_method === 'cash' ? (lang === 'ar' ? 'نقدي' : 'Cash') : o.payment_method === 'card' ? (lang === 'ar' ? 'بطاقة' : 'Card') : o.payment_method === 'instapay' ? 'InstaPay' : o.payment_method === 'wallet' ? (lang === 'ar' ? 'محفظة' : 'Wallet') : (lang === 'ar' ? 'غير مدفوع' : 'Unpaid')}
          </span>
          <span className={`rounded-full px-2.5 py-1 ${o.payment_status === 'paid' ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'}`}>
            {o.payment_status === 'paid' ? (lang === 'ar' ? 'مدفوع' : 'Paid') : o.payment_status === 'refunded' ? (lang === 'ar' ? 'مسترد' : 'Refunded') : (lang === 'ar' ? 'غير مدفوع' : 'Unpaid')}
          </span>
        </div>
      )}
      <div className="space-y-1 text-sm">
        {o.items.map((it, i) => (
          <div key={i} className="flex items-start justify-between gap-2">
            <span className="min-w-0">
              <span className="font-bold text-stone-700">{it.qty}× {lang === 'en' && it.name_en ? it.name_en : it.name}</span>
              {it.options.length > 0 && (
                <span className="block text-xs text-stone-400">
                  {it.options.map((op) => `${lang === 'en' ? op.option_name : op.option_name}${op.price_delta ? ` (+${op.price_delta})` : ''}`).join(' · ')}
                </span>
              )}
              {it.note && (
                <span className="mt-0.5 block rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
                  {it.note}
                </span>
              )}
            </span>
            <span className="shrink-0 text-xs font-bold text-stone-500">{it.line_total}</span>
          </div>
        ))}
      </div>
      {o.note && (
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-800">
          <AnimIcon name="file" size={13} />
          <span>{o.note}</span>
        </p>
      )}
      {/* تفاصيل الخصم والرسوم (F-06/F-11) */}
      {(o.discount_code || o.delivery_fee) && (
        <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] font-extrabold">
          {o.discount_code && (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-green-700">
              <AnimIcon name="tag" size={11} />
              <span>{o.discount_code} −{o.discount_amount}</span>
            </span>
          )}
          {Boolean(o.delivery_fee) && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-sky-700">
              <AnimIcon name="delivery" size={12} />
              <span>+{o.delivery_fee}</span>
            </span>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn variant="ghost" onClick={() => printReceipt(o, shopName, receiptNote, currency)} aria-label={t('print')}>
          <AnimIcon name="printer" size={15} />
        </Btn>
        {o.status === 'pending' && onAccept && (
          <Btn className="flex-1" onClick={() => onAccept(o)}>
            <AnimatedCheck variant="stroke" tone="white" size={14} />
            <span>{t('accept')}</span>
          </Btn>
        )}
        {o.status === 'preparing' && onCallPickup && (
          <Btn
            variant={onStage ? 'ghost' : 'primary'}
            className={onStage ? '' : 'flex-1'}
            onClick={() => onCallPickup(o)}
          >
            <AnimIcon name="bell" size={14} live={Boolean(o.pickup_called_at)} />
            <span>
              {o.pickup_called_at
                ? lang === 'ar'
                  ? 'إعادة نداء الاستلام'
                  : 'Ring pickup again'
                : lang === 'ar'
                  ? 'نداء الويتر / الكاشير للاستلام'
                  : 'Call waiter / cashier'}
            </span>
          </Btn>
        )}
        {o.status === 'preparing' && onStage && (
          <Btn className="flex-1" onClick={() => onStage(o, 'ready')}>
            <AnimatedCheck variant="stroke" tone="white" size={14} />
            <span>{lang === 'ar' ? 'جاهز — نادِّ الويتر' : 'Ready — call the waiter'}</span>
          </Btn>
        )}
        {o.status === 'ready' && onStage && (
          <Btn className="flex-1" onClick={() => onStage(o, 'done')}>
            <AnimIcon name="handshake" size={15} />
            <span>{t('delivered')}</span>
          </Btn>
        )}
        {noticeForCard(o) && (
          <a
            href={noticeForCard(o)!.whatsapp_url}
            target="_blank"
            rel="noopener noreferrer"
            title={noticeForCard(o)!.telegram === 'sent' ? (lang === 'ar' ? 'وصل الزبون عبر Telegram تلقائيًا' : 'Already sent on Telegram') : undefined}
            className={`inline-flex items-center justify-center gap-1.5 rounded-2xl px-3 py-2 text-xs font-extrabold transition hover:brightness-105 ${
              noticeForCard(o)!.telegram === 'sent' ? 'bg-[#25D366]/15 text-[#128C7E]' : 'flex-1 bg-[#25D366] text-white'
            }`}
          >
            <SocialBrandIcon platform="whatsapp" size={14} />
            <span>
              {noticeForCard(o)!.telegram === 'sent'
                ? lang === 'ar' ? 'واتساب' : 'WhatsApp'
                : lang === 'ar' ? 'إبلاغ الزبون عبر واتساب' : 'Notify via WhatsApp'}
            </span>
          </a>
        )}
        {onEdit && o.payment_status !== 'paid' && o.status !== 'cancelled' && o.status !== 'done' && (
          <Btn variant="ghost" onClick={() => onEdit(o)} aria-label={lang === 'ar' ? 'تعديل الطلب' : 'Edit order'}>
            <AnimIcon name="pencil" size={14} />
            <span>{lang === 'ar' ? 'تعديل' : 'Edit'}</span>
          </Btn>
        )}
        {onCancel && o.payment_status !== 'paid' && (o.status === 'pending' || o.status === 'preparing' || o.status === 'ready') && (
          <Btn variant="ghost" onClick={() => onCancel(o)} aria-label={lang === 'ar' ? 'إلغاء الطلب' : 'Cancel order'}>
            <AnimIcon name="ban" size={14} />
            <span>{lang === 'ar' ? 'إلغاء' : 'Cancel'}</span>
          </Btn>
        )}
      </div>
    </div>
  );
    }
