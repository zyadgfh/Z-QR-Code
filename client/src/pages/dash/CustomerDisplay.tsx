import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../../lib/api';
import { dashT, money } from '../../lib/i18n';
import { useDashLang, useDocDir } from '../../stores/dashlang';
import { useAuth } from '../../stores/auth';
import { useOrdersLive, Order } from '../../hooks/useOrdersLive';
import { Err } from '../../components/ui';

/** شارة العمر — لونها يشتد كلما طال الانتظار */
function ageChip(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60000));
  const tone =
    m < 5 ? 'bg-emerald-500/20 text-emerald-300' : m < 10 ? 'bg-amber-500/20 text-amber-300' : 'bg-red-500/20 text-red-300 animate-pulse';
  return <span className={`rounded-full px-4 py-1.5 text-lg font-black ${tone}`}>⏱ {m} د</span>;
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
  const token = useAuth((s) => s.token);
  const currency = useAuth((s) => s.me?.memberships[0]?.shop.currency) || 'EGP';
  const { orders, error } = useOrdersLive();
  const [now, setNow] = useState(Date.now());
  const boardRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!token) navigate('/dash/login', { replace: true });
  }, [token, navigate]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(tick);
  }, []);

  const pending = (orders || []).filter((o) => o.status === 'pending');
  const preparing = (orders || []).filter((o) => o.status === 'preparing');
  const ready = (orders || []).filter((o) => o.status === 'ready');
  const empty = orders && orders.length === 0;

  const Card = ({ o, tone, title }: { o: Order; tone: string; title: string }) => (
    <motion.div
      layout
      initial={reduced ? { opacity: 1 } : { opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.95 }}
      transition={reduced ? { duration: 0.1 } : { type: 'spring', bounce: 0, duration: 0.34 }}
      className={`flex min-w-[280px] flex-1 flex-col gap-2 rounded-[26px] p-5 ${tone}`}
    >
      <div className="flex items-center justify-between">
        <p className="text-2xl font-black tracking-tight">
          {o.table_number ? `🪑 ${t('table')} ${o.table_number}` : o.service === 'delivery' ? '🛵' : o.service === 'takeaway' ? '🥡' : '🛒'}
        </p>
        {ageChip(now - o.created_at)}
      </div>
      <p className="text-sm font-black opacity-70">#{String(o.id).slice(-4)}</p>
      <p className="mt-1 text-lg font-black">{title}</p>
      {o.status === 'preparing' && o.eta_minutes ? (
        <p className="text-3xl font-black">⏳ {o.eta_minutes} {lang === 'ar' ? 'دقيقة' : 'min'}</p>
      ) : null}
      <p className="mt-auto text-xl font-black opacity-90">{money(lang, o.total, currency)}</p>
    </motion.div>
  );

  return (
    <div className="min-h-dvh bg-stone-950 p-5 text-stone-50">
      <header className="mb-5 flex items-center justify-between">
        <h1 className="text-2xl font-black tracking-tight">🖥 {t('displayTitle')}</h1>
        <span className="text-xs font-bold text-stone-500">{t('displayHint')}</span>
      </header>
      {error ? <p className="rounded-2xl bg-red-500/20 px-4 py-3 text-sm font-bold text-red-300">{String(error)}</p> : null}
      {empty && (
        <div className="flex min-h-[60dvh] items-center justify-center">
          <p className="text-2xl font-black text-stone-600">{t('displayEmpty')}</p>
        </div>
      )}
      <div ref={boardRef} className="grid gap-5 md:grid-cols-3">
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-black text-amber-300">🆕 {t('displayWaiting')} ({pending.length})</h2>
          <AnimatePresence mode="popLayout">
            {pending.map((o) => (
              <Card key={o.id} o={o} tone="bg-stone-900 border border-amber-500/30" title={`🙋 ${t('displayWaiting')}`} />
            ))}
          </AnimatePresence>
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-black text-sky-300">👨‍🍳 {t('displayPreparing')} ({preparing.length})</h2>
          <AnimatePresence mode="popLayout">
            {preparing.map((o) => (
              <Card key={o.id} o={o} tone="bg-stone-900 border border-sky-500/30" title={`👨‍🍳 ${t('displayPreparing')}`} />
            ))}
          </AnimatePresence>
        </div>
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-black text-emerald-300">✅ {t('displayReady')} ({ready.length})</h2>
          <AnimatePresence mode="popLayout">
            {ready.map((o) => (
              <Card key={o.id} o={o} tone="bg-emerald-950 border border-emerald-500/40" title={t('displayReady')} />
            ))}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
