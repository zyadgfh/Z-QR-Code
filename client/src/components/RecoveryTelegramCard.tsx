import { useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../stores/auth';
import { useDashLang } from '../stores/dashlang';
import { Btn, Card, CardHead, Err, Ok } from './ui';

type LinkRes = { code: string; expires_at: number; bot_url: string | null; bot_username: string | null };

/**
 * ربط تيليجرام بحساب اللوحة لاستعادة كلمة المرور (الطريقة الثانية هي Google Authenticator).
 * الحالة من /api/auth/me (telegram_recovery_linked).
 */
export default function RecoveryTelegramCard() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const me = useAuth((s) => s.me);
  const loadMe = useAuth((s) => s.loadMe);
  const linked = !!me?.user.telegram_recovery_linked;
  const mfa = !!me?.user.mfa_enabled;
  const [link, setLink] = useState<LinkRes | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      await fn();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const create = () => run(async () => {
    setLink(await api<LinkRes>('/api/auth/recovery/telegram/link', { method: 'POST' }));
  });
  const refresh = () => run(async () => {
    const fresh = await loadMe();
    if (fresh?.user.telegram_recovery_linked) {
      setLink(null);
      setOk(ar ? 'تم الربط. لو نسيت كلمة السر هيوصلك الرمز على تيليجرام.' : 'Linked. Recovery codes will reach you on Telegram.');
    } else {
      setError(ar ? 'لسه ماتمش الربط. افتح البوت واضغط Start ثم حدّث.' : 'Not linked yet. Open the bot, press Start, then refresh.');
    }
  });
  const unlink = () => run(async () => {
    await api('/api/auth/recovery/telegram', { method: 'DELETE' });
    await loadMe();
    setOk(ar ? 'تم فك ربط تيليجرام.' : 'Telegram unlinked.');
  });

  return (
    <Card data-card>
      <CardHead
        icon="shield"
        title={ar ? 'استعادة كلمة السر' : 'Password recovery'}
        desc={ar
          ? 'لو نسيت كلمة السر تقدر تختار: رمز من بوت تيليجرام، أو رمز Google Authenticator. فعّل طريقة واحدة على الأقل.'
          : 'If you forget your password you can choose: a code from the Telegram bot, or your Google Authenticator code. Enable at least one.'}
      />
      <ul className="mb-3 space-y-1.5 text-sm">
        <li className="flex items-center justify-between gap-2">
          <span className="font-bold text-stone-700">{ar ? 'بوت تيليجرام' : 'Telegram bot'}</span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${linked ? 'bg-teal-50 text-teal-700' : 'bg-stone-100 text-stone-500'}`}>
            {linked ? (ar ? 'مربوط' : 'Linked') : (ar ? 'غير مربوط' : 'Not linked')}
          </span>
        </li>
        <li className="flex items-center justify-between gap-2">
          <span className="font-bold text-stone-700">Google Authenticator</span>
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${mfa ? 'bg-teal-50 text-teal-700' : 'bg-stone-100 text-stone-500'}`}>
            {mfa ? (ar ? 'مفعّل' : 'Enabled') : (ar ? 'غير مفعّل' : 'Not enabled')}
          </span>
        </li>
      </ul>
      {!linked && !mfa && (
        <p className="mb-3 rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">
          {ar ? 'مفيش أي طريقة استعادة مفعّلة: لو نسيت كلمة السر مش هتقدر تسترجع الحساب بنفسك.' : 'No recovery method is enabled: if you forget your password you cannot recover the account yourself.'}
        </p>
      )}
      {error && <Err error={error} />}
      {ok && <Ok>{ok}</Ok>}
      <div className="flex flex-wrap gap-2">
        {!linked && (
          <Btn type="button" onClick={create} disabled={busy}>
            {ar ? 'ربط تيليجرام' : 'Link Telegram'}
          </Btn>
        )}
        {linked && (
          <Btn type="button" variant="ghost" onClick={unlink} disabled={busy}>
            {ar ? 'فك الربط' : 'Unlink'}
          </Btn>
        )}
      </div>
      {link && (
        <div className="mt-3 space-y-2" aria-live="polite">
          {link.bot_url && (
            <a href={link.bot_url} target="_blank" rel="noopener noreferrer"
              className="block rounded-xl bg-[#229ED9] px-4 py-3 text-center text-sm font-black text-white">
              {ar ? 'افتح البوت واضغط Start' : 'Open the bot and press Start'}
            </a>
          )}
          <label htmlFor="recovery-telegram-command" className="block text-xs font-bold text-stone-500">
            {ar ? `أو ابعت الأمر ده للبوت${link.bot_username ? ` @${link.bot_username}` : ''}:` : `Or send this command to the bot${link.bot_username ? ` @${link.bot_username}` : ''}:`}
          </label>
          <input id="recovery-telegram-command" readOnly dir="ltr" value={`/start ${link.code}`}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm" />
          <p className="text-xs text-stone-500">{ar ? 'الرابط صالح 10 دقائق ولمرة واحدة.' : 'The link is valid for 10 minutes and works once.'}</p>
          <Btn type="button" variant="soft" onClick={refresh} disabled={busy}>
            {ar ? 'ربطت؟ حدّث الحالة' : 'Linked? Refresh status'}
          </Btn>
        </div>
      )}
    </Card>
  );
}
