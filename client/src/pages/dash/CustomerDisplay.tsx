import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../../lib/api';
import { dashT, money } from '../../lib/i18n';
import { useDashLang, useDocDir } from '../../stores/dashlang';
import { useAuth, currentMembership} from '../../stores/auth';
import { useOrdersLive, Order } from '../../hooks/useOrdersLive';
import { AnimIcon, AnimatedCheck, Err, LivePulseDot } from '../../components/ui';

/** شارة العمر — لونها يشتد كلما طال الانتظار */
function ageChip(ms: number, lang: 'ar' | 'en') {
  const m = Math.max(0, Math.floor(ms / 60000));
  const tone =
    m < 5 ? 'bg-emerald-500/20 text-emerald-300' : m < 10 ? 'bg-amber-500/20 text-amber-300' : 'bg-red-500/20 text-red-300 animate-pulse';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-lg font-black ${tone}`}>
      <AnimIcon name="timer" size={18} />
      <span>{m} {lang === 'ar' ? 'د' : 'm'}</span>
    </span>
  );
}

/**
 * شاشة الكاونتر (Customer Display — ميزة FoodScan v2.0 بنسختنا):
 * شاشة تُعلَّق على الكاونتر/الترابيزة الكبيرة تعرض الطلبات الجارية لحظيًا
 * ببطاقات عملاقة للزبائن: الانتظار → قيد التحضير بالوقت المتوقع → جاهز للتسليم.
 * قراءة فقط (بلا أزرار) — بجلسة الموظف نفسها، وتُحدَّث لحظيًا عبر useOrdersLive.
 */
export default function CustomerDisplay() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  useDocDir(lang);
  const navigate = useNavigate();
  const session = useAuth((s) => s.session);
  const currency = useAuth((s) => currentMembership(s.me, s.shopId)?.shop.currency) || 'EGP';
  const { orders, error } = useOrdersLive();
  const [now, setNow] = useState(Date.now());
  const boardRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!session) navigate('/dash/login', { replace: true });
  }, [session, navigate]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(tick);
  }, []);

  const pending = (orders || []).filter((o) => o.status === 'pending');
  const preparing = (orders || []).filter((o) => o.status === 'preparing');
  const ready = (orders || []).filter((o) => o.status === 'ready');
  const empty = orders && orders.length === 0;

  const Card = ({ o, tone, title }: { o: Order; tone: string; title: React.ReactNode }) => (
    <motion.div
      layout
      initial={reduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
      transition={reduced ? { duration: 0.1 } : { type: 'spring', bounce: 0, duration: 0.34 }}
      className={`flex min-w-[280px] flex-1 flex-col gap-2 rounded-[26px] p-5 ${tone}`}
    >
      <div className="flex items-center justify-between">
        <p className="inline-flex items-center gap-2 text-2xl font-black tracking-tight">
          {o.table_number ? (
            <>
              <AnimIcon name="table" size={22} />
              <span>{t('table')} {o.table_number}</span>
            </>
          ) : o.service === 'delivery' ? (
            <AnimIcon name="delivery" size={24} />
          ) : o.service === 'takeaway' ? (
            <AnimIcon name="takeaway" size={24} />
          ) : (
            <AnimIcon name="cart" size={24} />
          )}
        </p>
        {ageChip(now - o.created_at, lang)}
      </div>
      <p className="text-sm font-black opacity-70">#{o.order_no ?? String(o.id).slice(-4)}</p>
      <p className="mt-1 inline-flex items-center gap-2 text-lg font-black">{title}</p>
      {o.status === 'preparing' && o.eta_minutes ? (
        <p className="inline-flex items-center gap-2 text-3xl font-black">
          <AnimIcon name="hourglass" size={26} live />
          <span>{o.eta_minutes} {lang === 'ar' ? 'دقيقة' : 'min'}</span>
        </p>
      ) : null}
      <p className="mt-auto text-xl font-black opacity-90">{money(lang, o.total, currency)}</p>
    </motion.div>
  );

  return (
    <div className="min-h-dvh bg-[#05070c] p-5 text-stone-50">
      <header className="mb-5 flex items-center justify-between">
        <h1 className="inline-flex items-center gap-2.5 text-2xl font-black tracking-tight">
          <AnimIcon name="monitor" size={24} className="text-teal-400" />
          <span>{t('displayTitle')}</span>
        </h1>
        <span className="hidden text-xs font-bold text-stone-500 sm:block">{t('displayHint')}</span>
      </header>
      {error ? <p className="rounded-2xl bg-red-500/20 px-4 py-3 text-sm font-bold text-red-300">{String(error)}</p> : null}
      {empty && (
        <div className="flex min-h-[60dvh] items-center justify-center">
          <p className="text-2xl font-black text-stone-600">{t('displayEmpty')}</p>
        </div>
      )}
      <div ref={boardRef} className="grid gap-5 md:grid-cols-3">
        <div className="flex flex-col gap-3">
          <h2 className="inline-flex items-center gap-2 text-lg font-black text-amber-300">
            <LivePulseDot tone="amber" size={11} />
            <span>{t('displayWaiting')} ({pending.length})</span>
          </h2>
          <AnimatePresence mode="popLayout">
            {pending.map((o) => (
              <Card key={o.id} o={o} tone="bg-[#0b0d13] border border-amber-500/30" title={<><AnimIcon name="hourglass" size={18} live /><span>{t('displayWaiting')}</span></>} />
            ))}
          </AnimatePresence>
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="inline-flex items-center gap-2 text-lg font-black text-sky-300">
            <AnimIcon name="chef" size={19} live={preparing.length > 0} />
            <span>{t('displayPreparing')} ({preparing.length})</span>
          </h2>
          <AnimatePresence mode="popLayout">
            {preparing.map((o) => (
              <Card key={o.id} o={o} tone="bg-[#0b0d13] border border-sky-500/30" title={<><AnimIcon name="chef" size={18} live /><span>{t('displayPreparing')}</span></>} />
            ))}
          </AnimatePresence>
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="inline-flex items-center gap-2 text-lg font-black text-emerald-300">
            <AnimatedCheck variant="badge" tone="emerald" size={22} />
            <span>{t('displayReady')} ({ready.length})</span>
          </h2>
          <AnimatePresence mode="popLayout">
            {ready.map((o) => (
              <Card
                key={o.id}
                o={o}
                tone="bg-emerald-950 border border-emerald-500/40"
                title={
                  <>
                    <AnimatedCheck variant="celebrate" tone="emerald" size={22} />
                    <span>{t('displayReady')}</span>
                  </>
                }
              />
            ))}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
