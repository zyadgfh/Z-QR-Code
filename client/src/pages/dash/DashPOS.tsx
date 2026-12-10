import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT, money } from '../../lib/i18n';
import { useAuth } from '../../stores/auth';
import { AnimatedCheck, Btn, Err, Input, Modal, MorphActionBtn, OdometerStepper, Select, Spinner } from '../../components/ui';
import { staggerCards } from '../../lib/anim';

type Option = { id: string; name: string; name_en?: string | null; price_delta: number };
type Group = { id: string; name: string; name_en?: string | null; selection: 'single' | 'multi'; required: boolean; options: Option[] };
type Item = { id: string; name: string; name_en?: string | null; price: number; category_id: string; available: boolean; sold_out?: boolean; groups: Group[] };
type Category = { id: string; name: string; name_en?: string | null };
type Menu = { items: Item[]; categories: Category[] };
type CartLine = { item: Item; qty: number; options: Option[] };

export default function DashPOS() {
  const { lang } = useDashLang();
  const currency = useAuth((st) => st.me?.memberships[0]?.shop.currency) || 'EGP';
  const t = dashT(lang);
  const ar = lang === 'ar';
  const [activeShift, setActiveShift] = useState<{ branch_id: string | null } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string[]>>({});
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [service, setService] = useState<'pos' | 'takeaway'>('pos');
  const [payment, setPayment] = useState('cash');
  // طرق الدفع بتيجي من إعدادات المحل (مش قائمة ثابتة في الكود) — والكاشير بياخد اللي مفعّل بس
  const [payMethods, setPayMethods] = useState<{ id: string; label_ar: string; label_en?: string; kind: string }[]>([]);
  useEffect(() => {
    let alive = true;
    api<{ methods: { id: string; label_ar: string; label_en?: string; kind: string; enabled?: boolean }[] }>('/api/shop/payment-methods')
      .then((d) => {
        if (!alive) return;
        const list = (d.methods || []).filter((m) => m.enabled !== false);
        setPayMethods(list);
        setPayment((cur) => (list.some((m) => m.id === cur) ? cur : list.find((m) => m.kind === 'cash')?.id || list[0]?.id || 'unpaid'));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    api<Menu>('/api/shop/pos/menu').then(setMenu).catch(setError);
    api<{ branch_id: string | null } | null>('/api/shop/finance/shift').then(setActiveShift).catch(() => {});
  }, []);

  useEffect(() => {
    if (!menu) return;
    const mm = staggerCards(rootRef.current);
    return () => mm?.revert();
  }, [menu]);

  const lines = Object.values(cart);
  const total = useMemo(() => lines.reduce((sum, line) => sum + (line.item.price + line.options.reduce((v, o) => v + o.price_delta, 0)) * line.qty, 0), [lines]);
  const add = (item: Item, options: Option[] = []) => {
    const key = `${item.id}:${options.map(o => o.id).sort().join(',')}`;
    setCart((prev) => ({ ...prev, [key]: { item, options, qty: Math.min(10, (prev[key]?.qty || 0) + 1) } }));
  };
  const choose = (item: Item) => {
    if (!item.groups?.length) { add(item); return; }
    setSelectedOptions({}); setSelectedItem(item);
  };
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
          branch_id: activeShift?.branch_id || undefined,
          payment_method: payment,
          customer_phone: phone || undefined,
          note,
          items: lines.map((line) => ({ item_id: line.item.id, qty: line.qty, option_ids: line.options.map(o => o.id) })),
        },
      });
      setCart({}); setPhone(''); setNote('');
      setMessage(ar ? 'تم إنشاء الطلب وإرساله للمطبخ' : 'Order created and sent to the kitchen');
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  };

  if (!menu && error) return <div className="p-4"><Err error={error} /></div>;
  if (!menu) return <Spinner label={t('loading')} />;

  return (
    <div ref={rootRef} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-black text-stone-900">{ar ? 'نقطة البيع' : 'Point of sale'}</h1><p className="text-sm font-semibold text-stone-400">{ar ? 'أنشئ طلبًا من الكاشير بنفس قائمة الأسعار والإضافات' : 'Create counter orders using the same server-side menu prices'}</p></div>
        <span className="rounded-full bg-teal-50 px-3 py-1.5 text-xs font-extrabold text-teal-800">{ar ? 'متصل بالمطبخ' : 'Kitchen connected'}</span>
      </div>
      {error != null && <Err error={error} />}
      {!activeShift && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{ar ? 'لا توجد وردية مفتوحة: التحصيلات ستسجل خارج الصندوق. افتح وردية من صفحة المالية إن أردت ربطها.' : 'No open shift: payments will be recorded outside a drawer. Open a shift on the finance page to link them.'}</p>}
      {message && (
        <div className="inline-flex w-full items-center gap-2 rounded-2xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-extrabold text-green-800">
          <AnimatedCheck variant="badge" tone="emerald" size={18} />
          <span>{message}</span>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <section className="space-y-4">
          {(menu.categories.length ? menu.categories : [{ id: '', name: ar ? 'الأصناف' : 'Items' }]).map((cat) => (
            <div key={cat.id} data-card className="group-card p-4">
              <h2 className="mb-3 text-base font-black text-stone-800">{ar ? cat.name : (cat.name_en || cat.name)}</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {menu.items.filter((item) => !cat.id || item.category_id === cat.id).map((item) => {
                  const disabled = item.available === false || item.sold_out === true;
                  return <button key={item.id} disabled={disabled} onClick={() => choose(item)} className="flex items-center justify-between gap-3 rounded-2xl border border-black/[0.05] bg-[#fafafa] px-3 py-3 text-start transition hover:-translate-y-0.5 hover:border-teal-300 hover:bg-teal-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40">
                    <span className="min-w-0"><span className="block truncate text-sm font-extrabold text-stone-800">{ar ? item.name : (item.name_en || item.name)}</span>{disabled && <span className="text-[11px] font-bold text-red-500">{ar ? 'غير متاح' : 'Unavailable'}</span>}</span>
                    <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-black text-teal-800 shadow-sm">{money(lang, item.price, currency)}</span>
                  </button>;
                })}
              </div>
            </div>
          ))}
        </section>
        <aside className="h-fit group-card p-4 lg:sticky lg:top-24">
          <h2 className="mb-3 text-lg font-black text-stone-900">{ar ? 'طلب جديد' : 'New order'}</h2>
          <div className="mb-3 space-y-2">
            {!lines.length && <p className="rounded-2xl bg-[#f5f5f7] p-4 text-center text-sm font-bold text-stone-400">{ar ? 'اضغط على صنف لإضافته' : 'Tap an item to add it'}</p>}
            <AnimatePresence mode="popLayout" initial={false}>
              {Object.entries(cart).map(([key, line]) => (
                <motion.div
                  key={key}
                  layout
                  initial={reduced ? { opacity: 1 } : { opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -6 }}
                  transition={reduced ? { duration: 0.08 } : { type: 'spring', bounce: 0, duration: 0.28 }}
                  className="flex items-center gap-2 rounded-2xl bg-[#f5f5f7] p-2"
                >
                  <span className="min-w-0 flex-1 text-sm font-bold">{ar ? line.item.name : (line.item.name_en || line.item.name)}{line.options.length > 0 && <span className="block text-xs text-stone-500">{line.options.map(o => ar ? o.name : (o.name_en || o.name)).join(' · ')}</span>}</span>
                  <OdometerStepper
                    value={line.qty}
                    min={0}
                    max={10}
                    size="sm"
                    onChange={(next) => change(key, next - line.qty)}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            <Select value={service} onChange={(e) => setService(e.target.value as 'pos' | 'takeaway')}><option value="pos">{ar ? 'طلب كاشير' : 'Counter order'}</option><option value="takeaway">{ar ? 'تيك أواي' : 'Takeaway'}</option></Select>
            <Select value={payment} onChange={(e) => setPayment(e.target.value)}>
              {payMethods.map((m) => (
                <option key={m.id} value={m.id}>{ar ? m.label_ar : m.label_en || m.label_ar}</option>
              ))}
              <option value="unpaid">{ar ? 'آجل / غير مدفوع' : 'Unpaid'}</option>
            </Select>
            <Input aria-label={ar ? 'هاتف العميل (اختياري)' : 'Customer phone (optional)'} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={ar ? 'هاتف العميل (اختياري)' : 'Customer phone (optional)'} dir="ltr" />
            <Input aria-label={ar ? 'ملاحظة الطلب (اختياري)' : 'Order note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} placeholder={ar ? 'ملاحظة الطلب (اختياري)' : 'Order note (optional)'} />
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-black/5 pt-3"><span className="text-sm font-bold text-stone-500">{ar ? 'الإجمالي' : 'Total'}</span><strong className="text-xl font-black tabular-nums text-teal-800">{money(lang, total, currency)}</strong></div>
          <MorphActionBtn
            className="mt-3 w-full text-sm"
            busy={busy}
            disabled={!lines.length}
            onClick={submit}
            busyLabel={ar ? 'بنبعت…' : 'Sending…'}
            idleLabel={ar ? 'إرسال للمطبخ' : 'Send to kitchen'}
          />
        </aside>
      </div>
      <Modal open={!!selectedItem} onClose={() => setSelectedItem(null)} title={selectedItem ? (ar ? selectedItem.name : (selectedItem.name_en || selectedItem.name)) : ''}>
        {selectedItem && <div className="space-y-4">
          {selectedItem.groups.map(group => <fieldset key={group.id} className="space-y-2">
            <legend className="font-bold">{ar ? group.name : (group.name_en || group.name)} {group.required && <span className="text-xs text-red-600">{ar ? '(مطلوب)' : '(required)'}</span>}</legend>
            {group.options.map(option => <label key={option.id} className="flex items-center gap-2 rounded-xl bg-stone-50 p-2 text-sm">
              <input type={group.selection === 'single' ? 'radio' : 'checkbox'} name={`group-${group.id}`} checked={(selectedOptions[group.id] || []).includes(option.id)} onChange={e => setSelectedOptions(prev => ({ ...prev, [group.id]: group.selection === 'single' ? [option.id] : e.target.checked ? [...(prev[group.id] || []), option.id] : (prev[group.id] || []).filter(id => id !== option.id) }))} />
              <span>{ar ? option.name : (option.name_en || option.name)} {option.price_delta ? `(+${money(lang, option.price_delta, currency)})` : ''}</span>
            </label>)}
          </fieldset>)}
          <Btn disabled={selectedItem.groups.some(g => g.required && !(selectedOptions[g.id] || []).length)} onClick={() => {
            const ids = Object.values(selectedOptions).flat();
            add(selectedItem, selectedItem.groups.flatMap(g => g.options).filter(o => ids.includes(o.id)));
            setSelectedItem(null);
          }}>{ar ? 'إضافة للطلب' : 'Add to order'}</Btn>
        </div>}
      </Modal>
    </div>
  );
}
