import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { toast } from '../../lib/toast';
import { dashT, timeAgo } from '../../lib/i18n';
import { alertBeep, ensureAudio, isSoundEnabled, playAlertIfEnabled, setSoundEnabled } from '../../lib/sound';
import { useOrdersLive, type Order } from '../../hooks/useOrdersLive';
import { useAuth, currentMembership } from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, AnimatedCheck, LivePulseDot, Spinner } from '../../components/ui';
import { BaristaReportButton, StaffAlertsBanner } from '../../components/StaffAlerts';
import { Modal } from '../../components/ui';
import { connectUsbPrinter, loadPrinterConfig, printTicket, savePrinterConfig, usbSupported, type PrinterConfig } from '../../lib/escpos.mjs';

/** ألوان شارة حالة السطر على الشاشة */
const LINE_LABEL_KEY: Record<string, 'lineStatusPending' | 'lineStatusPreparing' | 'lineStatusReady' | 'lineStatusServed' | 'lineStatusVoided'> = {
  pending: 'lineStatusPending',
  preparing: 'lineStatusPreparing',
  ready: 'lineStatusReady',
  served: 'lineStatusServed',
  voided: 'lineStatusVoided',
};

const LINE_TONE: Record<string, string> = {
  pending: 'bg-amber-400/20 text-amber-200',
  preparing: 'bg-sky-400/20 text-sky-200',
  ready: 'bg-emerald-400/25 text-emerald-200',
  served: 'bg-white/10 text-zinc-300',
  voided: 'bg-red-500/20 text-red-200',
};

/**
 * تذكرة محطة كما يرجّعها `/api/shop/kitchen/tickets`: تذكرة لكل طلب على المحطة،
 * بأسطرها ومؤقتها. المؤقت بيبدأ من قبول الطلب (مش من إنشائه)، وبيتحسب على الخادم
 * وبينعرض هنا حيًا من `timer.started_at`.
 */
type TicketLine = { index: number; name: string; name_en: string | null; qty: number; note: string | null; options: string[]; status: string };
type Ticket = {
  id: string;
  order_id: string;
  order_no: number | null;
  table_number: number | null;
  service: string;
  station: string;
  station_name: string;
  lines: TicketLine[];
  status: 'open' | 'ready' | 'done';
  target_minutes: number;
  timer: { started_at: number; elapsed_seconds: number; target_minutes: number; late: boolean; over_seconds: number };
};

/**
 * شاشة التحضير والباريستا (KDS):
 *  - بطاقات كبيرة بخط واضح وتباين عالٍ وتحديث لحظي + صوت تنبيه تلقائي لكل طلب جديد أو مقبول للتحضير.
 *  - الباريستا يضغط «جاهز» عند انتهاء التحضير: الحالة تصبح جاهزة ويُنبه الويتر تلقائيًا لاستلامها.
 *  - زر نداء إضافي لإعادة تنبيه الويتر، وزر مباشر لإرسال ملاحظة/تنبيه للمدير أو الكاشير.
 */
export default function KitchenDisplay() {
  const { session, me, loadMe, shopId } = useAuth();
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';
  const { orders, load, live } = useOrdersLive();
  const [now, setNow] = useState(Date.now());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());
  const seenStatesRef = useRef<Set<string> | null>(null);
  // طابعة المطبخ: إعدادها على الجهاز ده (localStorage) لأنها تخص الشاشة نفسها
  const [printer, setPrinter] = useState<PrinterConfig>(() => loadPrinterConfig());
  const [printerOpen, setPrinterOpen] = useState(false);
  const [printerBusy, setPrinterBusy] = useState(false);
  const printedRef = useRef<Set<string>>(new Set());
  // المحطات: الشاشة دي بتشتغل على محطة واحدة (مطبخ/بار/محطة المحل)، والتذكرة بتطبع أسطرها بس
  const [stations, setStations] = useState<{ id: string; name: string; name_en: string | null; items: number }[]>([]);
  const [station, setStation] = useState<string>(() => {
    try {
      return localStorage.getItem('qm-kds-station') || '';
    } catch {
      return '';
    }
  });
  // تذاكر المحطة: عرض مستقل لكل تذكرة بمؤقتها (تفتح بالقبول، وتقفل مع أسطرها)
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticketView, setTicketView] = useState<boolean>(() => {
    try {
      return localStorage.getItem('qm-kds-tickets') === '1';
    } catch {
      return false;
    }
  });
  // إلغاء صنف: بسبب مكتوب، والسبب بيتسجل باسم اللي ألغى
  const [voidTarget, setVoidTarget] = useState<{ order: Order; index: number; name: string } | null>(null);
  const [voidReason, setVoidReason] = useState('');

  useEffect(() => {
    if (session && !me) void loadMe();
  }, [session, me, loadMe]);

  useEffect(() => {
    if (!session) return;
    api<{ stations: { id: string; name: string; name_en: string | null; items: number }[] }>('/api/shop/stations')
      .then((d) => {
        const list = d.stations || [];
        setStations(list);
        // أول فتح: نبدأ بمحطة فيها أصناف فعلًا بدل محطة فاضية
        setStation((cur) =>
          cur && list.some((x) => x.id === cur) ? cur : list.find((x) => x.items > 0)?.id || list[0]?.id || ''
        );
      })
      .catch(() => {});
  }, [session]);

  useEffect(() => {
    const sync = () => setSoundOn(isSoundEnabled());
    window.addEventListener('qm-sound-changed', sync);
    return () => window.removeEventListener('qm-sound-changed', sync);
  }, []);

  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(iv);
  }, []);

  const mem = currentMembership(me, shopId);
  const shopName = mem?.shop.name || '';
  const currency = mem?.shop.currency || 'EGP';

  const stationName = (id: string) => {
    const hit = stations.find((x) => x.id === id);
    if (!hit) return id;
    return lang === 'en' ? hit.name_en || hit.name : hit.name;
  };
  const pickStation = (id: string) => {
    setStation(id);
    try {
      localStorage.setItem('qm-kds-station', id);
    } catch {
      /* التخزين محجوب: الاختيار يفضل للجلسة دي */
    }
  };
  /** أسطر الطلب اللي على المحطة المختارة، بفهرسها في الطلب (الـAPI بياخد الفهرس) */
  const myLines = (o: Order) =>
    o.items.map((it, index) => ({ it, index })).filter(({ it }) => !station || (it.station || 'kitchen') === station);
  const lineLabel = (st: string) => t(LINE_LABEL_KEY[st] || 'lineStatusPending');

  const sendTicket = async (o: Order) => {
    // تذكرة المحطة: الشاي بيطبع على طابعة البار، ومايجيش ناحية طابعة المطبخ
    const out = await printTicket(o, {
      shopName,
      currency,
      width: printer.width,
      config: printer,
      station: station || undefined,
      stationName: station ? stationName(station) : undefined,
    });
    if (out.ok) return true;
    if (out.error === 'browser_fallback') {
      toast(ar ? 'مفيش طابعة مربوطة — اضبط الطابعة من زر «الطابعة» فوق' : 'No printer connected — set one up from the Printer button');
      return false;
    }
    toast(`${ar ? 'تعذرت الطباعة' : 'Print failed'}: ${out.error}`);
    return false;
  };

  const printOne = async (o: Order) => {
    setPrinterBusy(true);
    try {
      await sendTicket(o);
    } finally {
      setPrinterBusy(false);
    }
  };

  // طباعة تلقائية لأي طلب جديد يظهر على الشاشة (مرة واحدة لكل طلب على الجهاز ده)
  useEffect(() => {
    if (!orders || !printer.auto || printer.mode === 'browser') return;
    const pending = orders.filter((o) => o.status === 'pending' && !printedRef.current.has(o.id));
    if (!pending.length) return;
    pending.forEach((o) => printedRef.current.add(o.id));
    void (async () => {
      for (const o of pending) await sendTicket(o);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orders, printer.auto, printer.mode]);

  const connectPrinter = async () => {
    setPrinterBusy(true);
    try {
      const label = await connectUsbPrinter();
      const next = savePrinterConfig({ mode: 'usb' });
      setPrinter(next);
      toast(`${ar ? 'تم ربط الطابعة' : 'Printer connected'}: ${label}`);
    } catch (e) {
      toast((e as { message?: string })?.message || (ar ? 'تعذر ربط الطابعة' : 'Could not connect the printer'));
    } finally {
      setPrinterBusy(false);
    }
  };

  const role = mem?.role || 'barista';
  const isBarista = role === 'barista';
  const canAccept = role === 'owner' || role === 'cashier' || role === 'staff';
  const canSetReady = role !== 'waiter';
  const canDeliver = !isBarista;
  // إلغاء صنف قرار كاشير/مالك: الباريستا والويتر بيحركوا الحالة بس
  const canVoid = role === 'owner' || role === 'cashier';

  const setLine = async (o: Order, index: number, status: 'preparing' | 'ready' | 'served' | 'voided', reason?: string) => {
    ensureAudio();
    setBusyId(o.id);
    try {
      await api(`/api/shop/orders/${o.id}/lines/${index}/status`, {
        method: 'POST',
        body: reason ? { status, reason } : { status },
      });
      await load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  /** تحريك كل أسطر المحطة مرة واحدة (جاهز/سلّم) — النداءات سطر سطر على الخادم */
  const setMany = async (o: Order, status: 'ready' | 'served') => {
    const targets = myLines(o).filter(({ it }) => {
      const st = it.status || 'pending';
      return status === 'ready' ? st === 'pending' || st === 'preparing' : st === 'ready';
    });
    if (!targets.length) return;
    ensureAudio();
    setBusyId(o.id);
    try {
      for (const { index } of targets) {
        await api(`/api/shop/orders/${o.id}/lines/${index}/status`, { method: 'POST', body: { status } });
      }
      await load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  /** تذاكر المحطة المختارة — بتتقرا عند فتح الشاشة وكل ٣٠ ثانية في وضع التذاكر */
  const loadTickets = useCallback(async () => {
    if (!session || !station) {
      setTickets([]);
      return;
    }
    try {
      const d = await api<{ tickets: Ticket[] }>(
        `/api/shop/kitchen/tickets?station=${encodeURIComponent(station)}&status=all`
      );
      setTickets(d.tickets || []);
    } catch {
      /* تعذرت قراءة التذاكر: الشاشة تفضل على بطاقات الطلبات */
    }
  }, [session, station]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    if (!ticketView || !station) return;
    const iv = setInterval(() => void loadTickets(), 30000);
    return () => clearInterval(iv);
  }, [ticketView, station, loadTickets]);

  /** تحريك سطر من داخل التذكرة: نفس مسار الطلب، ثم تحديث الطلبات والتذاكر */
  const setTicketLine = async (t: Ticket, index: number, status: 'preparing' | 'ready' | 'served') => {
    ensureAudio();
    setBusyId(t.order_id);
    try {
      await api(`/api/shop/orders/${t.order_id}/lines/${index}/status`, { method: 'POST', body: { status } });
      await load();
      await loadTickets();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  /** «جاهز» لكل أسطر التذكرة مرة واحدة */
  const readyTicket = async (t: Ticket) => {
    const targets = t.lines.filter((l) => l.status === 'pending' || l.status === 'preparing');
    if (!targets.length) return;
    ensureAudio();
    setBusyId(t.order_id);
    try {
      for (const l of targets) {
        await api(`/api/shop/orders/${t.order_id}/lines/${l.index}/status`, { method: 'POST', body: { status: 'ready' } });
      }
      await load();
      await loadTickets();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const toggleTicketView = () => {
    setTicketView((cur) => {
      const next = !cur;
      try {
        localStorage.setItem('qm-kds-tickets', next ? '1' : '0');
      } catch {
        /* التخزين محجوب: الاختيار يفضل للجلسة دي */
      }
      return next;
    });
  };

  const confirmVoid = async () => {
    if (!voidTarget) return;
    const why = voidReason.trim();
    if (why.length < 2) {
      toast(ar ? 'اكتب سبب الإلغاء' : 'Type a reason for the void');
      return;
    }
    const target = voidTarget;
    setVoidTarget(null);
    setVoidReason('');
    await setLine(target.order, target.index, 'voided', why);
  };
  const canCallPickup = role === 'barista' || role === 'owner' || role === 'cashier' || role === 'staff';

  const active = useMemo(
    () =>
      (orders ?? []).filter((o) => {
        if (o.status === 'done' || o.status === 'cancelled') return false;
        // الباريستا يركز على الطلبات المقبولة قيد التحضير والطلبات الجاهزة بالبار
        if (isBarista && o.status === 'pending') return false;
        // محطة مختارة: الطلب يظهر بس لو فيه سطر عليها لسه محتاج شغل
        if (station)
          return o.items.some((it) => {
            const st = it.status || 'pending';
            return (it.station || 'kitchen') === station && st !== 'served' && st !== 'voided';
          });
        return true;
      }),
    [orders, isBarista, station]
  );

  const pendingCount = useMemo(() => active.filter((o) => o.status === 'pending').length, [active]);

  /** تذاكر المحطة المعروضة: المفتوحة والجاهزة (المقفولة بتختفي) */
  const openTickets = useMemo(() => tickets.filter((t) => t.status !== 'done' && t.lines.length > 0), [tickets]);
  const showTickets = ticketView && Boolean(station);

  // تنبيه صوتي فوري لأي طلب جديد أو مقبول يدخل شاشة التحضير
  useEffect(() => {
    if (!orders) return;
    const nextSet = new Set<string>();
    let shouldChime = false;
    for (const o of active) {
      const key = `${o.id}:${o.status}`;
      nextSet.add(key);
      if (seenStatesRef.current && !seenStatesRef.current.has(key)) {
        shouldChime = true;
      }
    }
    seenStatesRef.current = nextSet;
    if (shouldChime) playAlertIfEnabled();
  }, [orders, active]);

  // صفير متكرر للطلبات الجديدة المعلقة لدى الكاشير/المدير
  useEffect(() => {
    if (!soundOn || !canAccept || pendingCount === 0) return;
    playAlertIfEnabled();
    const iv = setInterval(playAlertIfEnabled, 3500);
    return () => clearInterval(iv);
  }, [soundOn, canAccept, pendingCount]);

  if (!session) return <Navigate to="/login" replace />;

  const toggleSound = () => {
    ensureAudio();
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) setTimeout(alertBeep, 120);
  };

  const accept = async (o: Order, eta: number) => {
    ensureAudio();
    setBusyId(o.id);
    try {
      await api(`/api/shop/orders/${o.id}/accept`, { method: 'POST', body: { eta_minutes: eta } });
      await load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const callPickup = async (o: Order) => {
    ensureAudio();
    setBusyId(o.id);
    try {
      await api(`/api/shop/orders/${o.id}/call-pickup`, { method: 'POST' });
      toast(ar ? 'تم إرسال جرس نداء فوري للويتر والكاشير لاستلام الطلب' : 'Waiter & cashier notified immediately for pickup');
      await load();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const ringButton = (o: Order) => (
    <button
      disabled={busyId === o.id}
      onClick={() => callPickup(o)}
      className={`flex w-full items-center justify-center gap-2 rounded-2xl py-2.5 text-sm font-extrabold transition active:scale-[0.98] disabled:opacity-50 ${
        o.pickup_called_at ? 'bg-white/15 text-emerald-200' : 'bg-white/10 text-zinc-200 hover:bg-white/15'
      }`}
    >
      <AnimIcon name="bell" size={16} live={Boolean(o.pickup_called_at)} />
      <span>
        {o.pickup_called_at
          ? ar
            ? `إعادة نداء الاستلام${o.pickup_call_count && o.pickup_call_count > 1 ? ` (×${o.pickup_call_count})` : ''}`
            : `Ring Pickup Again${o.pickup_call_count && o.pickup_call_count > 1 ? ` (×${o.pickup_call_count})` : ''}`
          : ar
            ? 'نداء الويتر للاستلام'
            : 'Call the waiter'}
      </span>
    </button>
  );

  return (
    <div dir={ar ? 'rtl' : 'ltr'} className="min-h-screen bg-zinc-950 text-zinc-100 select-none">
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-white/10 bg-zinc-950/85 px-5 py-3.5 backdrop-blur-xl">
        <LivePulseDot tone={live ? 'emerald' : 'amber'} size={12} />
        <h1 className="text-lg font-black tracking-tight">
          {shopName ? `${shopName} · ` : ''}
          {t('kdsTitle')}
        </h1>
        <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold tabular-nums">
          {active.length} {ar ? 'طلب نشط' : 'active'}
        </span>
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {stations.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 rounded-full bg-white/5 p-1" role="group" aria-label={t('kdsStation')}>
              {stations.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  aria-pressed={station === st.id}
                  onClick={() => pickStation(st.id)}
                  className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition ${
                    station === st.id ? 'bg-emerald-600 text-white' : 'text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {lang === 'en' ? st.name_en || st.name : st.name}
                </button>
              ))}
            </div>
          )}
          {station && (
            <button
              type="button"
              aria-pressed={ticketView}
              onClick={toggleTicketView}
              title={ar ? 'عرض التذاكر بدل بطاقات الطلبات' : 'Show station tickets instead of order cards'}
              className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition ${
                ticketView ? 'bg-sky-600 text-white' : 'bg-white/10 text-zinc-300 hover:bg-white/15'
              }`}
            >
              {ar ? 'تذاكر المحطة' : 'Station tickets'}
            </button>
          )}
          <BaristaReportButton dark />
          <button
            onClick={() => setPrinterOpen(true)}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-extrabold transition ${
              printer.mode === 'browser' ? 'bg-white/10 text-zinc-300 hover:bg-white/15' : 'bg-emerald-600 text-white'
            }`}
          >
            <AnimIcon name="printer" size={15} />
            <span>{printer.mode === 'browser' ? (ar ? 'الطابعة' : 'Printer') : (ar ? 'طابعة مربوطة' : 'Printer on')}</span>
          </button>
          <button
            onClick={toggleSound}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-extrabold transition ${
              soundOn ? 'bg-teal-600 text-white' : 'bg-white/10 text-zinc-300 hover:bg-white/15'
            }`}
          >
            <AnimIcon name={soundOn ? 'bell' : 'bell-off'} size={15} />
            <span>{soundOn ? t('muteSound') : t('enableSound')}</span>
          </button>
          {!isBarista && (
            <Link
              to="/dash"
              className="rounded-full bg-white/10 px-4 py-2 text-xs font-extrabold text-zinc-200 hover:bg-white/15"
            >
              {t('kdsExit')}
            </Link>
          )}
        </div>
      </header>

      {!isBarista && (
        <div className="px-5 pt-4">
          <StaffAlertsBanner onOrderUpdated={() => void load()} />
        </div>
      )}

      {!orders ? (
        <div className="grid place-items-center py-32">
          <Spinner />
        </div>
      ) : showTickets ? (
        openTickets.length === 0 ? (
          <div className="grid place-items-center py-36 text-center">
            <div>
              <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-emerald-500/15">
                <AnimatedCheck variant="stroke" tone="emerald" size={34} />
              </div>
              <p className="text-xl font-black text-zinc-300">
                {ar ? 'مفيش تذاكر مفتوحة على المحطة دي' : 'No open tickets on this station'}
              </p>
              <p className="mt-1 text-sm text-zinc-500">{stationName(station)}</p>
            </div>
          </div>
        ) : (
          <main className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {openTickets.map((tk) => {
              const elapsed = Math.max(0, Math.floor((now - tk.timer.started_at) / 1000));
              const mins = Math.floor(elapsed / 60);
              const secs = elapsed % 60;
              const lateTicket = tk.status === 'open' && mins >= tk.timer.target_minutes;
              const where =
                tk.service === 'takeaway'
                  ? ar ? 'تيك أواي' : 'Takeaway'
                  : tk.service === 'delivery'
                    ? ar ? 'توصيل' : 'Delivery'
                    : tk.table_number
                      ? `${ar ? 'ترابيزة' : 'Table'} ${tk.table_number}`
                      : ar ? 'طلب كاشير' : 'Counter POS';
              return (
                <article
                  key={tk.id}
                  className={`flex flex-col rounded-3xl border-2 p-5 shadow-2xl transition ${
                    lateTicket
                      ? 'border-amber-400/70 bg-amber-950/25'
                      : tk.status === 'ready'
                        ? 'border-emerald-500/60 bg-emerald-950/25'
                        : 'border-sky-500/40 bg-zinc-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xl font-black tracking-tight">{where}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-bold text-zinc-400">
                        <span className="font-mono">#{tk.order_no ?? tk.order_id.slice(-4)}</span>
                        <span>·</span>
                        <span>{tk.station_name}</span>
                        {tk.status === 'ready' && (
                          <span className="rounded-full bg-emerald-500/25 px-2 py-0.5 text-emerald-200">
                            {ar ? 'جاهزة' : 'Ready'}
                          </span>
                        )}
                      </div>
                    </div>
                    <div
                      className={`rounded-2xl px-3 py-1.5 text-center ${
                        lateTicket ? 'bg-amber-400 text-zinc-950' : 'bg-white/10 text-zinc-100'
                      }`}
                      aria-label={ar ? 'مؤقت التذكرة' : 'Ticket timer'}
                    >
                      <div className="font-mono text-xl font-black tabular-nums">
                        {mins}:{String(secs).padStart(2, '0')}
                      </div>
                      <div className="text-[10px] font-bold opacity-80">
                        {ar ? `الهدف ${tk.timer.target_minutes} د` : `target ${tk.timer.target_minutes}m`}
                      </div>
                    </div>
                  </div>
                  <ul className="mt-3 space-y-2">
                    {tk.lines.map((l) => (
                      <li key={l.index} className="rounded-2xl bg-white/5 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-base font-extrabold">
                              {lang === 'en' && l.name_en ? l.name_en : l.name}{' '}
                              <span className="text-emerald-300">×{l.qty}</span>
                            </div>
                            {l.options.length > 0 && <div className="text-xs text-zinc-400">{l.options.join(' · ')}</div>}
                            {l.note && <div className="text-xs font-bold text-amber-300">{l.note}</div>}
                          </div>
                          <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-black">
                            {lineLabel(l.status)}
                          </span>
                        </div>
                        <div className="mt-2 flex gap-2">
                          {(l.status === 'pending' || l.status === 'preparing') && (
                            <button
                              type="button"
                              onClick={() => void setTicketLine(tk, l.index, 'ready')}
                              disabled={busyId === tk.order_id}
                              className="flex-1 rounded-xl bg-emerald-600 py-1.5 text-xs font-black text-white transition active:scale-[0.98] disabled:opacity-50"
                            >
                              {ar ? 'جاهز' : 'Ready'}
                            </button>
                          )}
                          {l.status === 'ready' && canDeliver && (
                            <button
                              type="button"
                              onClick={() => void setTicketLine(tk, l.index, 'served')}
                              disabled={busyId === tk.order_id}
                              className="flex-1 rounded-xl bg-sky-600 py-1.5 text-xs font-black text-white transition active:scale-[0.98] disabled:opacity-50"
                            >
                              {ar ? 'اتسلّم' : 'Served'}
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {tk.status === 'open' && (
                    <button
                      type="button"
                      onClick={() => void readyTicket(tk)}
                      disabled={busyId === tk.order_id}
                      className="mt-3 w-full rounded-2xl bg-emerald-600 py-2.5 text-sm font-black text-white transition active:scale-[0.98] disabled:opacity-50"
                    >
                      {ar ? 'التذكرة كلها جاهزة' : 'Whole ticket ready'}
                    </button>
                  )}
                </article>
              );
            })}
          </main>
        )
      ) : active.length === 0 ? (
        <div className="grid place-items-center py-36 text-center">
          <div>
            <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-emerald-500/15">
              <AnimatedCheck variant="stroke" tone="emerald" size={34} />
            </div>
            <p className="text-xl font-black text-zinc-300">{t('kdsEmpty')}</p>
            <p className="mt-1 text-sm text-zinc-500">
              {live ? (ar ? 'اتصال لحظي مباشر' : 'Live connected') : (ar ? 'جاري التحديث…' : 'Syncing…')}
            </p>
          </div>
        </div>
      ) : (
        <main className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {active.map((o) => {
            const mine = myLines(o);
            const ageMin = Math.floor((now - o.created_at) / 60000);
            const late = o.status !== 'ready' && ageMin >= (o.eta_minutes || 15);
            const ring =
              o.status === 'pending'
                ? 'border-red-500/70 bg-red-950/35'
                : o.status === 'ready'
                  ? 'border-emerald-500/60 bg-emerald-950/25'
                  : o.pickup_called_at
                    ? 'border-emerald-400/70 bg-emerald-950/30'
                    : late
                      ? 'border-amber-400/70 bg-amber-950/25'
                      : 'border-sky-500/40 bg-zinc-900';

            const badge =
              o.service === 'takeaway'
                ? (ar ? 'تيك أواي' : 'Takeaway')
                : o.service === 'delivery'
                  ? (ar ? 'توصيل' : 'Delivery')
                  : o.service === 'pos' && !o.table_number
                    ? (ar ? 'طلب كاشير' : 'Counter POS')
                    : `${ar ? 'ترابيزة' : 'Table'} ${o.table_number ?? '—'}`;

            return (
              <article key={o.id} className={`flex flex-col rounded-3xl border-2 p-5 shadow-2xl transition ${ring}`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-2xl font-black tracking-tight">{badge}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-bold text-zinc-400">
                      <span className="font-mono">#{o.order_no ?? o.id.slice(-4)}</span>
                      <span>·</span>
                      <span>{timeAgo(lang, o.created_at, now)}</span>
                      {o.branch_name && <span className="rounded-full bg-white/10 px-2 py-0.5">{o.branch_name}</span>}
                      {o.pickup_called_at && o.status === 'preparing' && (
                        <span className="inline-flex animate-pulse items-center gap-1 rounded-full bg-emerald-500/25 px-2.5 py-0.5 text-emerald-200">
                          <AnimIcon name="bell" size={12} live />
                          <span>{ar ? 'تم نداء الويتر' : 'Pickup rung'}</span>
                        </span>
                      )}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-black tabular-nums ${
                      late ? 'bg-amber-400 text-zinc-950' : 'bg-white/10 text-zinc-200'
                    }`}
                  >
                    {ageMin} {t('min')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void printOne(o)}
                    disabled={printerBusy}
                    aria-label={ar ? 'طباعة تذكرة المطبخ' : 'Print kitchen ticket'}
                    title={ar ? 'طباعة تذكرة المطبخ' : 'Print kitchen ticket'}
                    className="rounded-full bg-white/10 p-2 text-zinc-200 transition hover:bg-white/20 active:scale-95 disabled:opacity-50"
                  >
                    <AnimIcon name="printer" size={15} />
                  </button>
                </div>

                <ul className="my-4 flex-1 space-y-2 border-y border-white/10 py-3">
                  {mine.map(({ it, index }) => {
                    const st = it.status || 'pending';
                    const dim = st === 'served' ? 'text-emerald-200/70 line-through' : st === 'voided' ? 'text-zinc-500 line-through' : '';
                    return (
                      <li key={index} className="rounded-2xl bg-white/[0.04] px-2.5 py-2">
                        <div className="flex items-baseline gap-2.5 text-lg font-extrabold leading-snug">
                          <span className="inline-grid min-w-[2.1rem] place-items-center rounded-xl bg-white/15 px-2 py-0.5 font-black tabular-nums text-amber-300">
                            {it.qty}×
                          </span>
                          <div className={`min-w-0 flex-1 ${dim}`}>
                            <div>{lang === 'en' && it.name_en ? it.name_en : it.name}</div>
                            {it.options.length > 0 && (
                              <div className="text-xs font-bold text-zinc-400">
                                {it.options.map((op) => op.option_name).join('، ')}
                              </div>
                            )}
                            {it.note && (
                              <div className="mt-1 inline-flex items-start gap-1 rounded-lg bg-amber-400/20 px-2 py-0.5 text-xs font-black text-amber-200">
                                <span>{it.note}</span>
                              </div>
                            )}
                            {st === 'voided' && it.voided_reason && (
                              <div className="mt-1 text-xs font-bold text-zinc-500">{it.voided_reason}</div>
                            )}
                          </div>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${LINE_TONE[st] || 'bg-white/10 text-zinc-300'}`}>
                            {lineLabel(st)}
                          </span>
                        </div>
                        {st !== 'served' && st !== 'voided' && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {st === 'pending' && canSetReady && (
                              <button
                                type="button"
                                disabled={busyId === o.id}
                                onClick={() => setLine(o, index, 'preparing')}
                                className="rounded-xl bg-white/10 px-3 py-1.5 text-xs font-extrabold text-zinc-100 transition hover:bg-white/20 disabled:opacity-50"
                              >
                                {t('kdsLineStart')}
                              </button>
                            )}
                            {(st === 'pending' || st === 'preparing') && canSetReady && (
                              <button
                                type="button"
                                disabled={busyId === o.id}
                                onClick={() => setLine(o, index, 'ready')}
                                className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                              >
                                {t('kdsLineReady')}
                              </button>
                            )}
                            {st === 'ready' && canDeliver && (
                              <button
                                type="button"
                                disabled={busyId === o.id}
                                onClick={() => setLine(o, index, 'served')}
                                className="rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-sky-500 disabled:opacity-50"
                              >
                                {t('kdsLineServe')}
                              </button>
                            )}
                            {canVoid && (
                              <button
                                type="button"
                                disabled={busyId === o.id}
                                onClick={() => {
                                  setVoidReason('');
                                  setVoidTarget({ order: o, index, name: it.name });
                                }}
                                className="rounded-xl bg-red-600/20 px-3 py-1.5 text-xs font-extrabold text-red-200 transition hover:bg-red-600/30 disabled:opacity-50"
                              >
                                {t('kdsLineVoid')}
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>

                {o.note && (
                  <p className="mb-3 flex items-start gap-2 rounded-2xl bg-amber-400/15 px-3.5 py-2.5 text-sm font-bold text-amber-200">
                    <AnimIcon name="pencil" size={16} className="mt-0.5 shrink-0" />
                    <span>{o.note}</span>
                  </p>
                )}

                {o.status === 'pending' && canAccept && (
                  <div>
                    <div className="mb-1.5 text-xs font-extrabold text-zinc-400">{t('kdsAcceptIn')}</div>
                    <div className="grid grid-cols-4 gap-2">
                      {[10, 15, 20, 30].map((m) => (
                        <button
                          key={m}
                          disabled={busyId === o.id}
                          onClick={() => accept(o, m)}
                          className="rounded-2xl bg-teal-600 py-3.5 text-base font-black text-white shadow-lg transition active:scale-95 disabled:opacity-50"
                        >
                          {m}
                          <span className="block text-[10px] font-bold opacity-80">{t('min')}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {o.status !== 'pending' && (
                  <div className="space-y-2">
                    {canSetReady && mine.some(({ it }) => ['pending', 'preparing'].includes(it.status || 'pending')) && (
                      <button
                        disabled={busyId === o.id}
                        onClick={() => setMany(o, 'ready')}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 py-3.5 text-base font-black text-white shadow-lg transition active:scale-[0.98] disabled:opacity-50"
                      >
                        <AnimatedCheck variant="stroke" tone="white" size={20} />
                        <span>{t('kdsReadyAll')}</span>
                      </button>
                    )}
                    {canDeliver && mine.some(({ it }) => (it.status || 'pending') === 'ready') && (
                      <button
                        disabled={busyId === o.id}
                        onClick={() => setMany(o, 'served')}
                        className="flex w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 py-3.5 text-base font-black text-white shadow-lg transition active:scale-[0.98] disabled:opacity-50"
                      >
                        <AnimatedCheck variant="stroke" tone="white" size={20} />
                        <span>{t('kdsServeAll')}</span>
                      </button>
                    )}
                    {!canDeliver && mine.every(({ it }) => ['ready', 'served', 'voided'].includes(it.status || 'pending')) && (
                      <div className="rounded-2xl bg-emerald-500/15 py-3 text-center text-sm font-extrabold text-emerald-300">
                        {ar ? 'جاهز — في انتظار الويتر يستلمه' : 'Ready — waiting for the waiter'}
                      </div>
                    )}
                    {canCallPickup && ringButton(o)}
                  </div>
                )}
              </article>
            );
          })}
        </main>
      )}

      <Modal
        open={Boolean(voidTarget)}
        onClose={() => {
          setVoidTarget(null);
          setVoidReason('');
        }}
        title={`${t('kdsVoidTitle')}${voidTarget ? ` · ${voidTarget.name}` : ''}`}
      >
        <div className="space-y-3">
          <label className="block text-xs font-extrabold text-stone-500">
            <span className="mb-1 block">{t('kdsVoidWhy')}</span>
            <input
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              maxLength={200}
              className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm font-semibold text-stone-800 outline-none focus:ring-2 focus:ring-red-500/30"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void confirmVoid()}
              className="flex-1 rounded-2xl bg-red-600 py-2.5 text-sm font-extrabold text-white"
            >
              {t('kdsVoidConfirm')}
            </button>
            <button
              type="button"
              onClick={() => {
                setVoidTarget(null);
                setVoidReason('');
              }}
              className="rounded-2xl bg-stone-100 px-4 py-2.5 text-sm font-extrabold text-stone-600"
            >
              {ar ? 'رجوع' : 'Cancel'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={printerOpen} onClose={() => setPrinterOpen(false)} title={ar ? 'طابعة المطبخ' : 'Kitchen printer'}>
        <div className="space-y-3 text-sm">
          <p className="text-xs font-bold text-stone-500">
            {ar
              ? 'الإعداد ده بيتحفظ على الشاشة دي بس. لو مفيش طابعة، التذكرة بتتطبع من نافذة المتصفح كخطة بديلة.'
              : 'This setting is saved on this screen only. With no printer, tickets print through the browser dialog as a fallback.'}
          </p>
          <p className="rounded-xl bg-teal-50 px-3 py-2 text-xs font-extrabold text-teal-800">
            {t('kdsPrintsFor')}: {station ? stationName(station) : t('kdsAllStations')}
          </p>
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-stone-100 p-1" role="group" aria-label={ar ? 'طريقة الطباعة' : 'Print method'}>
            {(['browser', 'usb', 'bridge'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={printer.mode === m}
                onClick={() => setPrinter(savePrinterConfig({ mode: m }))}
                className={`rounded-xl px-2 py-2 text-xs font-extrabold transition ${printer.mode === m ? 'bg-white text-teal-800 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}
              >
                {m === 'browser' ? (ar ? 'المتصفح' : 'Browser') : m === 'usb' ? 'USB' : (ar ? 'جسر شبكة' : 'Network bridge')}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-stone-100 p-1" role="group" aria-label={ar ? 'شكل التذكرة' : 'Ticket format'}>
            {(['raster', 'text'] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={(printer.format || 'raster') === f}
                onClick={() => setPrinter(savePrinterConfig({ format: f }))}
                className={`rounded-xl px-2 py-2 text-xs font-extrabold transition ${(printer.format || 'raster') === f ? 'bg-white text-teal-800 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}
              >
                {f === 'raster' ? (ar ? 'صورة (عربي كامل)' : 'Image (full Arabic)') : (ar ? 'نص' : 'Text')}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-stone-100 p-1" role="group" aria-label={ar ? 'عرض الورق' : 'Paper width'}>
            {[576, 384].map((w) => (
              <button
                key={w}
                type="button"
                aria-pressed={Number(printer.widthDots) === w}
                onClick={() => setPrinter(savePrinterConfig({ widthDots: w }))}
                className={`rounded-xl px-2 py-2 text-xs font-extrabold transition ${Number(printer.widthDots) === w ? 'bg-white text-teal-800 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}
              >
                {w === 576 ? (ar ? '80 مم' : '80 mm') : (ar ? '58 مم' : '58 mm')}
              </button>
            ))}
          </div>

          {printer.mode === 'usb' && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => void connectPrinter()}
                disabled={printerBusy || !usbSupported()}
                className="w-full rounded-2xl bg-teal-700 py-2.5 text-sm font-extrabold text-white disabled:opacity-50"
              >
                {usbSupported() ? (ar ? 'اربط طابعة USB' : 'Connect USB printer') : (ar ? 'المتصفح ده مش بيدعم USB' : 'This browser has no WebUSB')}
              </button>
              <p className="text-[11px] font-bold text-stone-400">
                {ar ? 'يشتغل على Chrome أو Edge، والطابعة لازم تكون ESC/POS مباشرة على USB.' : 'Works in Chrome or Edge; the printer must speak ESC/POS over USB.'}
              </p>
            </div>
          )}

          {printer.mode === 'bridge' && (
            <label className="block text-xs font-extrabold text-stone-500">
              <span className="mb-1 block">{ar ? 'عنوان الجسر المحلي' : 'Local bridge URL'}</span>
              <input
                value={printer.bridgeUrl}
                onChange={(e) => setPrinter(savePrinterConfig({ bridgeUrl: e.target.value }))}
                placeholder="http://192.168.1.50:9100/print"
                dir="ltr"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm font-semibold text-stone-800 outline-none focus:ring-2 focus:ring-teal-500/30"
              />
              <span className="mt-1 block text-[11px] font-bold text-stone-400">
                {ar ? 'خدمة صغيرة على شبكة المحل بتستقبل بايتات ESC/POS وتمررها للطابعة. لازم الخدمة تشتغل على منفذ 9100، لأن حماية الصفحة بتمنع أي منفذ تاني.' : 'A small service on the shop network that receives raw ESC/POS bytes and forwards them to the printer. It must listen on port 9100: the page security policy blocks other ports.'}
              </span>
            </label>
          )}

          <label className="flex items-center gap-2 text-xs font-extrabold text-stone-600">
            <input
              type="checkbox"
              checked={printer.auto}
              onChange={(e) => setPrinter(savePrinterConfig({ auto: e.target.checked }))}
              className="h-4 w-4"
            />
            <span>{ar ? 'اطبع كل طلب جديد تلقائيًا' : 'Print every new order automatically'}</span>
          </label>

          {printer.mode !== 'browser' && orders && orders[0] && (
            <button
              type="button"
              onClick={() => void printOne(orders[0])}
              disabled={printerBusy}
              className="w-full rounded-2xl bg-stone-900 py-2.5 text-sm font-extrabold text-white disabled:opacity-50"
            >
              {ar ? 'طباعة تجريبية لآخر طلب' : 'Test print on the latest order'}
            </button>
          )}
        </div>
      </Modal>
    </div>
  );
}
