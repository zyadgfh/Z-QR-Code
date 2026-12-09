import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useDashLang } from '../stores/dashlang';
import { Btn, Card, CardHead, Err, Field, Input, Ok, Spinner } from './ui';

type Connection = {
  connected: boolean;
  connected_at: number | null;
  last_backup_at: number | null;
  last_backup_bytes: number | null;
  last_status: string | null;
  last_error: string | null;
};

type Status = { available: boolean; reason: string | null; connection: Connection | null };
type DriveFile = { id: string; name: string; size: number; createdTime: string | null };
type Counts = Record<string, number>;
type Preview = { mode: string; shop_name: string; counts: Counts; warnings: string[]; slug?: string };

const LABELS: Record<string, [string, string]> = {
  items: ['أصناف', 'items'],
  categories: ['أقسام', 'categories'],
  orders: ['طلبات', 'orders'],
  images: ['صور', 'images'],
  discounts: ['خصومات', 'discounts'],
  branches: ['فروع', 'branches'],
  loyalty_accounts: ['حسابات ولاء', 'loyalty accounts'],
  finance_events: ['حركات مالية', 'finance entries'],
};

function fmtDate(ms: number | null, lang: string) {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function fmtSize(bytes: number | null) {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export default function DriveBackupCard() {
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [picked, setPicked] = useState<string>('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [form, setForm] = useState({ name: '', slug: '', owner_email: '', password: '', phone: '' });
  const [confirmNew, setConfirmNew] = useState(false);
  const [sameName, setSameName] = useState('');
  const [sameOpen, setSameOpen] = useState(false);

  async function loadStatus() {
    try {
      setStatus(await api<Status>('/api/backup/status'));
    } catch (err) {
      setError(err);
    }
  }

  useEffect(() => {
    loadStatus();
    const flag = new URLSearchParams(window.location.search).get('backup');
    if (flag === 'connected') setOk(ar ? 'درايف اتـربط. اعمل أول نسخة دلوقتي.' : 'Drive connected. Run your first backup now.');
    if (flag && flag !== 'connected') setError(ar ? 'ربط درايف مكتملش. جرّب تاني.' : 'Drive connection did not complete. Try again.');
  }, []);

  async function connect() {
    setBusy('connect');
    setError(null);
    try {
      const out = await api<{ url: string }>('/api/backup/drive/connect', { method: 'POST' });
      window.location.href = out.url;
    } catch (err) {
      setError(err);
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!window.confirm(ar ? 'هنوقف النسخ التلقائي ونلغي صلاحية درايف. النسخ القديمة هتفضل في درايفك. تمام؟' : 'This stops automatic backups and revokes access. Existing files stay in your Drive. Continue?')) return;
    setBusy('disconnect');
    setError(null);
    try {
      await api('/api/backup/drive/disconnect', { method: 'POST' });
      setFiles(null);
      setPreview(null);
      await loadStatus();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function runNow() {
    setBusy('run');
    setError(null);
    setOk(null);
    try {
      const out = await api<{ bytes: number; counts: Counts }>('/api/backup/drive/run', { method: 'POST' });
      setOk(ar ? `اتعملت نسخة (${fmtSize(out.bytes)}).` : `Backup saved (${fmtSize(out.bytes)}).`);
      await loadStatus();
      setFiles(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function loadFiles() {
    setBusy('files');
    setError(null);
    try {
      const out = await api<{ files: DriveFile[] }>('/api/backup/drive/files');
      setFiles(out.files);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function doPreview(fileId: string, mode: 'new_shop' | 'same_shop') {
    setPicked(fileId);
    setPreview(null);
    setError(null);
    setBusy('preview');
    try {
      const out = await api<Preview>('/api/backup/restore/preview', {
        method: 'POST',
        body: { file_id: fileId, mode, slug: form.slug, owner_email: form.owner_email },
      });
      setPreview(out);
      if (!form.name) setForm((f) => ({ ...f, name: out.shop_name }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function restoreNewShop() {
    if (!confirmNew) return;
    setBusy('restore');
    setError(null);
    setOk(null);
    try {
      const out = await api<{ slug: string; counts: Counts }>('/api/backup/restore', {
        method: 'POST',
        body: { file_id: picked, mode: 'new_shop', confirm: true, ...form },
      });
      setOk(ar ? `اترجعت في محل جديد: /${out.slug}` : `Restored into a new shop: /${out.slug}`);
      setPreview(null);
      setConfirmNew(false);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  async function restoreSameShop() {
    setBusy('restore-same');
    setError(null);
    setOk(null);
    try {
      await api('/api/backup/restore', {
        method: 'POST',
        body: { file_id: picked, mode: 'same_shop', confirm: true, confirm_name: sameName },
      });
      setOk(ar ? 'اترجعت الأصناف والأقسام في المحل ده.' : 'Menu and categories restored into this shop.');
      setSameOpen(false);
      setPreview(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  const conn = status?.connection;

  return (
    <Card data-card>
      <CardHead
        icon="database"
        title={ar ? 'نسخة احتياطية على درايفك' : 'Backup to your Google Drive'}
        desc={ar ? 'منيوك وإعداداتك وطلباتك بتتحفظ في درايفك انت، وتقدر ترجعها في أي وقت.' : 'Your menu, settings and orders are saved to your own Drive and can be restored later.'}
      />
      {error !== null ? <Err error={error} /> : null}
      {ok ? <Ok>{String(ok)}</Ok> : null}

      {!status && error === null && <Spinner label={ar ? 'بنقرأ الحالة…' : 'Loading'} />}

      {status && !status.available && (
        <p className="text-sm text-stone-600">{ar ? 'النسخ الاحتياطي مش متفعّل على السيرفر بعد. كلّم الدعم.' : 'Backup is not enabled on the server yet. Contact support.'}</p>
      )}

      {status && status.available && !conn && (
        <>
          <p className="mb-3 text-sm text-stone-600">
            {ar
              ? 'هنطلب صلاحية ملفات التطبيق فقط (drive.file): مش بنشوف باقي درايفك، وبنقدر ننشئ ونقرأ ملفات النسخ اللي التطبيق عملها بس.'
              : 'We ask only for the app-files permission (drive.file): we cannot see the rest of your Drive, only the backup files this app creates.'}
          </p>
          <Btn type="button" onClick={connect} disabled={busy === 'connect'}>
            {busy === 'connect' ? (ar ? 'بنفتح جوجل…' : 'Opening Google') : ar ? 'اربط درايف' : 'Connect Drive'}
          </Btn>
        </>
      )}

      {status && status.available && conn && (
        <div className="space-y-4">
          <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-sm text-stone-700">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                <span className="font-bold text-stone-500">{ar ? 'آخر نسخة' : 'Last backup'}: </span>
                {fmtDate(conn.last_backup_at, lang)}
              </span>
              <span>
                <span className="font-bold text-stone-500">{ar ? 'الحجم' : 'Size'}: </span>
                {fmtSize(conn.last_backup_bytes)}
              </span>
              <span>
                <span className="font-bold text-stone-500">{ar ? 'الحالة' : 'Status'}: </span>
                {conn.last_status === 'error' ? (ar ? 'خطأ' : 'Error') : ar ? 'سليم' : 'OK'}
              </span>
            </div>
            {conn.last_status === 'error' && conn.last_error && <p className="mt-1 text-xs text-red-600">{conn.last_error}</p>}
          </div>

          <div className="flex flex-wrap gap-2">
            <Btn type="button" onClick={runNow} disabled={busy === 'run'}>
              {busy === 'run' ? (ar ? 'بنعمل نسخة…' : 'Backing up') : ar ? 'اعمل نسخة دلوقتي' : 'Back up now'}
            </Btn>
            <Btn type="button" onClick={loadFiles} disabled={busy === 'files'} variant="soft">
              {busy === 'files' ? (ar ? 'بنقرأ الملفات…' : 'Loading files') : ar ? 'اعرض النسخ' : 'Show backups'}
            </Btn>
            <Btn type="button" onClick={disconnect} disabled={busy === 'disconnect'} variant="soft">
              {ar ? 'افصل درايف' : 'Disconnect'}
            </Btn>
          </div>

          {files && files.length === 0 && <p className="text-sm text-stone-500">{ar ? 'مفيش نسخ لسه.' : 'No backups yet.'}</p>}
          {files && files.length > 0 && (
            <div className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {files.map((f) => (
                <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div>
                    <div className="font-bold text-stone-700" dir="ltr">{f.name}</div>
                    <div className="text-xs text-stone-500">
                      {fmtSize(f.size)} · {f.createdTime ? new Date(f.createdTime).toLocaleString(ar ? 'ar-EG' : 'en-GB') : '—'}
                    </div>
                  </div>
                  <Btn type="button" onClick={() => doPreview(f.id, 'new_shop')} disabled={busy === 'preview'}>
                    {ar ? 'استرجع' : 'Restore'}
                  </Btn>
                </div>
              ))}
            </div>
          )}

          {preview && (
            <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3">
              <p className="mb-2 text-sm font-bold text-stone-700">
                {ar ? `اللي هيتعمل من نسخة «${preview.shop_name}»` : `What will be restored from “${preview.shop_name}”`}
              </p>
              <ul className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-stone-600 sm:grid-cols-4">
                {Object.entries(preview.counts)
                  .filter(([, n]) => n > 0)
                  .map(([k, n]) => (
                    <li key={k}>
                      {ar ? LABELS[k]?.[0] || k : LABELS[k]?.[1] || k}: <span className="font-bold">{n}</span>
                    </li>
                  ))}
              </ul>
              {preview.warnings.map((w) => (
                <p key={w} className="mb-1 text-xs text-amber-700">• {w}</p>
              ))}

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Field label={ar ? 'اسم المحل الجديد' : 'New shop name'}>
                  <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </Field>
                <Field label={ar ? 'الرابط المختصر' : 'Slug'}>
                  <Input dir="ltr" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} placeholder="nile-cafe-2" />
                </Field>
                <Field label={ar ? 'بريد المالك الجديد' : 'New owner email'}>
                  <Input dir="ltr" value={form.owner_email} onChange={(e) => setForm({ ...form, owner_email: e.target.value })} />
                </Field>
                <Field label={ar ? 'كلمة السر (8+)' : 'Password (8+)'}>
                  <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                </Field>
              </div>
              <label className="mt-2 flex items-center gap-2 text-xs text-stone-700">
                <input type="checkbox" checked={confirmNew} onChange={(e) => setConfirmNew(e.target.checked)} />
                {ar ? 'فاهم إن ده هيعمل محل جديد بحساب جديد، والمحل الحالي مش هيتلمس.' : 'I understand this creates a new shop and account; the current shop is untouched.'}
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn type="button" onClick={restoreNewShop} disabled={!confirmNew || busy === 'restore'}>
                  {busy === 'restore' ? (ar ? 'بنرجع…' : 'Restoring') : ar ? 'استرجع في محل جديد' : 'Restore into a new shop'}
                </Btn>
                <Btn type="button" variant="soft" onClick={() => setSameOpen((v) => !v)}>
                  {ar ? 'أو: رجّع الأصناف في المحل ده' : 'Or: restore the menu here'}
                </Btn>
              </div>

              {sameOpen && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                  <p className="mb-2 text-xs text-amber-800">
                    {ar
                      ? 'ده بيستبدل الأقسام والأصناف الحالية بالنسخة. الطلبات والمال والولاء مش هيتلمسوا.'
                      : 'This replaces current categories and items with the backup. Orders, money and loyalty are untouched.'}
                  </p>
                  <Field label={ar ? 'اكتب اسم المحل الحالي للتأكيد' : 'Type the current shop name to confirm'}>
                    <Input value={sameName} onChange={(e) => setSameName(e.target.value)} />
                  </Field>
                  <Btn type="button" className="mt-2" onClick={restoreSameShop} disabled={busy === 'restore-same' || !sameName}>
                    {busy === 'restore-same' ? (ar ? 'بنرجع…' : 'Restoring') : ar ? 'تأكيد الاسترجاع' : 'Confirm restore'}
                  </Btn>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
