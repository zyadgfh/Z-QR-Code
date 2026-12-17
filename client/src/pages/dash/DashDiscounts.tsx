import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { money } from '../../lib/i18n';
import { useAuth, currentMembership} from '../../stores/auth';
import { useDashLang } from '../../stores/dashlang';
import { AnimIcon, Btn, Card, CardHead, Err, Field, Input, Select, Skeleton } from '../../components/ui';

type Discount = {
  id: string;
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  max_uses: number | null;
  used_count: number;
  expires_at: number | null;
  min_total: number | null;
  customer_phone: string | null;
  active: boolean;
};

type LinkCode = { code: string; expires_at: number; bot_username?: string | null };

type LoyaltyCfg = {
  enabled: boolean;
  points_per_unit: number;
  redeem_value: number;
  max_percent: number;
  reward_threshold: number;
};

type AlertRow = {
  id: string;
  customer_name: string | null;
  phone: string;
  points: number;
  threshold: number;
  delivered: number;
  targets: number;
  created_at: number;
};

/**
 * أكواد الخصم (F-06) — شاشة المالك: ينشئ كودًا بقيمة يحددها (مبلغ أو نسبة)،
 * بصلاحية وحد استخدامات، ويقدر يخصّصه لزبون واحد برقمه — وهي الوجهة التي يفتحها
 * تنبيه نقاط الولاء على تيليجرام.
 */
export default function DashDiscounts() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [params] = useSearchParams();
  const currency = useAuth((s) => currentMembership(s.me, s.shopId)?.shop.currency) || 'EGP';

  const [list, setList] = useState<Discount[] | null>(null);
  const [code, setCode] = useState('');
  const [type, setType] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('10');
  const [expiryDays, setExpiryDays] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [minTotal, setMinTotal] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const [staffLinked, setStaffLinked] = useState<boolean | null>(null);
  const [link, setLink] = useState<LinkCode | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  const [loyaltyCfg, setLoyaltyCfg] = useState<LoyaltyCfg | null>(null);
  const [threshold, setThreshold] = useState('30');
  const [thresholdBusy, setThresholdBusy] = useState(false);
  const [thresholdMsg, setThresholdMsg] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[] | null>(null);

  const prefillPhone = useMemo(() => (params.get('phone') || '').trim(), [params]);

  const load = async () => {
    try {
      setList(await api<Discount[]>('/api/shop/discounts'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    if (prefillPhone) setCustomerPhone(prefillPhone);
    load();
    api<{ linked: boolean }>('/api/shop/telegram/staff-status')
      .then((r) => setStaffLinked(r.linked === true))
      .catch(() => setStaffLinked(null));
    api<{ loyalty?: Partial<LoyaltyCfg> }>('/api/shop/settings')
      .then((s) => {
        const cfg = s.loyalty || {};
        setLoyaltyCfg({
          enabled: cfg.enabled === true,
          points_per_unit: cfg.points_per_unit ?? 0.5,
          redeem_value: cfg.redeem_value ?? 1,
          max_percent: cfg.max_percent ?? 50,
          reward_threshold: cfg.reward_threshold ?? 30,
        });
        setThreshold(String(cfg.reward_threshold ?? 30));
      })
      .catch(() => {});
    api<AlertRow[]>('/api/shop/loyalty/reward-alerts')
      .then((rows) => setAlerts(rows))
      .catch(() => setAlerts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillPhone]);

  const suggestCode = () => {
    const digits = customerPhone.replace(/\D/g, '').slice(-4);
    const suffix = digits || String(Math.floor(1000 + Math.random() * 9000));
    setCode(`LOYAL${suffix}`);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const created = await api<Discount>('/api/shop/discounts', {
        method: 'POST',
        body: {
          code,
          type,
          value: Number(value),
          max_uses: maxUses === '' ? null : Number(maxUses),
          min_total: minTotal === '' ? null : Number(minTotal),
          expires_at: expiryDays === '' ? null : Date.now() + Number(expiryDays) * 86400000,
          customer_phone: customerPhone.trim() === '' ? null : customerPhone.trim(),
        },
      });
      setDone(created.code);
      setCode('');
      setExpiryDays('');
      setMaxUses('');
      setMinTotal('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await api(`/api/shop/discounts/${id}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const saveThreshold = async () => {
    if (!loyaltyCfg) return;
    setThresholdBusy(true);
    setThresholdMsg(null);
    try {
      const res = await api<{ loyalty: LoyaltyCfg }>('/api/shop/settings', {
        method: 'PUT',
        body: { loyalty: { ...loyaltyCfg, reward_threshold: Number(threshold) } },
      });
      setLoyaltyCfg({ ...loyaltyCfg, ...res.loyalty });
      setThreshold(String(res.loyalty.reward_threshold));
      setThresholdMsg(ar ? 'تم الحفظ — التنبيه يشتغل عند الحد ده.' : 'Saved. The alert fires at this threshold.');
    } catch (e) {
      setThresholdMsg(e instanceof Error ? e.message : String(e));
    }
    setThresholdBusy(false);
  };

  const createLinkCode = async () => {
    setLinkBusy(true);
    setLinkError(null);
    setLink(null);
    try {
      const issued = await api<LinkCode>('/api/shop/telegram/staff-link-code', { method: 'POST' });
      // اسم البوت يجي من /api/health عشان الرابط المباشر t.me?start=<code> — بدون اسم بوت بنعرض الأمر النصي بس
      let bot: string | null = issued.bot_username ?? null;
      if (!bot) {
        try {
          const health = await api<{ telegram?: { bot?: string | null } }>('/api/health');
          bot = health?.telegram?.bot ?? null;
        } catch { /* الأمر النصي كفاية لو الصحة مش متاحة */ }
      }
      setLink({ ...issued, bot_username: bot });
    } catch (e) {
      setLinkError(e instanceof Error ? e.message : (ar ? 'ماقدرناش نعمل كود الربط' : 'Unable to create a link code'));
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-black text-label">{ar ? 'أكواد الخصم' : 'Discount codes'}</h1>
        <p className="mt-1 text-sm text-stone-500">
          {ar
            ? 'أنشئ كودًا بقيمة تحددها، بصلاحية وحد استخدامات، ولو حبيت خصّه لزبون واحد برقمه. تنبيه نقاط الولاء على تيليجرام يفتح الشاشة دي جاهزة برقم الزبون.'
            : 'Create a code with the value you set, an expiry and a usage limit, and bind it to one customer by phone if you want. The loyalty Telegram alert opens this screen with the customer number filled in.'}
        </p>
      </div>

      <Card data-card>
        <CardHead
          icon="tag"
          title={ar ? 'كود جديد' : 'New code'}
          desc={ar ? 'القيمة: نسبة من الفاتورة أو مبلغ ثابت بالجنيه.' : 'Value: a percent of the bill or a fixed amount.'}
        />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={ar ? 'الكود' : 'Code'}>
            <Input dir="ltr" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="LOYAL1234" />
          </Field>
          <Field label={ar ? 'النوع' : 'Type'}>
            <Select value={type} onChange={(e) => setType(e.target.value as 'percent' | 'fixed')}>
              <option value="percent">{ar ? 'نسبة %' : 'Percent %'}</option>
              <option value="fixed">{ar ? 'مبلغ ثابت' : 'Fixed amount'}</option>
            </Select>
          </Field>
          <Field label={type === 'percent' ? (ar ? 'النسبة %' : 'Percent %') : `${ar ? 'المبلغ' : 'Amount'} (${currency})`}>
            <Input type="number" min={0} step="0.5" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field label={ar ? 'صالح لمدة (أيام)' : 'Valid for (days)'}>
            <Input type="number" min={1} value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} placeholder={ar ? 'بلا حد' : 'No limit'} />
          </Field>
          <Field label={ar ? 'أقصى استخدامات' : 'Max uses'}>
            <Input type="number" min={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder={ar ? 'بلا حد' : 'No limit'} />
          </Field>
          <Field label={ar ? 'حد أدنى للفاتورة' : 'Minimum subtotal'}>
            <Input type="number" min={0} value={minTotal} onChange={(e) => setMinTotal(e.target.value)} placeholder="—" />
          </Field>
          <div className="sm:col-span-2">
            <Field label={ar ? 'لزبون واحد برقمه (اختياري)' : 'One customer by phone (optional)'}>
              <Input dir="ltr" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="01xxxxxxxxx" />
            </Field>
            <p className="mt-1 text-xs text-stone-400">
              {ar ? 'لو سيبتها فاضية الكود يشتغل مع أي حد. لو كتبت رقم، ما يشتغلش غير مع نفس الرقم.' : 'Leave it empty for everyone. With a number, only that number can use the code.'}
            </p>
          </div>
          <div className="flex items-end gap-2">
            <Btn onClick={create} disabled={busy || code.trim().length < 3 || !(Number(value) > 0)}>
              <AnimIcon name="plus" size={14} />
              <span>{ar ? 'إنشاء الكود' : 'Create code'}</span>
            </Btn>
            <Btn variant="ghost" onClick={suggestCode}>
              <span>{ar ? 'اقترح كود' : 'Suggest'}</span>
            </Btn>
          </div>
        </div>
        {error && <div className="mt-3"><Err error={error} /></div>}
        {done && (
          <p className="mt-3 rounded-xl bg-teal-50 px-3 py-2 text-sm font-bold text-teal-800" dir="auto">
            {ar ? `تم إنشاء الكود ${done} — ابعت رسالة الزبون من التنبيه ومعاها الكود ده.` : `Code ${done} is ready. Send the customer message from the alert with this code.`}
          </p>
        )}
      </Card>

      <Card data-card>
        <CardHead
          icon="gift"
          title={ar ? 'حد المكافأة' : 'Reward threshold'}
          desc={ar ? 'لما رصيد زبون يوصل الرقم ده، المالك والكاشير يستلموا تنبيه تيليجرام مرة واحدة لكل وصول.' : 'When a customer balance reaches this number, the owner and cashier get one Telegram alert per crossing.'}
        />
        <div className="flex flex-wrap items-end gap-2">
          <Field label={ar ? 'النقاط' : 'Points'}>
            <Input type="number" min={0} max={100000} value={threshold} onChange={(e) => setThreshold(e.target.value)} className="w-28" />
          </Field>
          <Btn onClick={saveThreshold} disabled={thresholdBusy || !loyaltyCfg}>
            <span>{ar ? 'حفظ الحد' : 'Save threshold'}</span>
          </Btn>
          <span className="pb-2 text-xs text-stone-400">
            {loyaltyCfg && !loyaltyCfg.enabled ? (ar ? 'برنامج الولاء مقفول من الإعدادات — التنبيه ما يشتغلش.' : 'Loyalty is off in settings, so the alert will not fire.') : ''}
          </span>
        </div>
        {thresholdMsg && <p className="mt-2 text-sm font-bold text-teal-800">{thresholdMsg}</p>}
      </Card>

      <Card data-card>
        <CardHead icon="tag" title={ar ? 'الأكواد الحالية' : 'Current codes'} desc={ar ? 'عدد مرات الاستخدام والصلاحية لكل كود.' : 'Usage count and expiry for each code.'} />
        {list === null ? (
          <ul className="space-y-2" aria-busy="true" aria-label={ar ? 'جارٍ تحميل الأكواد' : 'Loading codes'}>
            {[0, 1, 2].map((i) => (
              <li key={i} className="rounded-2xl bg-[#f5f5f7] p-3">
                <Skeleton className="h-6 w-24" />
              </li>
            ))}
          </ul>
        ) : list.length === 0 ? (
          <p className="text-sm text-stone-400">{ar ? 'مفيش أكواد لسه — اعمل أول كود من فوق.' : 'No codes yet. Create the first one above.'}</p>
        ) : (
          <ul className="space-y-2">
            {list.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-[#f5f5f7] px-3 py-2.5">
                <code className="rounded-lg bg-white px-2 py-1 font-mono text-sm font-black text-teal-800" dir="ltr">{d.code}</code>
                <span className="text-sm font-extrabold text-stone-700">
                  {d.type === 'percent' ? `${d.value}%` : money(lang, d.value, currency)}
                </span>
                <span className="text-xs text-stone-500">
                  {ar ? 'استُخدم' : 'used'} {d.used_count}{d.max_uses ? `/${d.max_uses}` : ''}
                </span>
                {d.expires_at && (
                  <span className="text-xs text-stone-500" dir="ltr">
                    {new Date(d.expires_at).toLocaleDateString(ar ? 'ar-EG' : 'en-GB')}
                  </span>
                )}
                {d.customer_phone && (
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-700" dir="ltr">{d.customer_phone}</span>
                )}
                <button onClick={() => remove(d.id)} className="ms-auto rounded-lg p-1.5 text-stone-300 hover:bg-red-50 hover:text-red-500" aria-label={ar ? 'حذف' : 'Delete'}>
                  <AnimIcon name="trash" size={15} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card data-card>
        <CardHead icon="bell" title={ar ? 'آخر تنبيهات الولاء' : 'Recent loyalty alerts'} desc={ar ? 'كل وصول للحد بيتسجل هنا مع عدد المحادثات اللي اتسلمت.' : 'Each threshold crossing is logged here with how many chats got it.'} />
        {alerts === null ? (
          <p className="text-sm text-stone-400">…</p>
        ) : alerts.length === 0 ? (
          <p className="text-sm text-stone-400">{ar ? 'مفيش تنبيهات لسه.' : 'No alerts yet.'}</p>
        ) : (
          <ul className="space-y-2">
            {alerts.slice(0, 8).map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-[#f5f5f7] px-3 py-2.5 text-sm">
                <span className="font-bold text-stone-700">{a.customer_name || (ar ? 'بدون اسم' : 'no name')}</span>
                <span className="text-stone-500" dir="ltr">{a.phone}</span>
                <span className="text-stone-500">{a.points} / {a.threshold}</span>
                <span className="ms-auto text-xs text-stone-500">
                  {a.delivered}/{a.targets} {ar ? 'محادثة' : 'chats'}
                </span>
                <span className="text-xs text-stone-400" dir="ltr">{new Date(a.created_at).toLocaleString(ar ? 'ar-EG' : 'en-GB')}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card data-card>
        <CardHead
          icon="bell"
          title={ar ? 'إشعارات تيليجرام' : 'Telegram notifications'}
          desc={ar ? 'لما زبون يوصل حد المكافأة، المالك والكاشير يستلموا رسالة فيها اسم الزبون ورقمه ورسالة جاهزة.' : 'When a customer reaches the reward threshold, the owner and cashier get the customer name, phone and a ready message.'}
        />
        <p className="mb-3 text-sm text-stone-600">
          {staffLinked
            ? (ar ? 'محادثتك مربوطة — إشعارات نقاط الولاء هتوصلك هنا.' : 'Your chat is linked. Loyalty alerts will arrive here.')
            : (ar ? 'اربط محادثتك بالبوت عشان توصلك إشعارات نقاط الولاء. اضغط «إنشاء رمز الربط» وبعدها افتح البوت من الرابط أو ابعت الأمر في محادثة خاصة؛ ينتهي بعد 10 دقائق ويُستخدم مرة واحدة.' : 'Link your chat to the bot to receive loyalty alerts. Create a code and send it to the bot in a private chat; it expires after 10 minutes and works once.')}
        </p>
        {linkError && <Err error={linkError} />}
        <Btn type="button" onClick={createLinkCode} disabled={linkBusy}>
          {linkBusy ? (ar ? 'بنعمله…' : 'Creating') : (ar ? 'إنشاء رمز الربط' : 'Create link code')}
        </Btn>
        {link && (
          <div className="mt-3" aria-live="polite">
            {link.bot_username && (
              <a
                className="mb-3 inline-flex items-center gap-2 rounded-xl bg-[#2f6bff] px-4 py-2 text-sm font-bold text-white"
                href={`https://t.me/${link.bot_username}?start=${link.code}`}
                target="_blank"
                rel="noreferrer"
              >
                {ar ? 'افتح البوت واربط المحادثة بضغطة' : 'Open the bot and link in one tap'}
              </a>
            )}
            <label htmlFor="staff-telegram-link" className="block text-sm font-bold text-stone-700">
              {ar ? 'أو انسخ الأمر كامل وابعته للبوت في محادثة خاصة:' : 'Or copy the whole command and send it to the bot in a private chat:'}
            </label>
            <input
              id="staff-telegram-link"
              className="mt-2 w-full rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm"
              dir="ltr"
              readOnly
              value={`/start ${link.code}`}
              onFocus={(event) => event.currentTarget.select()}
            />
          </div>
        )}
      </Card>
    </div>
  );
}

