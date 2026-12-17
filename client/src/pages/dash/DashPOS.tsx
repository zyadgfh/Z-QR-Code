import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT, money } from '../../lib/i18n';
import { useAuth, currentMembership} from '../../stores/auth';
import { AnimatedCheck, Btn, Err, Input, Modal, MorphActionBtn, OdometerStepper, Select, Spinner } from '../../components/ui';
import { staggerCards } from '../../lib/anim';

type Option = { id: string; name: string; name_en?: string | null; price_delta: number };
type Group = { id: string; name: string; name_en?: string | null; selection: 'single' | 'multi'; required: boolean; options: Option[] };
type Item = { id: string; name: string; name_en?: string | null; price: number; category_id: string; available: boolean; sold_out?: boolean; groups: Group[] };
type Category = { id: string; name: string; name_en?: string | null };
type Menu = { items: Item[]; categories: Category[] };
type CartLine = { item: Item; qty: number; options: Option[] };
type Service = 'dine_in' | 'takeaway';
type PayMethod = { id: string; label_ar: string; label_en?: string; kind: string };
type Receipt = {
  id: string;
  /** الرقم اليومي للفرع — بيتطبع على الإيصال بدل آخر ٤ حروف */
  order_no?: number | null;
  total: number;
  service: Service;
  table: number | null;
  paymentLabel: string;
  cash: number | null;
  change: number | null;
  lines: { name: string; qty: number; unit: number; options: string[]; lineTotal: number }[];
  at: number;
};

/** إيصال الكاشير — نافذة طباعة نظيفة (تصلح حرارية 80مم أو PDF) */
function printPosReceipt(r: Receipt, shopName: string, currency: string, lang: 'ar' | 'en') {
  const ar = lang === 'ar';
  const esc = (v: unknown) => String(v ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
  const m = (n: number) => `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${currency}`;
  const rows = r.lines
    .map(
      (l) => `<tr><td>${esc(l.qty)} × ${esc(l.name)}${l.options.length ? `<div class="opt">${esc(l.options.join(' · '))}</div>` : ''}</td><td class="amt">${esc(m(l.lineTotal))}</td></tr>`
    )
    .join('');
  const where = r.table ? `${ar ? 'ترابيزة' : 'Table'} ${r.table}` : r.service === 'takeaway' ? (ar ? 'تيك أواي' : 'Takeaway') : ar ? 'صالة' : 'Dine-in';
  const w = window.open('', '_blank', 'width=380,height=600');
  if (!w) return;
  w.document.write(`<!doctype html><html dir="${ar ? 'rtl' : 'ltr'}" lang="${lang}"><head><meta charset="utf-8"><title>${esc(shopName)} — ${esc(r.order_no || r.id.slice(-4))}</title>
<style>
  @page { margin: 6mm; }
  body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; padding: 8px 10px; color: #111; width: 72mm; }
  h1 { font-size: 16px; margin: 0 0 2px; text-align: center; }
  .meta { text-align: center; font-size: 11px; color: #444; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  td { padding: 3px 0; vertical-align: top; }
  .amt { text-align: left; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .opt { font-size: 10px; color: #666; }
  .tot { border-top: 1px dashed #999; margin-top: 6px; padding-top: 6px; font-size: 14px; font-weight: 700; display: flex; justify-content: space-between; }
  .pay { font-size: 11px; margin-top: 4px; display: flex; justify-content: space-between; }
  .foot { margin-top: 10px; text-align: center; font-size: 10px; color: #666; }
</style></head><body>
<h1>${esc(shopName)}</h1>
<div class="meta">${esc(where)} · #${esc(r.order_no || r.id.slice(-4))} · ${esc(new Date(r.at).toLocaleString(ar ? 'ar-EG' : 'en-GB'))}</div>
<table>${rows}</table>
<div class="tot"><span>${ar ? 'الإجمالي' : 'Total'}</span><span>${esc(m(r.total))}</span></div>
<div class="pay"><span>${esc(r.paymentLabel)}</span><span>${esc(m(r.total))}</span></div>
${r.cash != null ? `<div class="pay"><span>${ar ? 'المدفوع' : 'Cash received'}</span><span>${esc(m(r.cash))}</span></div><div class="pay"><span>${ar ? 'الباقي' : 'Change'}</span><span>${esc(m(r.change || 0))}</span></div>` : ''}
<div class="foot">${ar ? 'شكرًا لزيارتكم' : 'Thank you'}</div>
</body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

export default function DashPOS() {
  const { lang } = useDashLang();
  const shop = useAuth((st) => currentMembership(st.me, st.shopId)?.shop);
  const currency = shop?.currency || 'EGP';
  const tableCount = Math.max(0, Number(shop?.table_count) || 0);
  const t = dashT(lang);
  const ar = lang === 'ar';
  const [activeShift, setActiveShift] = useState<{ branch_id: string | null } | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [selectedItem, setSelectedItem] = useState<Item | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string[]>>({});
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [service, setService] = useState<Service>('dine_in');
  const [table, setTable] = useState('');
  const [payment, setPayment] = useState('cash');
  const [cash, setCash] = useState('');
  const [q, setQ] = useState('');
  const [activeCat, setActiveCat] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  // طرق الدفع بتيجي من إعدادات المحل (مش قائمة ثابتة في الكود) — والكاشير بياخد اللي مفعّل بس
  const [payMethods, setPayMethods] = useState<PayMethod[]>([]);
  useEffect(() => {
    let alive = true;
    api<{ methods: (PayMethod & { enabled?: boolean })[] }>('/api/shop/payment-methods')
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
  const cashKind = payMethods.find((m) => m.id === payment)?.kind === 'cash';
  const cashNum = Number(cash);
  const change = cashKind && cash !== '' && Number.isFinite(cashNum) ? Math.round((cashNum - total) * 100) / 100 : null;
  const paymentLabel = payMethods.find((m) => m.id === payment)
    ? (ar ? payMethods.find((m) => m.id === payment)!.label_ar : payMethods.find((m) => m.id === payment)!.label_en || payMethods.find((m) => m.id === payment)!.label_ar)
    : (ar ? 'غير مدفوع' : 'Unpaid');

  const add = (item: Item, options: Option[] = []) => {
    const key = `${item.id}:${options.map(o => o.id).sort().join(',')}`;
    setCart((prev) => ({ ...prev, [key]: { item, options, qty: Math.min(10, (prev[key]?.qty || 0) + 1) } }));
  };
  const choose = (item: Item) => {
    if (!item.groups?.length) { add(item); return; }
    setSelectedOptions({}); setSelectedItem(item);
  };
  const change_qty = (id: string, delta: number) => setCart((prev) => {
    const next = { ...prev };
    const line = next[id];
    if (!line) return prev;
    if (line.qty + delta <= 0) delete next[id];
    else next[id] = { ...line, qty: Math.min(10, line.qty + delta) };
    return next;
  });

  const matches = (item: Item) => {
    const needle = q.trim().toLowerCase();
    if (!needle) return true;
    return `${item.name} ${item.name_en || ''}`.toLowerCase().includes(needle);
  };

  const submit = async () => {
    if (!lines.length) return;
    setBusy(true); setMessage(null); setError(null);
    const snapshot: Receipt['lines'] = lines.map((line) => ({
      name: ar ? line.item.name : (line.item.name_en || line.item.name),
      qty: line.qty,
      unit: line.item.price,
      options: line.options.map((o) => (ar ? o.name : (o.name_en || o.name))),
      lineTotal: Math.round((line.item.price + line.options.reduce((v, o) => v + o.price_delta, 0)) * line.qty * 100) / 100,
    }));
    const wantedTable = service === 'dine_in' && table ? Number(table) : null;
    try {
      const created = await api<{ id: string; total: number }>('/api/shop/orders/pos', {
        method: 'POST',
        body: {
          service: service === 'takeaway' ? 'takeaway' : 'pos',
          table: wantedTable || undefined,
          branch_id: activeShift?.branch_id || undefined,
          payment_method: payment,
          customer_phone: phone || undefined,
          note,
          items: lines.map((line) => ({ item_id: line.item.id, qty: line.qty, option_ids: line.options.map(o => o.id) })),
        },
      });
      setReceipt({
        id: created.id,
        total: Number(created.total ?? total),
        service,
        table: wantedTable,
        paymentLabel,
        cash: cashKind && cash !== '' ? cashNum : null,
        change: cashKind && change !== null ? change : null,
        lines: snapshot,
        at: Date.now(),
      });
      setCart({}); setPhone(''); setNote(''); setCash('');
      setMessage(ar ? 'تم إنشاء الطلب وإرساله للمطبخ' : 'Order created and sent to the kitchen');
    } catch (e) { setError(e); }
    finally { setBusy(false); }
  };

  if (!menu && error) return <div className="p-4"><Err error={error} /></div>;
  if (!menu) return <Spinner label={t('loading')} />;

  const visibleCats = (menu.categories.length ? menu.categories : [{ id: '', name: ar ? 'الأصناف' : 'Items' }])
    .filter((cat) => !activeCat || cat.id === activeCat);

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
          {receipt && (
            <button type="button" onClick={() => setReceipt(receipt)} className="ms-auto rounded-full bg-white px-3 py-1 text-xs font-black text-green-800 shadow-sm">
              {ar ? 'عرض الإيصال' : 'View receipt'}
            </button>
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <section className="space-y-4">
          {/* بحث سريع + شرائح الأقسام: الكاشير يلاقي الصنف في ثانية */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={ar ? 'ابحث عن صنف…' : 'Search items…'}
              aria-label={ar ? 'بحث في أصناف الكاشير' : 'Search POS items'}
              className="w-full rounded-2xl border border-black/[0.06] bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 outline-none placeholder:font-normal placeholder:text-stone-400 focus:ring-2 focus:ring-teal-500/30 sm:w-64"
            />
            <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label={ar ? 'أقسام المنيو' : 'Menu categories'}>
              <button
                type="button"
                onClick={() => setActiveCat('')}
                aria-pressed={activeCat === ''}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-extrabold transition ${activeCat === '' ? 'bg-teal-700 text-white' : 'bg-white text-stone-600 shadow-sm hover:bg-stone-50'}`}
              >
                {ar ? 'الكل' : 'All'}
              </button>
              {menu.categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setActiveCat(activeCat === c.id ? '' : c.id)}
                  aria-pressed={activeCat === c.id}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-extrabold transition ${activeCat === c.id ? 'bg-teal-700 text-white' : 'bg-white text-stone-600 shadow-sm hover:bg-stone-50'}`}
                >
                  {ar ? c.name : (c.name_en || c.name)}
                </button>
              ))}
            </div>
          </div>

          {visibleCats.map((cat) => {
            const catItems = menu.items.filter((item) => (!cat.id || item.category_id === cat.id) && matches(item));
            if (!catItems.length) return null;
            return (
              <div key={cat.id} data-card className="group-card p-4">
                <h2 className="mb-3 text-base font-black text-stone-800">{ar ? cat.name : (cat.name_en || cat.name)}</h2>
                <div className="grid gap-2 sm:grid-cols-2">
                  {catItems.map((item) => {
                    const disabled = item.available === false || item.sold_out === true;
                    return <button key={item.id} disabled={disabled} onClick={() => choose(item)} className="flex items-center justify-between gap-3 rounded-2xl border border-black/[0.05] bg-[#fafafa] px-3 py-3 text-start transition hover:-translate-y-0.5 hover:border-teal-300 hover:bg-teal-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40">
                      <span className="min-w-0"><span className="block truncate text-sm font-extrabold text-stone-800">{ar ? item.name : (item.name_en || item.name)}</span>{disabled && <span className="text-[11px] font-bold text-red-500">{ar ? 'غير متاح' : 'Unavailable'}</span>}</span>
                      <span className="shrink-0 rounded-full bg-white px-2.5 py-1 text-xs font-black text-teal-800 shadow-sm">{money(lang, item.price, currency)}</span>
                    </button>;
                  })}
                </div>
              </div>
            );
          })}
          {!menu.items.some(matches) && (
            <p className="rounded-2xl bg-white p-6 text-center text-sm font-bold text-stone-400">{ar ? 'مفيش صنف بالاسم ده' : 'No item matches that name'}</p>
          )}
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
                    onChange={(next) => change_qty(key, next - line.qty)}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          </div>

          {/* صالة أو تيك أواي + رقم الترابيزة */}
          <div className="mb-2" role="group" aria-label={ar ? 'نوع الخدمة' : 'Service type'}>
            <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#f5f5f7] p-1">
              {(['dine_in', 'takeaway'] as Service[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setService(s)}
                  aria-pressed={service === s}
                  className={`rounded-xl px-3 py-2 text-xs font-extrabold transition ${service === s ? 'bg-white text-teal-800 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}
                >
                  {s === 'dine_in' ? (ar ? 'صالة' : 'Dine-in') : (ar ? 'تيك أواي' : 'Takeaway')}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
            {service === 'dine_in' && (
              tableCount > 0 ? (
                <Select aria-label={ar ? 'رقم الترابيزة' : 'Table number'} value={table} onChange={(e) => setTable(e.target.value)}>
                  <option value="">{ar ? 'بدون ترابيزة (كاشير)' : 'No table (counter)'}</option>
                  {Array.from({ length: tableCount }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={String(n)}>{ar ? `ترابيزة ${n}` : `Table ${n}`}</option>
                  ))}
                </Select>
              ) : (
                <Input aria-label={ar ? 'رقم الترابيزة' : 'Table number'} value={table} onChange={(e) => setTable(e.target.value.replace(/[^\d]/g, '').slice(0, 3))} placeholder={ar ? 'رقم الترابيزة (اختياري)' : 'Table number (optional)'} inputMode="numeric" />
              )
            )}
            <Select aria-label={ar ? 'طريقة الدفع' : 'Payment method'} value={payment} onChange={(e) => setPayment(e.target.value)}>
              {payMethods.map((m) => (
                <option key={m.id} value={m.id}>{ar ? m.label_ar : m.label_en || m.label_ar}</option>
              ))}
              <option value="unpaid">{ar ? 'آجل / غير مدفوع' : 'Unpaid'}</option>
            </Select>
            <Input aria-label={ar ? 'هاتف العميل (اختياري)' : 'Customer phone (optional)'} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={ar ? 'هاتف العميل (اختياري)' : 'Customer phone (optional)'} dir="ltr" />
            <Input aria-label={ar ? 'ملاحظة الطلب (اختياري)' : 'Order note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} placeholder={ar ? 'ملاحظة الطلب (اختياري)' : 'Order note (optional)'} />
          </div>

          {/* الكاش: المبلغ المستلم والباقي */}
          {cashKind && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Input aria-label={ar ? 'المبلغ المستلم' : 'Cash received'} value={cash} onChange={(e) => setCash(e.target.value.replace(/[^\d.]/g, ''))} placeholder={ar ? 'المستلم' : 'Received'} inputMode="decimal" dir="ltr" />
              <div className={`flex items-center justify-between rounded-xl px-3 py-2 text-sm font-extrabold ${change !== null && change < 0 ? 'bg-red-50 text-red-700' : 'bg-teal-50 text-teal-800'}`}>
                <span>{ar ? (change !== null && change < 0 ? 'ناقص' : 'الباقي') : (change !== null && change < 0 ? 'Short' : 'Change')}</span>
                <span className="tabular-nums">{change === null ? '—' : money(lang, Math.abs(change), currency)}</span>
              </div>
            </div>
          )}

          <div className="mt-4 flex items-center justify-between border-t border-black/5 pt-3"><span className="text-sm font-bold text-stone-500">{ar ? 'الإجمالي' : 'Total'}</span><strong className="text-xl font-black tabular-nums text-teal-800">{money(lang, total, currency)}</strong></div>
          <MorphActionBtn
            className="mt-3 w-full text-sm"
            busy={busy}
            disabled={!lines.length}
            onClick={submit}
            busyLabel={ar ? 'بنبعت…' : 'Sending…'}
            idleLabel={ar ? 'تحصيل وإرسال للمطبخ' : 'Charge and send to kitchen'}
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

      {/* إيصال الطلب بعد التحصيل */}
      <Modal open={!!receipt} onClose={() => setReceipt(null)} title={ar ? 'الإيصال' : 'Receipt'}>
        {receipt && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#f5f5f7] p-4 text-sm">
              <div className="flex items-center justify-between font-black">
                <span>{ar ? `طلب #${receipt.order_no || receipt.id.slice(-4)}` : `Order #${receipt.order_no || receipt.id.slice(-4)}`}</span>
                <span className="tabular-nums">{money(lang, receipt.total, currency)}</span>
              </div>
              <div className="mt-1 text-xs font-bold text-stone-500">
                {receipt.table ? (ar ? `ترابيزة ${receipt.table}` : `Table ${receipt.table}`) : receipt.service === 'takeaway' ? (ar ? 'تيك أواي' : 'Takeaway') : (ar ? 'صالة' : 'Dine-in')}
                {' · '}{receipt.paymentLabel}
                {receipt.cash != null && ` · ${ar ? 'الباقي' : 'Change'} ${money(lang, receipt.change || 0, currency)}`}
              </div>
              <ul className="mt-3 space-y-1 border-t border-black/5 pt-2">
                {receipt.lines.map((l, i) => (
                  <li key={i} className="flex items-start justify-between gap-2 text-xs font-bold text-stone-700">
                    <span className="min-w-0">{l.qty} × {l.name}{l.options.length > 0 && <span className="block font-normal text-stone-500">{l.options.join(' · ')}</span>}</span>
                    <span className="shrink-0 tabular-nums">{money(lang, l.lineTotal, currency)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-wrap gap-2">
              <Btn onClick={() => printPosReceipt(receipt, shop?.name || '', currency, lang)}>{ar ? 'طباعة الإيصال' : 'Print receipt'}</Btn>
              <Btn variant="ghost" onClick={() => setReceipt(null)}>{ar ? 'طلب جديد' : 'New order'}</Btn>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
