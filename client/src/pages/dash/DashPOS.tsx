import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT, money } from '../../lib/i18n';
import { useAuth } from '../../stores/auth';
import { AnimatedCheck, Err, Input, MorphActionBtn, OdometerStepper, Select, Spinner } from '../../components/ui';
import { staggerCards } from '../../lib/anim';

type Item = { id: string; name: string; name_en?: string | null; price: number; category_id: string; available: boolean; sold_out?: boolean };
type Category = { id: string; name: string; name_en?: string | null };
type Menu = { items: Item[]; categories: Category[] };
type CartLine = { item: Item; qty: number };

export default function DashPOS() {
  const { lang } = useDashLang();
  const currency = useAuth((st) => st.me?.memberships[0]?.shop.currency) || 'EGP';
  const t = dashT(lang);
  const ar = lang === 'ar';
  const [menu, setMenu] = useState<Menu | null>(null);
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [service, setService] = useState<'pos' | 'takeaway'>('pos');
  const [payment, setPayment] = useState('cash');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    api<Menu>('/api/shop/pos/menu').then(setMenu).catch(setError);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const mm = staggerCards(rootRef.current);
    return () => mm?.revert();
  }, [menu]);

  const lines = Object.values(cart);
  const total = useMemo(() => lines.reduce((sum, line) => sum + line.item.price * line.qty, 0), [lines]);
  const add = (item: Item) => setCart((prev) => ({ ...prev, [item.id]: { item, qty: (prev[item.id]?.qty || 0) + 1 } }));
  const change = (id: string, delta: number) => setCart((prev) => {
    const next = { ...prev };
    const line = next[id];
    if (!line) return prev;
    if (line.qty + delta <= 0) delete next[id];
    else next[id] = { ...line, qty: Math.min(10, line.qty + delta) };
    return next;
  });

  const submit = async () => {
    if (!lines.length) return;
    setBusy(true); setMessage(null); setError(null);
    try {
      await api('/api/shop/orders/pos', {
        method: 'POST',
        body: {
          service,
          payment_method: payment,
          customer_phone: phone || undefined,
          note,
          items: lines.map((line) => ({ item_id: line.item.id, qty: line.qty, option_ids: [] })),
        },
      });
      setCart({}); setPhone(''); setNote('');
      setMessage(ar ? 'تم إنشاء الطلب وإرساله للمطبخ' : 'Order created and sent to the kitchen');
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  };

  if (error) return <div className="p-4"><Err error={error} /></div>;
  if (!menu) return <Spinner label={t('loading')} />;

  return (
    <div ref={rootRef} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-black text-stone-900">{ar ? 'نقطة البيع' : 'Point of sale'}</h1><p className="text-sm font-semibold text-stone-400">{ar ? 'أنشئ طلبًا من الكاشير بنفس قائمة الأسعار والمخزون' : 'Create counter orders using the same server-side prices and stock'}</p></div>
        <span className="rounded-full bg-teal-50 px-3 py-1.5 text-xs font-extrabold text-teal-800">{ar ? 'متصل بالمطبخ' : 'Kitchen connected'}</span>
      </div>
      {message && (
        <div className="inline-flex w-full items-center gap-2 rounded-2xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-extrabold text-green-800">
          <AnimatedCheck variant="badge" tone="emerald" size={18} />
          <span>{message}</span>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <section className="space-y-4">
          {(menu.categories.length ? menu.categories : [{ id: '', name: ar ? 'الأصناف' : 'Items' }]).map((cat) => (
            <div key={cat.id} data-card className="rounded-3xl border border-black/[0.04] bg-white p-4 shadow-apple">
              <h2 className="mb-3 text-base font-black text-stone-800">{ar ? cat.name : (cat.name_en || cat.name)}</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {menu.items.filter((item) => !cat.id || item.category_id === cat.id).map((item) => {
                  const disabled = item.available === false || item.sold_out === true;
                  return <button key={item.id} disabled={disabled} onClick={() => add(item)} className="flex items-center justify-between gap-3 rounded-2xl border border-black/[0.05] bg-[#fafafa] px-3 py-3 text-start transition hover:-translate-y-0.5 hover:border-teal-300 hover:bg-teal-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40">
                    <span className="min-w-0"><span className="block truncate text-sm font-extrabold text-stone-800">{ar ? item.name : (item.name_en || item.name)}</span>{disabled && <span className="text-[11px] font-bold text-red-500">{ar ? 'غير متاح' : 'Unavailable'}</span>}</span>
                    <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-black text-teal-800 shadow-sm">{money(lang, item.price, currency)}</span>
                  </button>;
                })}
              </div>
            </div>
          ))}
        </section>
        <aside className="h-fit rounded-3xl border border-black/[0.04] bg-white p-4 shadow-apple lg:sticky lg:top-24">
          <h2 className="mb-3 text-lg font-black text-stone-900">{ar ? 'طلب جديد' : 'New order'}</h2>
          <div className="mb-3 space-y-2">
            {!lines.length && <p className="rounded-2xl bg-[#f5f5f7] p-4 text-center text-sm font-bold text-stone-400">{ar ? 'اضغط على صنف لإضافته' : 'Tap an item to add it'}</p>}
            <AnimatePresence mode="popLayout" initial={false}>
              {lines.map((line) => (
                <motion.div
                  key={line.item.id}
                  layout
                  initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -6 }}
                  transition={reduced ? { duration: 0.08 } : { type: 'spring', bounce: 0, duration: 0.28 }}
                  className="flex items-center gap-2 rounded-2xl bg-[#f5f5f7] p-2"
                >
                  <span className="min-w-0 flex-1 truncate text-sm font-bold">{ar ? line.item.name : (line.item.name_en || line.item.name)}</span>
                  <OdometerStepper
                    value={line.qty}
                    min={0}
                    max={10}
                    size="sm"
                    onChange={(next) => change(line.item.id, next - line.qty)}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            <Select value={service} onChange={(e) => setService(e.target.value as 'pos' | 'takeaway')}><option value="pos">{ar ? 'طلب كاشير' : 'Counter order'}</option><option value="takeaway">{ar ? 'تيك أواي' : 'Takeaway'}</option></Select>
            <Select value={payment} onChange={(e) => setPayment(e.target.value)}><option value="cash">{ar ? 'نقدي' : 'Cash'}</option><option value="card">{ar ? 'بطاقة' : 'Card'}</option><option value="instapay">InstaPay</option><option value="wallet">{ar ? 'محفظة' : 'Wallet'}</option><option value="unpaid">{ar ? 'آجل / غير مدفوع' : 'Unpaid'}</option></Select>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={ar ? 'هاتف العميل (اختياري)' : 'Customer phone (optional)'} dir="ltr" />
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={ar ? 'ملاحظة الطلب (اختياري)' : 'Order note (optional)'} />
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-black/5 pt-3"><span className="text-sm font-bold text-stone-500">{ar ? 'الإجمالي' : 'Total'}</span><strong className="text-xl font-black tabular-nums text-teal-800">{money(lang, total, currency)}</strong></div>
          <MorphActionBtn
            className="mt-3 w-full text-sm"
            busy={busy}
            disabled={!lines.length}
            onClick={submit}
            busyLabel={ar ? 'جارٍ الإرسال…' : 'Sending…'}
            idleLabel={ar ? 'إرسال للمطبخ' : 'Send to kitchen'}
          />
        </aside>
      </div>
    </div>
  );
}
