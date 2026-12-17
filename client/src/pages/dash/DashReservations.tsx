import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { useDashLang } from '../../stores/dashlang';
import { dashT } from '../../lib/i18n';
import { useAuth, currentMembership} from '../../stores/auth';
import { AnimatedCheck, Btn, Err, Input, Modal, Select, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

type Reservation = {
  id: string;
  customer_name: string;
  phone: string;
  party_size: number;
  date: string;
  time: string;
  table_number: number | null;
  note?: string;
  status: 'booked' | 'arrived' | 'no_show' | 'cancelled';
  created_at: number;
};
type Day = {
  date: string;
  reservations: Reservation[];
  summary: { bookings: number; covers: number; arrived: number; no_show: number };
  table_count: number;
};

const todayISO = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const statusTone: Record<Reservation['status'], string> = {
  booked: 'bg-sky-50 text-sky-700',
  arrived: 'bg-emerald-50 text-emerald-700',
  no_show: 'bg-amber-50 text-amber-800',
  cancelled: 'bg-stone-100 text-stone-500',
};

export default function DashReservations() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const ar = lang === 'ar';
  const shop = useAuth((st) => currentMembership(st.me, st.shopId)?.shop);
  const tableCount = Math.max(0, Number(shop?.table_count) || 0);
  const [date, setDate] = useState(todayISO());
  const [day, setDay] = useState<Day | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ customer_name: '', phone: '', party_size: '2', time: '20:00', table_number: '', note: '' });
  const [formError, setFormError] = useState<unknown>(null);

  const load = useCallback(async (d: string) => {
    setLoading(true);
    setError(null);
    try {
      setDay(await api<Day>(`/api/shop/reservations?date=${encodeURIComponent(d)}`));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(date);
  }, [date, load]);

  const rows = day?.reservations || [];
  const active = useMemo(() => rows.filter((r) => r.status === 'booked' || r.status === 'arrived'), [rows]);
  const closed = useMemo(() => rows.filter((r) => r.status === 'no_show' || r.status === 'cancelled'), [rows]);

  const submit = async () => {
    setBusy(true);
    setFormError(null);
    try {
      await api('/api/shop/reservations', {
        method: 'POST',
        body: {
          customer_name: form.customer_name.trim(),
          phone: form.phone.trim(),
          party_size: Number(form.party_size) || 1,
          date,
          time: form.time,
          table_number: form.table_number || undefined,
          note: form.note.trim() || undefined,
        },
      });
      setOpen(false);
      setForm({ customer_name: '', phone: '', party_size: '2', time: '20:00', table_number: '', note: '' });
      toast(ar ? 'تم تسجيل الحجز' : 'Reservation saved');
      await load(date);
    } catch (e) {
      setFormError(e);
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (r: Reservation, status: Reservation['status']) => {
    try {
      await api(`/api/shop/reservations/${r.id}`, { method: 'PATCH', body: { status } });
      await load(date);
    } catch (e) {
      toast((e as { message?: string })?.message || (ar ? 'تعذر تحديث الحجز' : 'Could not update the reservation'));
    }
  };

  const label = (s: Reservation['status']) =>
    s === 'booked' ? (ar ? 'محجوز' : 'Booked') : s === 'arrived' ? (ar ? 'وصل' : 'Arrived') : s === 'no_show' ? (ar ? 'لم يحضر' : 'No-show') : (ar ? 'ملغي' : 'Cancelled');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-stone-900">{ar ? 'حجوزات الترابيزات' : 'Table reservations'}</h1>
          <p className="text-sm font-semibold text-stone-400">{ar ? 'سجّل الحجز، وتابع وصول الضيوف على مدار اليوم' : 'Record bookings and track arrivals through the day'}</p>
        </div>
        <div className="flex items-end gap-2">
          <label className="text-xs font-extrabold text-stone-500">
            <span className="mb-1 block">{ar ? 'اليوم' : 'Day'}</span>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value || todayISO())} aria-label={ar ? 'تاريخ الحجوزات' : 'Reservations date'} className="w-44" />
          </label>
          <Btn onClick={() => setOpen(true)}>{ar ? 'حجز جديد' : 'New reservation'}</Btn>
        </div>
      </div>

      {error != null && <Err error={error} />}

      {day && (
        <div className="grid gap-2 sm:grid-cols-4">
          {[
            { k: ar ? 'حجوزات' : 'Bookings', v: day.summary.bookings },
            { k: ar ? 'أفراد' : 'Covers', v: day.summary.covers },
            { k: ar ? 'حضروا' : 'Arrived', v: day.summary.arrived },
            { k: ar ? 'لم يحضروا' : 'No-shows', v: day.summary.no_show },
          ].map((s) => (
            <div key={s.k} className="group-card p-3">
              <div className="text-xs font-extrabold text-stone-400">{s.k}</div>
              <div className="text-2xl font-black tabular-nums text-stone-900">{s.v}</div>
            </div>
          ))}
        </div>
      )}

      {loading && !day ? (
        <Spinner label={t('loading')} />
      ) : (
        <div className="space-y-3">
          {active.length === 0 && closed.length === 0 && (
            <p className="rounded-3xl bg-white p-8 text-center text-sm font-bold text-stone-400 shadow-sm">
              {ar ? 'مفيش حجوزات في اليوم ده' : 'No reservations for this day'}
            </p>
          )}

          {active.length > 0 && (
            <div className="group-card divide-y divide-black/5">
              {active.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-3 p-3.5">
                  <span className="w-14 shrink-0 text-lg font-black tabular-nums text-teal-800" dir="ltr">{r.time}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-extrabold text-stone-900">{r.customer_name}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${statusTone[r.status]}`}>{label(r.status)}</span>
                      {r.table_number ? (
                        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-bold text-stone-600">{ar ? `ترابيزة ${r.table_number}` : `Table ${r.table_number}`}</span>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-bold text-stone-500">
                      <span>{ar ? `${r.party_size} أفراد` : `${r.party_size} guests`}</span>
                      <a href={`tel:${r.phone.replace(/\s/g, '')}`} className="text-teal-700 underline-offset-2 hover:underline" dir="ltr">{r.phone}</a>
                      {r.note && <span className="text-stone-400">· {r.note}</span>}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {r.status === 'booked' && (
                      <>
                        <Btn variant="soft" onClick={() => setStatus(r, 'arrived')}>{ar ? 'وصل' : 'Arrived'}</Btn>
                        <Btn variant="ghost" onClick={() => setStatus(r, 'no_show')}>{ar ? 'لم يحضر' : 'No-show'}</Btn>
                      </>
                    )}
                    <Btn variant="ghost" onClick={() => setStatus(r, 'cancelled')}>{ar ? 'إلغاء' : 'Cancel'}</Btn>
                  </div>
                </div>
              ))}
            </div>
          )}

          {closed.length > 0 && (
            <div className="group-card p-3">
              <h2 className="mb-2 px-1 text-xs font-black text-stone-400">{ar ? 'منتهية' : 'Closed'}</h2>
              <ul className="space-y-1">
                {closed.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl px-1 py-1.5 text-sm">
                    <span className="w-14 shrink-0 font-bold tabular-nums text-stone-500" dir="ltr">{r.time}</span>
                    <span className="min-w-0 flex-1 truncate font-bold text-stone-600">{r.customer_name}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${statusTone[r.status]}`}>{label(r.status)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={ar ? 'حجز جديد' : 'New reservation'}>
        <div className="space-y-3">
          <label className="block text-xs font-extrabold text-stone-500">
            <span className="mb-1 block">{ar ? 'اسم صاحب الحجز' : 'Guest name'}</span>
            <Input value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} autoComplete="name" />
          </label>
          <label className="block text-xs font-extrabold text-stone-500">
            <span className="mb-1 block">{ar ? 'رقم الهاتف' : 'Phone'}</span>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} inputMode="tel" dir="ltr" autoComplete="tel" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block text-xs font-extrabold text-stone-500">
              <span className="mb-1 block">{ar ? 'عدد الأفراد' : 'Party size'}</span>
              <Input value={form.party_size} onChange={(e) => setForm({ ...form, party_size: e.target.value.replace(/[^\d]/g, '') })} inputMode="numeric" />
            </label>
            <label className="block text-xs font-extrabold text-stone-500">
              <span className="mb-1 block">{ar ? 'الوقت' : 'Time'}</span>
              <Input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </label>
          </div>
          <label className="block text-xs font-extrabold text-stone-500">
            <span className="mb-1 block">{ar ? 'الترابيزة (اختياري)' : 'Table (optional)'}</span>
            <Select value={form.table_number} onChange={(e) => setForm({ ...form, table_number: e.target.value })}>
              <option value="">{ar ? 'بدون تحديد' : 'Unassigned'}</option>
              {Array.from({ length: tableCount }, (_, i) => i + 1).map((n) => (
                <option key={n} value={String(n)}>{ar ? `ترابيزة ${n}` : `Table ${n}`}</option>
              ))}
            </Select>
          </label>
          <label className="block text-xs font-extrabold text-stone-500">
            <span className="mb-1 block">{ar ? 'ملاحظة (اختياري)' : 'Note (optional)'}</span>
            <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} maxLength={200} />
          </label>
          {formError != null && <Err error={formError} />}
          <div className="flex gap-2">
            <Btn onClick={submit} disabled={busy}>{busy ? '…' : (ar ? 'حفظ الحجز' : 'Save reservation')}</Btn>
            <Btn variant="ghost" onClick={() => setOpen(false)}>{ar ? 'إلغاء' : 'Cancel'}</Btn>
          </div>
          {!tableCount && <p className="text-xs font-bold text-amber-700">{ar ? 'المحل مش محدد له عدد ترابيزات — تقدر تحفظ الحجز من غير ترابيزة.' : 'This shop has no table count set, so the booking can be saved without a table.'}</p>}
        </div>
      </Modal>
    </div>
  );
}
