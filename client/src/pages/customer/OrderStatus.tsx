import { useEffect, useRef, useState } from 'react';
import { brandStyle } from '../../lib/brand';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { readClientToken, deviceId } from '../../lib/clientSession';
import { readCustomerName, readCustomerPhone } from '../../lib/customerPhone';
import { custT, money, Lang } from '../../lib/i18n';
import {
  AnimIcon,
  AnimatedCheck,
  AnimatedStar,
  PebbleRating,
  SocialBrandIcon,
  Spinner,
  StepTrack,
} from '../../components/ui';
import { popIn, haloPulse } from '../../lib/anim';
import { playAlertIfEnabled } from '../../lib/sound';
import ChatWidget from '../../components/ChatWidget';
import WaiterCall from '../../components/WaiterCall';
import SessionBill from '../../components/SessionBill';
import { visibleInterval } from '../../lib/visiblePoll';
import { pollMs, useLiveRef, useSignal } from '../../lib/signal';

type Status = {
  /** معرّف إشارة الطلب اللحظية في Firestore */
  signal?: string;
  id: string;
  state: 'waiting' | 'accepted' | 'cancelled';
  /** INC-02: المرحلة التفصيلية — خوادم أقدم لا ترسلها فنستنتجها من state */
  stage?: 'waiting' | 'preparing' | 'ready' | 'done' | 'cancelled';
  cancel_reason?: string | null;
  eta_minutes: number | null;
  created_at: number;
  table_number: number;
  service?: 'dine_in' | 'takeaway' | 'delivery';
  branch_name: string | null;
  customer_phone: string | null;
  points_earned?: number;
  loyalty_discount: number;
  tip: number;
  tax_percent: number;
  tax_total: number;
  rating: { stars: number; comment: string } | null;
  total: number;
  payment_status?: 'paid' | 'unpaid' | 'refunded';
  items: {
    name: string;
    name_en: string | null;
    qty: number;
    unit_price: number;
    note?: string | null;
    options: { group_name: string; option_name: string; price_delta: number }[];
    line_total: number;
    /** حالة الصنف نفسه: بيتحضّر/جاهز/اتقدم — الطلب بيتسلّم صنف صنف */
    status?: 'pending' | 'preparing' | 'ready' | 'served' | 'voided';
  }[];
  progress?: { total: number; pending: number; preparing: number; ready: number; served: number; voided: number };
  note: string;
  shop: { name: string; phone: string; menu_language: Lang; currency?: string } | null;
};

/** متابعة حالة الطلب — العميل يرى الانتظار أو القبول بالوقت المتوقع فقط،
 *  وبعد 3 دقائق بلا قبول تظهر رسالة الانشغال برقم المحل (الطلب يظل صالحًا). */
export default function OrderStatus() {
  const { slug = '', orderId = '' } = useParams();
  const clientToken = readClientToken('order', orderId);
  const [st, setSt] = useState<Status | null>(null);
  const [gone, setGone] = useState(false);
  const [now, setNow] = useState(Date.now());
  // تسجيل هاتف الزبون الجالس (F-17) لكسب النقاط
  const [regPhone, setRegPhone] = useState('');
  const [phoneSaved, setPhoneSaved] = useState(false);
  // تقييم الطلب (D6) — مرة واحدة
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [rateSent, setRateSent] = useState(false);
  const [rateErr, setRateErr] = useState<string | null>(null);

  const checkRef = useRef<HTMLParagraphElement>(null);
  const busyRef = useRef<HTMLDivElement>(null);
  const pulsedBusy = useRef(false);
  const pulseMM = useRef<{ revert: () => void } | null>(null);
  const poppedCheck = useRef(false);

  // لغة الزائر اللي اختارها من المنيو (أو ?lang= في اللينك) قبل لغة المحل الافتراضية
  const guestLang =
    (localStorage.getItem('qm-cust-lang') as Lang | null) ||
    (new URLSearchParams(location.search).get('lang') as Lang | null);
  const lang = (guestLang || st?.shop?.menu_language || 'ar') as Lang;
  const t = custT(lang);

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  const prevStateRef = useRef<NonNullable<Status['stage']> | null>(null);

  // إشارة الطلب اللحظية: القبول والجاهزية والإلغاء بيظهروا فورًا، والاستطلاع احتياطي كل 30 ثانية
  const reloadRef = useRef<() => void>(() => {});
  const stopPollRef = useRef<ReturnType<typeof visibleInterval> | null>(null);
  // بنسمع لحد ما الطلب يخلص أو يتلغي
  const finished = !st || st.state === 'cancelled' || st.stage === 'done';
  const live = useSignal(finished ? null : st?.signal, () => reloadRef.current());
  const liveRef = useLiveRef(live, () => stopPollRef.current?.reschedule());

  useEffect(() => {
    let alive = true;
    const load = () =>
      api<Status>(`/api/public/orders/${orderId}`, { clientToken: deviceId() })
        .then((d) => {
          if (!alive) return;
          const stage = d.stage || (d.state === 'accepted' ? 'preparing' : d.state);
          // تنبيه صوتي عند كل انتقال مهم: قبول، جاهز، إلغاء
          if (prevStateRef.current && prevStateRef.current !== stage && stage !== 'done') {
            playAlertIfEnabled();
          }
          prevStateRef.current = stage;
          setSt(d);
        })
        .catch(() => alive && setGone(true));
    reloadRef.current = () => void load();
    load();
    const stopPoll = visibleInterval(load, () => pollMs(liveRef.current, 5000));
    stopPollRef.current = stopPoll;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive = false;
      reloadRef.current = () => {};
      stopPoll();
      stopPollRef.current = null;
      clearInterval(tick);
    };
  }, [orderId, liveRef]);

  const elapsedSec = Math.floor((now - (st?.created_at || now)) / 1000);
  const showBusy = st?.state === 'waiting' && elapsedSec >= 180;

  // جملة الحالة اللي تتقال لقارئ الشاشة لما الطلب يتغيّر (بلا أي تغيير بصري)
  const stage = st ? stageOf(st) : null;
  const stateAnnouncement = !st
    ? ''
    : st.state === 'cancelled'
      ? lang === 'ar' ? 'تم إلغاء الطلب' : 'Your order was cancelled'
      : stage === 'ready'
        ? lang === 'ar' ? 'طلبك جاهز' : 'Your order is ready'
        : stage === 'done'
          ? lang === 'ar' ? 'تم تسليم الطلب — بالهنا والشفا' : 'Order delivered — enjoy'
          : stage === 'preparing'
            ? lang === 'ar' ? 'المحل قبل طلبك وبدأ التحضير' : 'The café accepted your order and started preparing it'
            : showBusy
              ? lang === 'ar' ? 'المحل لسه مشغول — لو اتأخر كلمهم من زر واتساب' : 'The café is still busy — call them from the WhatsApp button if it takes long'
              : lang === 'ar' ? 'تم إرسال طلبك — في انتظار قبول المحل' : 'Order sent — waiting for the café to accept it';

  // نبضة هالة على بطاقة الانشغال + نبضة مرنة لأيقونة النجاح
  useEffect(() => {
    if (showBusy && !pulsedBusy.current) {
      pulsedBusy.current = true;
      pulseMM.current = busyRef.current ? haloPulse(busyRef.current) : null;
    }
    if (st?.state === 'accepted' && !poppedCheck.current) {
      poppedCheck.current = true;
      const mm = popIn(checkRef.current);
      return () => mm?.revert();
    }
  }, [showBusy, st?.state]);
  useEffect(() => () => pulseMM.current?.revert(), []);

  if (gone)
    return (
      <div dir="rtl" className="tint-scope flex min-h-dvh items-center justify-center bg-grouped p-6 text-center" style={brandStyle(slug)}>
        <p className="font-bold text-stone-500">لم يتم العثور على هذا الطلب</p>
      </div>
    );
  if (!st) return <Spinner />;

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="tint-scope mx-auto min-h-dvh w-full max-w-lg bg-grouped sm:max-w-xl lg:max-w-2xl pb-10" style={brandStyle(slug)}>
      <a
        href="#order-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[90] focus:rounded-full focus:bg-teal-700 focus:px-4 focus:py-2 focus:text-sm focus:font-extrabold focus:text-white"
      >
        {lang === 'ar' ? 'تخطَّ إلى حالة الطلب' : 'Skip to order status'}
      </a>
      <header className="glass sticky top-0 z-30 flex items-center gap-3 px-4 py-3">
        <Link to={`/${slug}${st.table_number ? `/t/${st.table_number}` : ''}`} className="rounded-full bg-white/80 px-3 py-1.5 text-sm font-bold text-stone-600 shadow-sm backdrop-blur">
          ‹ {t('back')}
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-[16px] font-extrabold text-stone-900 sm:text-[17px]">{st.shop?.name}</h1>
        {st.branch_name && (
          <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-3 py-1 text-xs font-extrabold text-stone-600 shadow-sm backdrop-blur">
            <AnimIcon name="building" size={13} />
            <span>{st.branch_name}</span>
          </span>
        )}
        <span className="inline-flex items-center gap-1 rounded-full bg-teal-700 px-3 py-1 text-xs font-extrabold text-white">
          {st.table_number ? (
            `${t('table')} ${st.table_number}`
          ) : st.service === 'delivery' ? (
            <AnimIcon name="delivery" size={14} />
          ) : st.service === 'takeaway' ? (
            <AnimIcon name="takeaway" size={14} />
          ) : (
            ''
          )}
        </span>
      </header>

      <main id="order-main" className="p-4">
        {/* إعلان حالة الطلب: الحالة بتتغير تلقائيًا من السيرفر، فبننطقها بدل ما تتغير في صمت */}
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {stateAnnouncement}
        </p>
        <div
          ref={busyRef}
          className={`rounded-[28px] border p-6 text-center shadow-apple ${
            st.state === 'cancelled' ? 'border-red-200 bg-red-50' : showBusy ? 'border-amber-200 bg-amber-50' : st.state === 'waiting' ? 'border-black/[0.04] bg-white' : 'border-transparent bg-gradient-to-b from-teal-600 to-teal-800 text-white'
          }`}
        >
          {st.state === 'cancelled' ? (
            <>
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-red-100 text-red-700">
                <AnimIcon name="warning" size={24} />
              </div>
              <p className="text-lg font-extrabold text-red-800">{lang === 'ar' ? 'نعتذر، تم إلغاء طلبك' : 'Sorry, your order was cancelled'}</p>
              {st.cancel_reason && <p className="mt-1 text-sm font-bold text-red-700">{st.cancel_reason}</p>}
              {st.shop?.phone && <p className="mt-2 text-xs font-bold text-red-600">{lang === 'ar' ? 'للاستفسار:' : 'Questions:'} {st.shop.phone}</p>}
            </>
          ) : st.state === 'waiting' ? (
            <>
              {!showBusy && (
                <>
                  <div className="mx-auto mb-3 h-10 w-10 animate-spin rounded-full border-[3px] border-stone-200 border-t-teal-700" />
                  <p className="text-lg font-extrabold text-stone-700">{t('waiting')}</p>
                </>
              )}
              {showBusy && (
                <>
                  <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-800">
                    <AnimIcon name="phone" size={24} live />
                  </div>
                  <p className="text-lg font-extrabold text-amber-900">{custT(lang)('busy', { phone: st.shop?.phone || '' })}</p>
                </>
              )}
            </>
          ) : (
            <>
              <div ref={checkRef} className="mx-auto mb-3 flex justify-center">
                <AnimatedCheck variant="celebrate" tone="white" size={56} />
              </div>
              {stageOf(st) === 'ready' ? (
                <>
                  <p className="text-lg font-extrabold">{lang === 'ar' ? 'طلبك جاهز!' : 'Your order is ready!'}</p>
                  <p className="mt-1 text-sm font-bold text-white/90">
                    {st.service === 'delivery'
                      ? lang === 'ar' ? 'في الطريق إليك' : 'On its way to you'
                      : st.table_number
                        ? lang === 'ar' ? `سيُقدَّم لك على ترابيزة ${st.table_number}` : `Being served to table ${st.table_number}`
                        : lang === 'ar' ? 'تفضل باستلامه الآن' : 'Please pick it up now'}
                  </p>
                </>
              ) : stageOf(st) === 'done' ? (
                <p className="text-lg font-extrabold">{lang === 'ar' ? 'تم التسليم — بالهنا والشفا' : 'Delivered — enjoy!'}</p>
              ) : (
                <p className="text-lg font-extrabold">{custT(lang)('accepted', { n: st.eta_minutes ?? '?' })}</p>
              )}
            </>
          )}
        </div>

        {st.state !== 'cancelled' && <StepTrack
          activeStep={{ waiting: 0, preparing: 1, ready: 2, done: 3, cancelled: 0 }[stageOf(st)]}
          labels={
            lang === 'ar'
              ? ['تم الإرسال', 'يُحضّر', 'جاهز', st.service === 'delivery' ? 'تم التوصيل' : 'تم التسليم']
              : ['Sent', 'Preparing', 'Ready', st.service === 'delivery' ? 'Delivered' : 'Served']
          }
        />}

        {/* ملخص الطلب */}
        <div className="mt-4 rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-apple">
          <h2 className="mb-2 flex items-center justify-between gap-2 text-sm font-extrabold text-stone-500">
            <span>{t('yourOrder')}</span>
            {/* العدّاد dir=ltr عشان «1 / 2» ما يتقلبش في RTL */}
            {st.progress && st.progress.total > 1 && st.state !== 'cancelled' && (
              <span dir="ltr" className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-stone-600">
                {st.progress.served + st.progress.voided} / {st.progress.total}
              </span>
            )}
          </h2>
          <div className="space-y-1.5">
            {st.items.map((it, i) => (
              <div key={i} className="flex items-start justify-between gap-2 text-sm">
                <span className="min-w-0">
                  <span className={`font-bold ${it.status === 'voided' ? 'text-stone-400 line-through' : 'text-stone-800'}`}>
                    {it.qty} × {lang === 'en' && it.name_en ? it.name_en : it.name}
                  </span>
                  {it.options.length > 0 && (
                    <span className="block text-xs text-stone-500">
                      {it.options.map((o) => o.option_name).join(' · ')}
                    </span>
                  )}
                  {it.note && (
                    <span className="mt-0.5 block rounded-lg bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">
                      {it.note}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="qm-price text-sm">{money(lang, it.line_total, st.shop?.currency)}</span>
                  {it.status && it.status !== 'pending' && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        it.status === 'served'
                          ? 'bg-emerald-100 text-emerald-800'
                          : it.status === 'ready'
                            ? 'bg-teal-100 text-teal-800'
                            : it.status === 'voided'
                              ? 'bg-stone-200 text-stone-600'
                              : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {it.status === 'served'
                        ? t('lineServed')
                        : it.status === 'ready'
                          ? t('lineReady')
                          : it.status === 'voided'
                            ? t('lineVoided')
                            : t('linePreparing')}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
          {st.note && (
            <p className="mt-2 inline-flex w-full items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
              <AnimIcon name="file" size={13} />
              <span>{st.note}</span>
            </p>
          )}
          {st.loyalty_discount > 0 && (
            <div className="mt-2 flex justify-between text-sm font-bold text-teal-700">
              <span className="inline-flex items-center gap-1.5">
                <AnimatedStar size={14} className="text-amber-500" />
                <span>{t('loyaltyDiscount')}</span>
              </span>
              <span>− {money(lang, st.loyalty_discount, st.shop?.currency)}</span>
            </div>
          )}
          {st.tax_total > 0 && (
            <div className="mt-2 flex justify-between text-sm font-bold text-stone-500">
              <span className="inline-flex items-center gap-1.5">
                <AnimIcon name="receipt" size={14} />
                <span>{t('taxRow')} ({st.tax_percent}%)</span>
              </span>
              <span>{money(lang, st.tax_total, st.shop?.currency)}</span>
            </div>
          )}
          {st.tip > 0 && (
            <div className="mt-2 flex justify-between text-sm font-bold text-stone-500">
              <span className="inline-flex items-center gap-1.5">
                <AnimIcon name="heart" size={14} className="text-rose-500" />
                <span>{t('tipTitle')}</span>
              </span>
              <span>{money(lang, st.tip, st.shop?.currency)}</span>
            </div>
          )}
          {st.total !== lineSum(st) && (
            <div className="mt-2 flex justify-between text-sm font-bold text-stone-500">
              <span>{t('subtotalRow')}</span>
              <span>{money(lang, lineSum(st), st.shop?.currency)}</span>
            </div>
          )}
          <div className="mt-3 flex justify-between border-t border-[var(--separator)] pt-2 font-extrabold text-stone-900">
            <span>{t('total')}</span>
            <span className="qm-price">{money(lang, st.total, st.shop?.currency)}</span>
          </div>
          {(st.points_earned || 0) > 0 && (
            <div className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-50 px-3 py-2 text-center text-xs font-black text-teal-800" dir="auto">
              <AnimatedStar size={14} className="text-amber-500" />
              <span>+{st.points_earned} {t('pointsEarnedHere')}</span>
            </div>
          )}
        </div>

        {/* إجمالي حساب الجلسة: كل طلبات الترابيزة على فاتورة واحدة */}
        <SessionBill slug={slug} lang={lang} currency={st.shop?.currency} orderId={st.id} />

        {/* إيصال الزبون — طباعة أو حفظ PDF من المتصفح */}
        <button
          onClick={() => printCustomerReceipt(st, lang)}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-[18px] bg-white px-4 py-3 text-sm font-black text-stone-700 shadow-apple transition active:scale-95"
        >
          <AnimIcon name="printer" size={16} />
          <span>{t('printReceipt')}</span>
        </button>

        {/* حالة الدفع — للطلبات المسجلة مدفوعة من شاشة POS (كاش/بطاقة) */}
        {st.payment_status === 'paid' && (
          <p className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-50 px-3 py-2 text-center text-xs font-black text-teal-800">
            <AnimatedCheck variant="badge" tone="teal" size={16} />
            <span>{t('paidDone')}</span>
          </p>
        )}

        {st.payment_status === 'refunded' && <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-center text-xs font-black text-amber-800">{lang === 'ar' ? 'تم تسجيل استرداد المبلغ' : 'Refund recorded'}</p>}

        {/* نداء الويتر بضغطة واحدة — فوق زر المحادثة */}
        {st.table_number > 0 && <WaiterCall slug={slug} table={st.table_number} lang={lang} bottomClass="bottom-20" />}

        {/* نداء الويتر — محادثة نصية حية مع الكاشير (جلسة لكل ترابيزة، طلبات متعددة) */}
        {st.table_number > 0 && (
          <ChatWidget slug={slug} table={st.table_number} orderId={orderId} lang={lang} />
        )}

        {/* أزرار التواصل مع المحل: واتساب للاستفسارات والشكاوى.
            المحادثة النصية لها مدخل واحد فقط (زر المحادثة العائم) — كان فيه زران لنفس الفعل. */}
        <div className="mt-4 space-y-2.5">
          {st.shop?.phone && (
            <a
              href={waLink(st, lang)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-[18px] bg-[#25D366] px-4 py-3 text-sm font-black text-white shadow-apple transition active:scale-[0.99]"
            >
              <SocialBrandIcon platform="whatsapp" size={18} />
              <span>{lang === 'ar' ? 'استفسار أو شكوى على واتساب الكافيه' : 'Question or complaint on WhatsApp'}</span>
            </a>
          )}
        </div>

        {/* تسجيل الهاتف للزبون الجالس — لكسب نقاط الولاء */}
        {st.table_number > 0 && !st.customer_phone && !phoneSaved && (
          <div className="mt-4 rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-apple">
            <p className="mb-2 inline-flex items-center gap-1.5 text-sm font-extrabold text-stone-700">
              <AnimatedStar size={15} className="text-amber-500" />
              <span>{t('phoneRegTitle')}</span>
            </p>
            <div className="flex gap-2">
              <input
                value={regPhone}
                onChange={(e) => setRegPhone(e.target.value.slice(0, 20))}
                placeholder={t('customerPhone')}
                aria-label={t('customerPhone')}
                inputMode="tel"
                dir="ltr"
                className="flex-1 rounded-2xl border border-stone-200 p-2.5 text-sm outline-none focus:border-teal-600"
              />
              <button
                onClick={async () => {
                  if (regPhone.trim().length < 6) return;
                  try {
                    await api(`/api/public/orders/${orderId}/phone`, { method: 'PUT', clientToken, body: { phone: regPhone.trim() } });
                    setPhoneSaved(true);
                  } catch {
                    /* تجاهل — المحاولة لاحقًا */
                  }
                }}
                className="rounded-2xl bg-teal-700 px-4 text-sm font-extrabold text-white transition active:scale-95"
              >
                {t('save')}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] font-bold text-stone-500">{t('phoneRegNote')}</p>
          </div>
        )}
        {phoneSaved && (
          <p className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-50 px-3 py-2 text-center text-xs font-black text-teal-800">
            <AnimatedCheck variant="badge" tone="teal" size={16} />
            <span>{t('phoneSaved')}</span>
          </p>
        )}

        {/* تقييم الطلب (D6) — يظهر بعد قبول الطلب بنمط PebbleRating من UI Moments */}
        {st.state === 'accepted' && !st.rating && !rateSent && (
          <div className="mt-4 rounded-[22px] border border-black/[0.04] bg-white p-4 shadow-apple">
            <p className="mb-2.5 text-sm font-extrabold text-stone-700">{t('rateTitle')}</p>
            <PebbleRating value={stars} onChange={setStars} />
            <input
              value={comment}
              onChange={(e) => setComment(e.target.value.slice(0, 300))}
              placeholder={t('rateComment')}
              aria-label={t('rateComment')}
              className="mt-2.5 w-full rounded-2xl border border-stone-200 p-2.5 text-sm outline-none focus:border-teal-600"
            />
            <div className="mt-2.5 flex items-center gap-2">
              <button
                onClick={async () => {
                  if (!stars) return;
                  setRateErr(null);
                  try {
                    await api(`/api/public/orders/${orderId}/rating`, { method: 'POST', clientToken, body: { stars, comment: comment.trim() || undefined } });
                    setRateSent(true);
                  } catch (e: any) {
                    setRateErr(e.message);
                  }
                }}
                disabled={!stars}
                className="rounded-2xl bg-teal-700 px-5 py-2 text-sm font-extrabold text-white transition active:scale-95 disabled:opacity-50"
              >
                {t('rateSend')}
              </button>
              {rateErr && <span className="text-xs font-bold text-red-600">{rateErr}</span>}
            </div>
          </div>
        )}
        {(rateSent || st.rating) && (
          <p className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-50 px-3 py-2 text-center text-xs font-black text-teal-800">
            <AnimatedStar size={15} className="text-amber-500" />
            <span>{t('rateThanks')}</span>
          </p>
        )}
      </main>
    </div>
  );
}

/** مجموع الأسطر قبل الخصومات — لعرض صف المجموع الجزئي عند وجود خصم/رسوم */
function lineSum(st: Status) {
  return Math.round(st.items.reduce((s, i) => s + i.line_total, 0) * 100) / 100;
}


/** رقم دولي لواتساب: 01xxxxxxxxx (مصر) → 201xxxxxxxxx */
export function waNumber(raw: string): string {
  let d = (raw || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) return d.slice(1);
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('0')) return '20' + d.slice(1);
  return d;
}

/** إيصال الزبون — نافذة طباعة نظيفة (تصلح للحفظ PDF) بنفس نمط إيصال الكاشير */
export function printCustomerReceipt(st: Status, lang: Lang) {
  const ar = lang === 'ar';
  const esc = (v: unknown) =>
    String(v ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
  const m = (n: number) => money(lang, n, st.shop?.currency || 'EGP');
  const items = st.items
    .map(
      (i) => `<tr>
        <td>${esc(i.qty)} × ${esc(ar ? i.name : i.name_en || i.name)}</td>
        <td style="text-align:left;white-space:nowrap">${m(i.line_total)}</td>
      </tr>${i.options.length ? `<tr><td colspan="2" style="font-size:10px;color:#555">+ ${i.options.map((x) => esc(x.option_name)).join(' · ')}</td></tr>` : ''}${i.note ? `<tr><td colspan="2" style="font-size:10px;color:#8a5a00">${ar ? 'ملاحظة: ' : 'Note: '}${esc(i.note)}</td></tr>` : ''}`
    )
    .join('');
  const rows = [
    st.loyalty_discount ? `<tr><td>${ar ? 'خصم النقاط' : 'Points discount'}</td><td style="text-align:left">− ${m(st.loyalty_discount)}</td></tr>` : '',
    st.tax_total ? `<tr><td>${ar ? 'الضريبة' : 'Tax'} (${st.tax_percent}%)</td><td style="text-align:left">${m(st.tax_total)}</td></tr>` : '',
    st.tip ? `<tr><td>${ar ? 'إكرامية' : 'Tip'}</td><td style="text-align:left">${m(st.tip)}</td></tr>` : '',
  ].join('');
  const where = st.table_number
    ? `${ar ? 'ترابيزة' : 'Table'} ${st.table_number}`
    : st.service === 'delivery'
      ? ar ? 'دليفري' : 'Delivery'
      : st.service === 'takeaway'
        ? ar ? 'تيك أواي' : 'Takeaway'
        : ar ? 'جلوس' : 'Dine-in';
  const w = window.open('', '_blank', 'width=380,height=560');
  if (!w) return;
  w.document.write(`<!doctype html><html dir="${ar ? 'rtl' : 'ltr'}" lang="${lang}"><head><meta charset="utf-8"><title>${esc(st.shop?.name || '')} — ${ar ? 'إيصال' : 'Receipt'}</title>
  <style>
    body{font-family:'IBM Plex Sans Arabic',system-ui,sans-serif;max-width:320px;margin:16px auto;color:#111}
    h2{margin:0 0 2px;text-align:center} .sub{text-align:center;color:#555;font-size:12px;margin-bottom:10px}
    table{width:100%;border-collapse:collapse;font-size:13px} td{padding:3px 0}
    .total td{font-weight:900;border-top:1px dashed #999;padding-top:6px;font-size:15px}
    .row{display:flex;justify-content:space-between;font-size:12px;margin-top:8px;color:#333}
    .thanks{margin-top:12px;text-align:center;font-size:13px;font-weight:700}
  </style></head><body>
  <h2>${esc(st.shop?.name || '')}</h2>
  <div class="sub">#${esc(st.id.slice(0, 8))} · ${new Date(st.created_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')} · ${esc(where)}${st.branch_name ? ` · ${esc(st.branch_name)}` : ''}</div>
  <table>${items}</table><br/>
  <table>${rows}<tr class="total"><td>${ar ? 'الإجمالي' : 'Total'}</td><td style="text-align:left;white-space:nowrap">${m(st.total)}</td></tr></table>
  <div class="row"><span>${ar ? 'الدفع' : 'Payment'}</span><span>${st.payment_status === 'paid' ? (ar ? 'مدفوع' : 'Paid') : st.payment_status === 'refunded' ? (ar ? 'تم تسجيل الاسترداد' : 'Refund recorded') : (ar ? 'لسه ما اتدفعش، الدفع في الكافيه' : 'Not paid yet. Pay at the café')}</span></div>
  ${(st.points_earned || 0) > 0 ? `<div class="row"><span>${ar ? 'نقاط مكتسبة' : 'Points earned'}</span><span>+${st.points_earned}</span></div>` : ''}
  ${st.shop?.phone ? `<div class="row"><span>${ar ? 'للتواصل' : 'Contact'}</span><span dir="ltr">${esc(st.shop.phone)}</span></div>` : ''}
  <div class="thanks">${ar ? 'شكرًا لزيارتك، بالهنا والشفا' : 'Thanks for visiting. Enjoy!'}</div>
  </body></html>`);
  w.document.close();
  w.focus();
  w.print();
}


function waLink(st: Status, lang: Lang): string {
  const ar = lang === 'ar';
  const lines = st.items.map((i) => `• ${i.qty}× ${ar ? i.name : i.name_en || i.name}${i.options.length ? ' (' + i.options.map((o) => o.option_name).join('، ') + ')' : ''}${i.note ? ' — ' + i.note : ''}`);
  const where = st.table_number > 0 ? (ar ? `ترابيزة ${st.table_number}` : `Table ${st.table_number}`) : st.service === 'delivery' ? (ar ? 'دليفري' : 'Delivery') : ar ? 'تيك أواي' : 'Takeaway';
  const name = readCustomerName();
  const phone = readCustomerPhone();
  const text = [
    ar ? `طلب جديد من المنيو (${where})` : `New order from the menu (${where})`,
    ...lines,
    st.note ? (ar ? `ملاحظة: ${st.note}` : `Note: ${st.note}`) : '',
    `${ar ? 'الإجمالي' : 'Total'}: ${money(lang, st.total, st.shop?.currency || 'EGP')}`,
    name ? (ar ? `الاسم: ${name}` : `Name: ${name}`) : '',
    phone ? (ar ? `الموبايل: ${phone}` : `Phone: ${phone}`) : '',
    `#${st.id.slice(-6)}`,
  ].filter(Boolean).join('\n');
  return `https://wa.me/${waNumber(st.shop!.phone)}?text=${encodeURIComponent(text)}`;
}

/** المرحلة التفصيلية مع توافق الخوادم الأقدم التي ترسل state فقط */
function stageOf(st: Status): NonNullable<Status['stage']> {
  return st.stage || (st.state === 'accepted' ? 'preparing' : st.state);
}
