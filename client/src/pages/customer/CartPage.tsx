import { useEffect, useRef, useState } from 'react';
import { brandStyle } from '../../lib/brand';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../../lib/api';
import { saveClientToken, deviceId } from '../../lib/clientSession';
import { attachOrderToSession } from '../../lib/customerSession';
import { custT, money, Lang } from '../../lib/i18n';
import { useCart, lineTotal } from '../../stores/cart';
import { staggerCards } from '../../lib/anim';
import { ensureAudio } from '../../lib/sound';
import { AnimIcon, AnimatedCross, OdometerStepper, SwipeConfirmTrack } from '../../components/ui';
import { readCustomerPhone, readCustomerName, saveCustomerName } from '../../lib/customerPhone';
import LoyaltyVerifyCard, { type LoyaltyInfo } from '../../components/LoyaltyVerifyCard';

export default function CartPage() {
  const { slug = '' } = useParams();
  const [params] = useSearchParams();
  const table = params.get('t') ? Number(params.get('t')) : null;
  const navigate = useNavigate();

  const lines = useCart((s) => s.bySlug[slug] || []);
  const currency = useCart((s) => s.currencyBySlug[slug] || 'EGP');
  const setQty = useCart((s) => s.setQty);
  const remove = useCart((s) => s.remove);
  const setLineNote = useCart((s) => s.setNote);
  const clear = useCart((s) => s.clear);

  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // طلب خارجي (F-11) + كود خصم (F-06) — عند الدخول من صفحة هبوط الكافيه دون طاولة نختار التيك أواي افتراضيًا
  const [service, setService] = useState<'takeaway' | 'delivery' | null>(() => (table ? null : 'takeaway'));
  // الرقم المسجل من شاشة الترحيب عند مسح QR (يمكن تعديله هنا)
  const [phone, setPhone] = useState(() => readCustomerPhone());
  const [customerName, setCustomerName] = useState(() => readCustomerName());
  const [discountCode, setDiscountCode] = useState('');
  // التوصيل بمناطق (المرحلة 4): المحل بيعرّف مناطق ورسومها، والحسم النهائي على الخادم
  const [deliveryInfo, setDeliveryInfo] = useState<DeliveryInfo | null>(null);
  const [zoneId, setZoneId] = useState('');
  const [area, setArea] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geoState, setGeoState] = useState<'idle' | 'asking' | 'denied' | 'error'>('idle');
  // الولاء (F-17): رصيد بالهاتف + التحقق من الملكية عبر تيليجرام أو Google Authenticator
  const [loyaltyState, setLoyaltyState] = useState<{ info: LoyaltyInfo | null; token: string | null }>({
    info: null,
    token: null,
  });
  const [redeem, setRedeem] = useState('');
  // الإكرامية (D6) — تُضاف فوق الإجمالي في الخادم
  const [tip, setTip] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const branchId = useCart((s) => s.branchBySlug[slug] || '');
  const branches = useCart((s) => s.branchesBySlug[slug] || []);
  const setBranch = useCart((s) => s.setBranch);

  const lang = ((new URLSearchParams(location.search).get('lang') || localStorage.getItem('qm-cust-lang') || 'ar') as Lang);
  const t = custT(lang);
  const reduced = useReducedMotion();

  // مناطق التوصيل بتتجاب مرة واحدة للصفحة (كاش قصير على الحافة)
  useEffect(() => {
    let alive = true;
    api<DeliveryInfo>(`/api/public/shops/${slug}/delivery`)
      .then((d) => {
        if (alive) setDeliveryInfo(d);
      })
      .catch(() => {
        if (alive) setDeliveryInfo(null);
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  useEffect(() => {
    const mm = staggerCards(listRef.current);
    return () => mm?.revert();
  }, []);

  const total = Math.round(lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100;
  // التوصيل بمناطق: الزبون لازم يحدد منطقته (بالاسم أو بموقعه) قبل ما يبعت
  const zonesMode = !table && service === 'delivery' && deliveryInfo?.mode === 'zones' && deliveryInfo.enabled;
  const deliveryReady = !zonesMode || Boolean(area) || Boolean(zoneId) || Boolean(coords);
  const canSend = Boolean(lines.length) && (Boolean(table) || service === 'takeaway' || (service === 'delivery' && deliveryReady));

  // جسم الطلب نفسه للتسعير المسبق والإرسال — مصدر واحد للحقيقة
  const buildBody = (forQuote = false): Record<string, unknown> => {
    const rp = Math.floor(Number(redeem));
    const body: Record<string, unknown> = {
      note,
      items: lines.map((l) => ({
        item_id: l.item_id,
        qty: l.qty,
        option_ids: l.options.map((o) => o.option_id),
        ...(l.note && l.note.trim() ? { note: l.note.trim() } : {}),
      })),
    };
    if (table) body.table = table;
    else body.service = service;
    if (!table && service === 'delivery') {
      if (area) body.delivery_area = area;
      if (zoneId) body.delivery_zone_id = zoneId;
      if (coords) {
        body.delivery_lat = coords.lat;
        body.delivery_lng = coords.lng;
      }
    }
    if (branchId) body.branch_id = branchId;
    if (phone.trim()) body.customer_phone = phone.trim();
    if (customerName.trim()) body.customer_name = customerName.trim();
    if (discountCode.trim()) body.discount_code = discountCode.trim();
    const canRedeem = loyaltyState.info && rp > 0 && (!forQuote || (loyaltyState.info.verified && loyaltyState.token));
    if (canRedeem) {
      body.redeem_points = rp;
      body.loyalty_token = loyaltyState.token;
    }
    if (tip > 0) body.tip = tip;
    return body;
  };

  // التسعير المسبق من الخادم (BUG-04/PROP-02): الإجمالي المعروض = ما سيُسجَّل فعلًا (ضريبة/توصيل/خصم/نقاط/إكرامية)
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const quoteKey = JSON.stringify(canSend && lines.length ? buildBody(true) : null);
  useEffect(() => {
    if (quoteKey === 'null') {
      setQuote(null);
      setQuoteError(null);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api<Quote>(`/api/public/shops/${slug}/orders/quote`, { method: 'POST', body: JSON.parse(quoteKey) })
        .then((q) => {
          if (!alive) return;
          setQuote(q);
          setQuoteError(null);
        })
        .catch((e: any) => {
          if (!alive) return;
          setQuote(null);
          setQuoteError(e?.status === 0 || e?.status >= 500 || e?.status === 429 ? null : e?.message || null);
        });
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [quoteKey, slug]);
  const shownTotal = quote ? quote.total : Math.round((total + tip) * 100) / 100;

  // خيارات المنطقة: كل اسم منطقة من مناطق المحل، ومعاه رسوم منطقته
  const areaChoices = (deliveryInfo?.zones || [])
    .filter((z) => z.kind === 'areas')
    .flatMap((z) => (z.areas || []).map((a) => ({ area: a, zone: z })));
  const hasRadiusZones = (deliveryInfo?.zones || []).some((z) => z.kind === 'radius');
  const selectedZone =
    (deliveryInfo?.zones || []).find(
      (z) => (area && (z.areas || []).includes(area)) || (zoneId && z.id === zoneId)
    ) || null;

  // موقع الزبون: بيتحسب على الخادم للمقارنة بنصف قطر المنطقة — مفيش تتبع ولا تخزين
  const shareLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoState('error');
      return;
    }
    setGeoState('asking');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setArea('');
        setZoneId('');
        setGeoState('idle');
      },
      (err) => setGeoState(err && err.code === 1 ? 'denied' : 'error'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  };

  const send = async () => {
    if (!canSend) return;
    ensureAudio();
    const rp = Math.floor(Number(redeem));
    if (loyaltyState.info && rp > 0 && (!loyaltyState.info.verified || !loyaltyState.token)) {
      setError(
        lang === 'ar'
          ? 'يرجى تأكيد ملكية رقم الهاتف أولًا عبر تيليجرام أو Google Authenticator لاسترداد النقاط'
          : 'Please verify your phone number via Telegram or Google Authenticator before redeeming points'
      );
      return;
    }
    setSending(true);
    setError(null);
    try {
      const body = buildBody();
      const res = await api<{ id: string; client_token?: string }>(`/api/public/shops/${slug}/orders`, {
        method: 'POST',
        body,
        clientToken: deviceId(),
      });
      saveClientToken('order', res.id, res.client_token);
      void attachOrderToSession(slug, res.id);
      if (customerName.trim()) saveCustomerName(customerName.trim());
      if (table) localStorage.setItem(`qm-order:${slug}:${table}`, res.id);
      clear(slug);
      navigate(`/${slug}/o/${res.id}`, { replace: true });
    } catch (e: any) {
      setError(e.message || 'خطأ');
      setSending(false);
    }
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="tint-scope mx-auto min-h-dvh w-full max-w-lg bg-grouped sm:max-w-xl lg:max-w-2xl pb-32" style={brandStyle(slug)}>
      <a
        href="#cart-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[90] focus:rounded-full focus:bg-teal-700 focus:px-4 focus:py-2 focus:text-sm focus:font-extrabold focus:text-white"
      >
        {lang === 'ar' ? 'تخطَّ إلى السلة' : 'Skip to the cart'}
      </a>
      <header className="glass sticky top-0 z-30 flex items-center gap-3 px-4 py-3">
        <Link to={`/${slug}${table ? `/t/${table}` : ''}`} className="rounded-full bg-white/80 px-3 py-1.5 text-sm font-bold text-stone-600 shadow-sm backdrop-blur">
          ‹ {t('back')}
        </Link>
        <h1 className="inline-flex min-w-0 flex-1 items-center gap-2 text-[17px] font-extrabold text-stone-900">
          <AnimIcon name="cart" size={18} className="shrink-0 text-teal-700" />
          <span className="truncate">{t('cart')}</span>
        </h1>
        {table && <span className="shrink-0 whitespace-nowrap rounded-full bg-teal-700 px-2.5 py-1 text-xs font-extrabold text-white sm:px-3">{t('table')} {table}</span>}
      </header>

      <main id="cart-main" ref={listRef} className="space-y-3 p-4">
        {!lines.length && <p className="rounded-[22px] bg-white p-6 text-center text-sm font-bold text-stone-400 shadow-apple">{t('emptyCart')}</p>}
        <AnimatePresence mode="popLayout" initial={false}>
        {lines.map((l) => (
          <motion.div
            key={l.key}
            layout
            initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -8 }}
            transition={reduced ? { duration: 0.1 } : { type: 'spring', bounce: 0, duration: 0.3 }}
            data-card
            className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-bold text-stone-900">{lang === 'en' && l.name_en ? l.name_en : l.name}</p>
                {l.options.length > 0 && (
                  <p className="mt-0.5 text-xs text-stone-500">
                    {l.options.map((o) => `${lang === 'en' && o.name_en ? o.name_en : o.option_name}${o.price_delta ? ` +${o.price_delta}` : ''}`).join(' · ')}
                  </p>
                )}
                <p className="qm-price mt-1 text-sm">{money(lang, l.unit_price, currency)}</p>
              </div>
              <OdometerStepper value={l.qty} min={0} max={10} size="sm" onChange={(next) => setQty(slug, l.key, next)} />
            </div>
            <div className="mt-2">
              <input
                value={l.note || ''}
                onChange={(e) => setLineNote(slug, l.key, e.target.value)}
                maxLength={120}
                placeholder={lang === 'ar' ? 'ملاحظة على الصنف (اختياري) — مثلًا: بدون بصل' : 'Note for this item (optional) — e.g. no onions'}
                aria-label={lang === 'ar' ? 'ملاحظة على الصنف' : 'Item note'}
                className="w-full rounded-xl border border-black/[0.06] bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-700 outline-none placeholder:font-normal placeholder:text-stone-400 focus:ring-2 focus:ring-teal-500/30"
              />
            </div>
            <div className="mt-2 flex items-center justify-between">
              <button onClick={() => remove(slug, l.key)} className="inline-flex items-center gap-1 text-xs font-bold text-red-500 transition active:scale-95">
                <AnimatedCross size={13} />
                <span>{lang === 'ar' ? 'إزالة' : 'Remove'}</span>
              </button>
              <span className="qm-price text-sm">{money(lang, lineTotal(l), currency)}</span>
            </div>
          </motion.div>
        ))}
        </AnimatePresence>

        {lines.length > 0 && (
          <>
            <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple">
              <label htmlFor="cart-note" className="mb-1 block text-xs font-bold text-stone-500">{t('note')}</label>
              <textarea
                id="cart-note"
                value={note}
                onChange={(e) => setNote(e.target.value.slice(0, 300))}
                placeholder={t('notePh')}
                rows={2}
                className="w-full resize-none rounded-2xl border border-stone-200 p-2.5 text-sm outline-none focus:border-teal-600"
              />
            </div>

            {/* نوع الخدمة للطلب الخارجي (F-11) */}
            {!table && (
              <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple">
                <label className="mb-2 block text-xs font-bold text-stone-500">{t('externalService')}</label>
                <div className="grid grid-cols-2 gap-2">
                  {(['takeaway', 'delivery'] as const).map((sv) => (
                    <button
                      key={sv}
                      onClick={() => setService(sv)}
                      className={`inline-flex items-center justify-center gap-2 rounded-2xl border px-3 py-3 text-sm font-extrabold transition active:scale-95 ${
                        service === sv ? 'border-teal-700 bg-teal-50 text-teal-800 shadow-sm' : 'border-stone-200 bg-white text-stone-600'
                      }`}
                    >
                      <AnimIcon name={sv === 'delivery' ? 'delivery' : 'takeaway'} size={17} />
                      <span>{t(sv)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* مناطق التوصيل (المرحلة 4): الرسوم بتظهر قبل التأكيد، والحساب النهائي على الخادم */}
            {!table && service === 'delivery' && deliveryInfo && deliveryInfo.mode === 'zones' && (
              <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple">
                <label className="mb-2 block text-xs font-bold text-stone-500">{lang === 'ar' ? 'منطقة التوصيل' : 'Delivery area'}</label>
                {!deliveryInfo.enabled ? (
                  <p className="text-sm font-bold text-amber-700">
                    {lang === 'ar' ? 'التوصيل غير متاح حاليًا — اطلب تيك أواي' : 'Delivery is unavailable right now — please choose takeaway'}
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {areaChoices.map((c) => (
                        <button
                          key={`${c.zone.id}:${c.area}`}
                          onClick={() => {
                            setArea(c.area);
                            setZoneId(c.zone.id);
                            setCoords(null);
                          }}
                          className={`inline-flex items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-extrabold transition active:scale-95 ${
                            area === c.area ? 'border-teal-700 bg-teal-50 text-teal-800 shadow-sm' : 'border-stone-200 bg-white text-stone-600'
                          }`}
                        >
                          <span>{c.area}</span>
                          <span className="text-[11px] font-bold opacity-70">{money(lang, c.zone.fee, currency)}</span>
                        </button>
                      ))}
                      {hasRadiusZones && (
                        <button
                          onClick={shareLocation}
                          className={`inline-flex items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-extrabold transition active:scale-95 ${
                            coords ? 'border-teal-700 bg-teal-50 text-teal-800 shadow-sm' : 'border-stone-200 bg-white text-stone-600'
                          }`}
                        >
                          <AnimIcon name="map-pin" size={14} />
                          <span>
                            {geoState === 'asking'
                              ? lang === 'ar' ? 'بيحدد موقعك…' : 'Locating…'
                              : coords
                                ? lang === 'ar' ? 'موقعك محدد' : 'Location set'
                                : lang === 'ar' ? 'استخدم موقعي' : 'Use my location'}
                          </span>
                        </button>
                      )}
                    </div>
                    {geoState === 'denied' && (
                      <p className="mt-2 text-[11px] font-bold text-amber-700">
                        {lang === 'ar' ? 'المتصفح رفض مشاركة الموقع — اختر منطقتك من القائمة' : 'Location sharing was blocked — pick your area from the list'}
                      </p>
                    )}
                    {geoState === 'error' && (
                      <p className="mt-2 text-[11px] font-bold text-amber-700">
                        {lang === 'ar' ? 'مش قادرين نحدد موقعك — اختر منطقتك من القائمة' : 'Could not get your location — pick your area from the list'}
                      </p>
                    )}
                    {selectedZone && (
                      <p className="mt-2 text-[11px] font-bold text-stone-500">
                        {lang === 'ar' ? 'الرسوم' : 'Fee'} {money(lang, selectedZone.fee, currency)}
                        {selectedZone.min_order > 0
                          ? ` · ${lang === 'ar' ? 'الحد الأدنى' : 'Minimum'} ${money(lang, selectedZone.min_order, currency)}`
                          : ''}
                        {selectedZone.eta_minutes
                          ? ` · ${lang === 'ar' ? 'حوالي' : 'about'} ${selectedZone.eta_minutes} ${lang === 'ar' ? 'دقيقة' : 'min'}`
                          : ''}
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* الفرع المختار (F-04) */}
            {branches.length > 0 && (
              <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple">
                <label className="mb-2 block text-xs font-bold text-stone-500">{t('branch')}</label>
                <div className="flex flex-wrap gap-2">
                  {branches.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => setBranch(slug, b.id)}
                      className={`inline-flex items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-extrabold transition active:scale-95 ${
                        branchId === b.id ? 'border-teal-700 bg-teal-50 text-teal-800 shadow-sm' : 'border-stone-200 bg-white text-stone-600'
                      }`}
                    >
                      <AnimIcon name="building" size={14} />
                      <span>{b.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* اسم الزبون — يظهر للكافيه في رسالة الطلب على واتساب */}
            <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple">
              <label htmlFor="cart-name" className="mb-2 inline-flex items-center gap-1.5 text-xs font-bold text-stone-500">
                <AnimIcon name="pencil" size={14} className="text-teal-600" />
                <span>{lang === 'ar' ? 'اسمك (يظهر للكافيه في الطلب)' : 'Your name (shown to the café)'}</span>
              </label>
              <input
                id="cart-name"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                maxLength={40}
                placeholder={lang === 'ar' ? 'مثال: زياد' : 'e.g. Zyad'}
                className="w-full rounded-2xl border border-stone-200 bg-white px-3 py-2.5 text-sm font-bold text-stone-800 outline-none focus:border-teal-600"
              />
            </div>

            {/* الهاتف ونقاط الولاء مع التحقق عبر Telegram Bot أو Google Authenticator */}
            <LoyaltyVerifyCard
              slug={slug}
              lang={lang}
              phone={phone}
              onPhoneChange={setPhone}
              phoneRequired={!table && service === 'delivery'}
              redeem={redeem}
              onRedeemChange={setRedeem}
              onVerifiedChange={setLoyaltyState}
            />

            {/* الإكرامية (D6) */}
            <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple">
              <label className="mb-2 inline-flex items-center gap-1.5 text-xs font-bold text-stone-500">
                <AnimIcon name="heart" size={14} className="text-rose-500" />
                <span>{t('tipTitle')}</span>
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[0, 5, 10, 15].map((v) => (
                  <button
                    key={v}
                    onClick={() => setTip(v)}
                    className={`rounded-2xl border px-2 py-2.5 text-sm font-extrabold transition active:scale-95 ${
                      tip === v ? 'border-teal-700 bg-teal-50 text-teal-800 shadow-sm' : 'border-stone-200 bg-white text-stone-600'
                    }`}
                  >
                    {v === 0 ? t('tipNone') : `${v}`}
                  </button>
                ))}
              </div>
            </div>

            {/* كود الخصم (F-06) — التحقق والحساب في الخادم */}
            <div className="rounded-[22px] border border-black/[0.04] bg-white p-3.5 shadow-apple">
              <label htmlFor="cart-discount" className="mb-1 block text-xs font-bold text-stone-500">{t('discountCode')}</label>
              <input
                id="cart-discount"
                value={discountCode}
                onChange={(e) => setDiscountCode(e.target.value.toUpperCase().slice(0, 40))}
                placeholder="SAVE10"
                dir="ltr"
                className="w-full rounded-2xl border border-stone-200 p-2.5 text-sm font-extrabold outline-none focus:border-teal-600"
              />
            </div>

            <div className="rounded-[22px] bg-white px-4 py-3 shadow-apple">
              {quote && (
                <dl className="mb-2 space-y-1 border-b border-stone-100 pb-2 text-[13px] font-bold text-stone-500">
                  <BreakdownRow label={lang === 'ar' ? 'الأصناف' : 'Items'} value={money(lang, quote.subtotal, currency)} />
                  {quote.discount_amount > 0 && (
                    <BreakdownRow label={`${lang === 'ar' ? 'خصم' : 'Discount'}${quote.discount_code ? ` (${quote.discount_code})` : ''}`} value={`− ${money(lang, quote.discount_amount, currency)}`} tone="text-emerald-700" />
                  )}
                  {quote.loyalty_discount > 0 && (
                    <BreakdownRow label={lang === 'ar' ? `نقاط الولاء (${quote.loyalty_points_used})` : `Loyalty points (${quote.loyalty_points_used})`} value={`− ${money(lang, quote.loyalty_discount, currency)}`} tone="text-emerald-700" />
                  )}
                  {quote.delivery_fee > 0 && (
                    <BreakdownRow
                      label={
                        // سطر واحد بس: اللي الزبون اختاره فعلًا — المنطقة المكتوبة لو موجودة، وإلا اسم منطقة التوصيل
                        quote.delivery_zone
                          ? `${lang === 'ar' ? 'التوصيل' : 'Delivery'} · ${quote.delivery_zone.area || quote.delivery_zone.name}`
                          : lang === 'ar'
                            ? 'التوصيل'
                            : 'Delivery'
                      }
                      value={money(lang, quote.delivery_fee, currency)}
                    />
                  )}
                  {quote.tax_total > 0 && <BreakdownRow label={`${lang === 'ar' ? 'الضريبة' : 'Tax'} ${quote.tax_percent}%`} value={money(lang, quote.tax_total, currency)} />}
                  {quote.tip > 0 && <BreakdownRow label={lang === 'ar' ? 'الإكرامية' : 'Tip'} value={money(lang, quote.tip, currency)} />}
                </dl>
              )}
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-stone-900">{t('total')}</span>
                {/* الإجمالي بيتغيّر مع الكمية والخصم — قارئ الشاشة لازم يسمعه */}
                <span role="status" aria-live="polite" aria-atomic="true" className="qm-price text-lg">
                  {money(lang, shownTotal, currency)}
                </span>
              </div>
              {quote && quote.points_earned > 0 && (
                <p className="mt-1 text-[11px] font-bold text-amber-700">
                  {lang === 'ar' ? `ستكسب ${quote.points_earned} نقطة مع هذا الطلب` : `You will earn ${quote.points_earned} points`}
                </p>
              )}
              {quoteError && <p className="mt-1 text-[11px] font-bold text-amber-700">{quoteError}</p>}
            </div>
            {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-bold text-red-700">{error}</p>}
          </>
        )}
      </main>

      {lines.length > 0 && canSend && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 mx-auto w-full max-w-lg sm:max-w-xl lg:max-w-2xl px-3 pt-3">
          <div className="qm-sheen">
          <SwipeConfirmTrack
            busy={sending}
            disabled={!canSend}
            onConfirm={send}
            busyLabel={t('sending')}
            label={`${t('send')} · ${money(lang, shownTotal, currency)}`}
          />
          </div>
        </div>
      )}
    </div>
  );
}

type Quote = {
  subtotal: number;
  discount_code: string | null;
  discount_amount: number;
  loyalty_points_used: number;
  loyalty_discount: number;
  delivery_fee: number;
  delivery_zone?: DeliveryQuote | null;
  tax_percent: number;
  tax_total: number;
  tip: number;
  total: number;
  points_earned: number;
};

type DeliveryQuote = { id: string; name: string; fee: number; min_order: number; eta_minutes: number | null; area: string | null };

type DeliveryZone = {
  id: string;
  name: string;
  kind: 'areas' | 'radius';
  areas: string[];
  fee: number;
  min_order: number;
  eta_minutes: number | null;
};

type DeliveryInfo = {
  currency?: string;
  mode: 'flat' | 'zones';
  enabled: boolean;
  flat_fee: number;
  zones: DeliveryZone[];
};

function BreakdownRow({ label, value, tone = '' }: { label: string; value: string; tone?: string }) {
  return (
    <div className={`flex items-center justify-between ${tone}`}>
      <dt>{label}</dt>
      <dd dir="ltr">{value}</dd>
    </div>
  );
}
