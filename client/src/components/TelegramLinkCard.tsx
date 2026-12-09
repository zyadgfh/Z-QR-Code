import { useState } from 'react';
import { api } from '../lib/api';
import { useDashLang } from '../stores/dashlang';
import { Btn, Card, CardHead, Err } from './ui';

type LinkCode = { code: string; expires_at: number; bot_username?: string | null; deep_link?: string | null };

export default function TelegramLinkCard() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [link, setLink] = useState<LinkCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setError(null);
    setLink(null);
    try {
      setLink(await api<LinkCode>('/api/shop/telegram/link-code', { method: 'POST' }));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : (ar ? 'ماقدرناش نعمل كود الربط' : 'Unable to create a link code'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-card>
      <CardHead icon="bell" title={ar ? 'إشعارات تيليجرام' : 'Telegram notifications'}
        desc={ar ? 'اربط محادثتك الخاصة لاستقبال إشعارات الطلبات.' : 'Connect your private chat to receive order notifications.'} />
      <p className="mb-3 text-sm text-stone-600">
        {ar ? 'يجب إعادة ربط المحادثات القديمة. أنشئ رمزًا وأرسله للبوت في محادثة خاصة؛ ينتهي بعد 10 دقائق ويُستخدم مرة واحدة، فلا تشاركه.'
          : 'Old chats must be reconnected. Create a code and send it to the bot in a private chat. It expires after 10 minutes, works once, and must not be shared.'}
      </p>
      {error && <Err error={error} />}
      <Btn type="button" onClick={generate} disabled={busy}>
        {busy ? (ar ? 'بنعمله…' : 'Creating') : (ar ? 'إنشاء رمز الربط' : 'Create link code')}
      </Btn>
      {link && (
        <div className="mt-3" aria-live="polite">
          {link.deep_link && (
            <a
              href={link.deep_link}
              target="_blank"
              rel="noreferrer"
              className="mb-3 inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-extrabold text-white"
            >
              {ar ? 'افتح تيليجرام واضغط Start للربط' : 'Open Telegram and press Start'}
            </a>
          )}
          <label htmlFor="telegram-link-command" className="block text-sm font-bold text-stone-700">
            {ar ? 'أو انسخ الأمر وأرسله إلى البوت:' : 'Or copy this command and send it to the bot:'}
          </label>
          <input id="telegram-link-command" className="mt-2 w-full rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm"
            dir="ltr" readOnly value={`/start ${link.code}`} onFocus={(event) => event.currentTarget.select()} />
          <p className="mt-2 text-xs text-stone-500">
            {ar ? 'إنشاء رمز جديد يلغي الرمز السابق. لا يعني إنشاء الرمز أن الربط اكتمل.'
              : 'Creating a new code invalidates the previous one. The chat is not linked until the bot processes it.'}
          </p>
        </div>
      )}
    </Card>
  );
}
