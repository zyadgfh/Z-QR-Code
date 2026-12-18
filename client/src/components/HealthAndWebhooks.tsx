import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate } from '../lib/i18n';
import { AnimIcon, Btn, Card, CardHead, Err, Field, Input, Spinner } from './ui';

/**
 * صفحة صحة المستأجر (المرحلة 3): كل حاجة من البيانات المتخزنة، قراءة واحدة للمحل.
 * مفيش فحص شبكة ولا استطلاع — الصفحة بتتفتح لما المنصة تطلبها وبس.
 */

type Health = {
  shop: { id: string; slug: string; name: string; archived: boolean; locked: boolean };
  menu: { reachable: boolean; items_total: number; items_available: number };
  orders: { last_order_at: number | null; last_order_age_ms: number | null; last_order_total: number | null; last_order_status: string | null };
  backup: { connected: boolean; last_success_at: number | null; last_success_age_ms: number | null; last_status: string | null; last_error: boolean };
  telegram: { shop_linked: boolean; linked_at: number | null; staff_linked: number };
  push: { devices: number; subscribed: boolean };
  subscription: { status: string; plan: string | null; read_only: boolean; paid_until: number | null; trial_ends_at: number | null; days_left: number | null; grace_until?: number | null };
  checked_at: number;
};

function age(ms: number | null, ar: boolean) {
  if (ms == null) return ar ? 'ولا مرة' : 'never';
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} ${ar ? 'دقيقة' : 'min'}`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} ${ar ? 'ساعة' : 'h'}`;
  return `${Math.round(h / 24)} ${ar ? 'يوم' : 'd'}`;
}

function Row({ label, ok, value, ar }: { label: string; ok: boolean | null; value: string; ar: boolean }) {
  return (
    <div className="flex items-center gap-2.5 rounded-2xl bg-[#f5f5f7] px-3.5 py-2.5">
      <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${ok === null ? 'bg-stone-100 text-stone-500' : ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
        <AnimIcon name={ok === false ? 'warning' : 'shield'} size={14} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-extrabold text-stone-700">{label}</span>
        <span className="block text-[11px] font-bold text-stone-400">{value}</span>
      </span>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${ok === null ? 'bg-stone-100 text-stone-500' : ok ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
        {ok === null ? (ar ? 'غير معروف' : 'unknown') : ok ? (ar ? 'تمام' : 'ok') : ar ? 'محتاج تدخل' : 'needs attention'}
      </span>
    </div>
  );
}

export default function HealthPanel({ shopId, lang }: { shopId: string; lang: 'ar' | 'en' }) {
  const ar = lang === 'ar';
  const [data, setData] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api<Health>(`/api/admin/shops/${shopId}/health`)
      .then(setData)
      .catch((e) => setError(e.message));
  };
  useEffect(load, [shopId]);

  const subOk = data ? data.subscription.status === 'active' || data.subscription.status === 'trial' : null;

  return (
    <Card>
      <CardHead
        icon="chart"
        title={ar ? 'صحة الكافيه' : 'Café health'}
        desc={ar ? 'قراءة واحدة من البيانات المتخزنة — آخر طلب، النسخ الاحتياطي، تيليجرام، الإشعارات، والاشتراك.' : 'One read from stored data: last order, backup, Telegram, push, subscription.'}
        action={<Btn variant="soft" onClick={load}>{ar ? 'تحديث' : 'Refresh'}</Btn>}
      />
      {error && <Err error={error} />}
      {!data && !error && <Spinner label={ar ? 'بنقرا الحالة' : 'Reading health'} />}
      {data && (
        <div className="space-y-1.5">
          <Row ar={ar} label={ar ? 'المنيو' : 'Menu'} ok={data.menu.reachable} value={ar ? `${data.menu.items_available} صنف متاح من ${data.menu.items_total}` : `${data.menu.items_available} of ${data.menu.items_total} items available`} />
          <Row ar={ar} label={ar ? 'آخر طلب' : 'Last order'} ok={data.orders.last_order_at ? true : false} value={data.orders.last_order_at ? `${age(data.orders.last_order_age_ms, ar)} · ${fmtDate(lang, data.orders.last_order_at)}` : ar ? 'مفيش طلبات' : 'no orders'} />
          <Row ar={ar} label={ar ? 'نسخة الدرايف' : 'Drive backup'} ok={data.backup.connected ? !data.backup.last_error : null} value={data.backup.connected ? `${ar ? 'آخر نجاح' : 'last success'}: ${age(data.backup.last_success_age_ms, ar)}` : ar ? 'مش مربوط' : 'not connected'} />
          <Row ar={ar} label={ar ? 'تيليجرام' : 'Telegram'} ok={data.telegram.shop_linked || data.telegram.staff_linked > 0} value={data.telegram.shop_linked ? (ar ? 'الكافيه مربوط' : 'café linked') : ar ? `${data.telegram.staff_linked} موظف مربوط` : `${data.telegram.staff_linked} staff linked`} />
          <Row ar={ar} label={ar ? 'إشعارات الموبايل' : 'Push'} ok={data.push.subscribed} value={ar ? `${data.push.devices} جهاز` : `${data.push.devices} devices`} />
          <Row ar={ar} label={ar ? 'الاشتراك' : 'Subscription'} ok={subOk} value={`${data.subscription.status}${data.subscription.days_left != null ? ` · ${data.subscription.days_left} ${ar ? 'يوم' : 'days'}` : ''}${data.subscription.read_only ? (ar ? ' · قراءة فقط' : ' · read only') : ''}`} />
          <p className="pt-1 text-[10px] font-bold text-stone-400">{ar ? 'آخر قراءة' : 'Read at'}: {fmtDate(lang, data.checked_at)}</p>
        </div>
      )}
    </Card>
  );
}

/** ويب هوكس المحل: رابط، سر للتوقيع، وآخر المحاولات */
export function WebhooksCard() {
  const [state, setState] = useState<{ endpoint: any; deliveries: any[] } | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ar = true;

  const load = () => {
    api<{ endpoint: any; deliveries: any[] }>('/api/shop/webhooks')
      .then((out) => {
        setState(out);
        setUrl(out.endpoint ? out.endpoint.url : '');
      })
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const save = async () => {
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      await api('/api/shop/webhooks', { method: 'PUT', body: { url } });
      setOk('اتحفظ. جرّب الإرسال التجريبي.');
      load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  const test = async () => {
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const out = await api<{ status: string; http_status: number | null }>('/api/shop/webhooks/test', { method: 'POST', body: {} });
      setOk(out.status === 'delivered' ? `وصل (HTTP ${out.http_status})` : `فشل (${out.http_status || 'بدون رد'})`);
      load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  const rotate = async () => {
    setBusy(true);
    try {
      await api('/api/shop/webhooks/rotate', { method: 'POST', body: {} });
      setOk('السر اتغيّر — حدّث عندك.');
      load();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  return (
    <Card data-card>
      <CardHead
        icon="bot"
        title="الويب هوك"
        desc="لما ييجي طلب جديد، بنبعتلك حدثًا موقّعًا على رابطك. كل محاولة بتتسجل بنتيجتها."
      />
      {error && <Err error={error} />}
      {ok && <p className="mb-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-extrabold text-emerald-700">{ok}</p>}
      <Field label="الرابط">
        <Input dir="ltr" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/zqr-hook" />
      </Field>
      <div className="mt-2 flex flex-wrap gap-2">
        <Btn onClick={() => void save()} disabled={busy || !url.trim()}>حفظ الرابط</Btn>
        {state?.endpoint && <Btn variant="soft" onClick={() => void test()} disabled={busy}>إرسال تجريبي</Btn>}
        {state?.endpoint && <Btn variant="soft" onClick={() => void rotate()} disabled={busy}>سر جديد</Btn>}
      </div>
      {state?.endpoint && (
        <div className="mt-3 rounded-2xl bg-[#f5f5f7] p-3">
          <p className="text-[11px] font-black text-stone-500">السر (بيوقّع كل طلب في هيدر x-zqr-signature)</p>
          <p className="mt-1 break-all font-mono text-[10px] text-stone-600" dir="ltr">{state.endpoint.secret}</p>
          <p className="mt-1 text-[10px] font-bold text-stone-400">التوقيع = HMAC-SHA256(السر، `${'timestamp'}.${'body'}`)</p>
        </div>
      )}
      <div className="mt-3">
        <p className="mb-1.5 text-[11px] font-black text-stone-500">آخر المحاولات</p>
        {!state && !error && <Spinner label="بنحمّل" />}
        {state && state.deliveries.length === 0 && <p className="text-xs font-bold text-stone-400">مفيش محاولات لسه.</p>}
        {state && state.deliveries.length > 0 && (
          <ul className="space-y-1">
            {state.deliveries.map((d) => (
              <li key={d.id} className="flex items-center gap-2 rounded-xl bg-[#f5f5f7] px-3 py-1.5 text-[11px] font-bold">
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${d.status === 'delivered' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                  {d.status === 'delivered' ? 'وصل' : 'فشل'}
                </span>
                <span className="text-stone-500">{d.event}</span>
                <span className="text-stone-400">{d.http_status || '-'} · {d.attempts} محاولة</span>
                <span className="ms-auto text-stone-400">{fmtDate('ar', d.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
