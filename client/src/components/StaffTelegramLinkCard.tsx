import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Btn, Card, CardHead, Err } from './ui';
import { useDashLang } from '../stores/dashlang';

type LinkRes = { code: string; expires_at: number; bot_username?: string | null };

/**
 * ربط محادثة تيليجرام بحساب العضو نفسه (كاشير/مالك) — إشعارات نقاط الولاء توصل هنا.
 * الكاشير مابيشوفش شاشة أكواد الخصم، فالبطاقة دي بتخليه يربط محادثته من «حسابي».
 * الربط برمز يُستخدم مرة واحدة بعد 10 دقائق، ويتبعت للبوت بصيغة /start <code>.
 */
export default function StaffTelegramLinkCard() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [linked, setLinked] = useState<boolean | null>(null);
  const [link, setLink] = useState<LinkRes | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ linked: boolean }>('/api/shop/telegram/staff-status')
      .then((res) => setLinked(res.linked === true))
      .catch(() => setLinked(null));
  }, []);

  const create = async () => {
    setBusy(true);
    setError(null);
    setLink(null);
    try {
      const issued = await api<LinkRes>('/api/shop/telegram/staff-link-code', { method: 'POST' });
      // اسم البوت يجي من /api/health عشان الرابط المباشر t.me?start=<code>
      let bot: string | null = issued.bot_username ?? null;
      if (!bot) {
        try {
          const health = await api<{ telegram?: { bot?: string | null } }>('/api/health');
          bot = health?.telegram?.bot ?? null;
        } catch { /* الأمر النصي كفاية لو الصحة مش متاحة */ }
      }
      setLink({ ...issued, bot_username: bot });
    } catch (e) {
      setError(e instanceof Error ? e.message : (ar ? 'ماقدرناش نعمل رمز الربط' : 'Unable to create a link code'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card data-card>
      <CardHead
        icon="bell"
        title={ar ? 'اربط تيليجرام' : 'Link Telegram'}
        desc={ar
          ? 'لما زبون يوصل حد المكافأة، اسمه ورقمه ورسالة جاهزة توصلك هنا على تيليجرام.'
          : 'When a customer reaches the reward threshold, their name, phone and a ready message arrive here on Telegram.'}
      />
      <p className="mb-3 text-sm text-stone-600">
        {linked
          ? (ar ? 'محادثتك مربوطة — إشعارات نقاط الولاء هتوصلك هنا.' : 'Your chat is linked. Loyalty alerts will arrive here.')
          : (ar
            ? 'اضغط «إنشاء رمز الربط» وبعدها افتح البوت من الرابط أو ابعت الأمر في محادثة خاصة؛ ينتهي بعد 10 دقائق ويُستخدم مرة واحدة.'
            : 'Press Create link code, then open the bot from the link or send the command in a private chat; it expires after 10 minutes and works once.')}
      </p>
      {error && <Err error={error} />}
      <Btn type="button" onClick={create} disabled={busy}>
        {busy ? (ar ? 'بنعمله…' : 'Creating') : (ar ? 'إنشاء رمز الربط' : 'Create link code')}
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
          <label htmlFor="staff-tg-link" className="block text-sm font-bold text-stone-700">
            {ar ? 'أو انسخ الأمر كامل وابعته للبوت في محادثة خاصة:' : 'Or copy the whole command and send it to the bot in a private chat:'}
          </label>
          <input
            id="staff-tg-link"
            className="mt-2 w-full rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm"
            dir="ltr"
            readOnly
            value={`/start ${link.code}`}
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      )}
    </Card>
  );
}
