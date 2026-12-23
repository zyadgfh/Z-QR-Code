import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../../lib/api';
import { dashT } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { useAuth, currentMembership } from '../../stores/auth';
import { AnimIcon, Btn, Err, Field, Input, Ok, Select, Spinner } from '../../components/ui';
import { DESIGNS, designById, normalizeColor } from '../../lib/qrCards.mjs';
import { tableRange, type PerPage } from '../../lib/qrSheet.mjs';
import { cardPng, previewCard, sheetPdf, type CardStyle } from '../../lib/qrPrint';
import { staggerCards } from '../../lib/anim';

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** معاينة حية لتصميم واحد بنفس كود الرسم اللي بيطلع في الطباعة */
function DesignPreview({ style, table }: { style: CardStyle; table: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const { design, color, shopName, slug, lang, base, logoUrl } = style;
  useEffect(() => {
    let stale = false;
    if (ref.current) previewCard(ref.current, { design, color, shopName, slug, lang, base, logoUrl }, table, 225, () => stale).catch(() => {});
    return () => { stale = true; };
  }, [design, color, shopName, slug, lang, base, logoUrl, table]);
  return <canvas ref={ref} width={225} height={300} aria-hidden="true" className="aspect-[3/4] w-full rounded-lg" />;
}

export default function DashTables() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const me = useAuth((s) => s.me);
  const shopId = useAuth((s) => s.shopId);
  const shop = currentMembership(me, shopId)?.shop;
  const brand = normalizeColor((shop as any)?.brand_color);
  const logoUrl = shop?.logo_url || null;

  const [count, setCount] = useState(shop?.table_count || 5);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [qrUrls, setQrUrls] = useState<Record<number, string>>({});
  const [design, setDesign] = useState(() => designById(localStorage.getItem('qm-qr-style') || '').id);
  // null = لون الكافيه. الاختيار محفوظ لكل محل على الجهاز
  const colorKey = `qm-qr-color:${shopId}`;
  const [picked, setPicked] = useState<string | null>(() => localStorage.getItem(colorKey));
  const color = normalizeColor(picked, brand);
  const [hex, setHex] = useState(color);
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState(String(shop?.table_count || 5));
  const [perPage, setPerPage] = useState<PerPage>(4);
  const [making, setMaking] = useState<number | null>(null);
  const [printError, setPrintError] = useState('');
  const [domain, setDomain] = useState<string | null>(null);
  const [qrSource, setQrSource] = useState<'default' | 'domain'>(
    () => ((localStorage.getItem('qm-qr-source') as 'default' | 'domain') || 'default'),
  );
  const base = qrSource === 'domain' && domain ? `https://${domain}` : window.location.origin;
  const gridRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mm = staggerCards(gridRef.current);
    return () => mm?.revert();
  }, [count]);

  // الدومين المخصص الموثق (MKT-02) — بلا صلاحية settings تبقى الطاولات بالنطاق الحالي بصمت
  useEffect(() => {
    api<{ custom_domain: string | null; domain_status: string | null }>('/api/shop/settings')
      .then((s) => {
        if (s.custom_domain && s.domain_status === 'verified') setDomain(s.custom_domain);
        else {
          setDomain(null);
          if (qrSource === 'domain') setQrSource('default');
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [dl, setDl] = useState<number | null>(null);

  useEffect(() => {
    if (!shop) return;
    const gen: Record<number, string> = {};
    (async () => {
      for (let i = 1; i <= count; i++) {
        gen[i] = await QRCode.toDataURL(`${base}/${shop.slug}/t/${i}`, { width: 320, margin: 1.5, color: { dark: '#1c1c1e' } });
      }
      setQrUrls(gen);
    })();
  }, [shop, count, base]);

  useEffect(() => {
    localStorage.setItem('qm-qr-style', design);
  }, [design]);

  const chooseColor = (value: string | null) => {
    setPicked(value);
    setHex(normalizeColor(value, brand));
    if (value) localStorage.setItem(colorKey, value);
    else localStorage.removeItem(colorKey);
  };

  useEffect(() => {
    localStorage.setItem('qm-qr-source', qrSource);
  }, [qrSource]);

  const save = async () => {
    setBusy(true);
    try {
      await api('/api/shop/settings', { method: 'PUT', body: { table_count: count } });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e: any) {
      alert(e.message);
    }
    setBusy(false);
  };

  const cardStyle: CardStyle = { design, color, shopName: shop?.name || '', slug: shop?.slug || '', lang, base, logoUrl };
  const range = tableRange(from, to, count);

  const downloadOne = async (n: number) => {
    if (!shop) return;
    setDl(n);
    setPrintError('');
    try {
      download(await cardPng(cardStyle, n), `qr-${shop.slug}-${n}.png`);
    } catch {
      setPrintError(t('qrPdfFail'));
    }
    setDl(null);
  };

  const downloadSheet = async () => {
    if (!shop || !range) return;
    setMaking(0);
    setPrintError('');
    try {
      download(await sheetPdf(cardStyle, range, perPage, setMaking), `qr-${shop.slug}-${range[0]}-${range[range.length - 1]}.pdf`);
    } catch {
      setPrintError(t('qrPdfFail'));
    }
    setMaking(null);
  };

  if (!shop) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="no-print group-card p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-40">
            <Field label={t('tablesCount')}>
              <Input type="number" min={1} max={100} value={count} onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />
            </Field>
          </div>
          {domain && (
            <div className="w-44">
              <Field label={t('qrSourceLabel')}>
                <Select value={qrSource} onChange={(e) => setQrSource(e.target.value as 'default' | 'domain')}>
                  <option value="default">{t('qrSourceDefault')}</option>
                  <option value="domain">{domain}</option>
                </Select>
                {qrSource === 'domain' && (
                  <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-bold text-amber-600">
                    <AnimIcon name="warning" size={13} />
                    <span>{t('qrSourceWarn')}</span>
                  </p>
                )}
              </Field>
            </div>
          )}
          <Btn onClick={save} disabled={busy || count === shop.table_count}>{t('save')}</Btn>
          {saved && <Ok>{t('saved')}</Ok>}
          <Btn className="ms-auto" onClick={() => window.print()}>
            <AnimIcon name="printer" size={15} />
            <span>{t('print')}</span>
          </Btn>
        </div>
        <p className="mt-2 text-xs text-stone-400">{t('scanHint')}</p>
      </div>

      <section className="no-print group-card space-y-4 p-4">
        <div role="group" aria-label={t('qrStyle')}>
          <h2 className="mb-2 text-sm font-black text-stone-900">{t('qrStyle')}</h2>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {DESIGNS.map((d) => (
              <button
                key={d.id}
                type="button"
                aria-pressed={design === d.id}
                onClick={() => setDesign(d.id)}
                className={`rounded-2xl border-2 bg-[var(--surface-2)] p-1.5 text-center text-xs font-bold transition ${design === d.id ? 'border-[var(--tint)] text-tint' : 'border-transparent text-stone-600 hover:border-stone-300'}`}
              >
                <DesignPreview style={{ ...cardStyle, design: d.id }} table={range?.[0] || 1} />
                <span className="mt-1.5 block">{lang === 'ar' ? d.ar : d.en}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('qrColor')}>
            <input
              type="color"
              value={color}
              onChange={(e) => chooseColor(e.target.value)}
              className="h-11 w-16 cursor-pointer rounded-xl border border-stone-200 bg-transparent p-1"
            />
          </Field>
          <div className="w-32">
            <Field label={t('qrColorHex')}>
              <Input
                dir="ltr"
                value={hex}
                maxLength={7}
                onChange={(e) => {
                  setHex(e.target.value);
                  if (/^#[0-9a-f]{6}$/i.test(e.target.value)) chooseColor(e.target.value.toLowerCase());
                }}
                onBlur={() => setHex(color)}
              />
            </Field>
          </div>
          {color !== brand && <Btn variant="soft" onClick={() => chooseColor(null)}>{t('qrColorBrand')}</Btn>}
        </div>

        <div className="border-t border-stone-200 pt-4">
          <h2 className="text-sm font-black text-stone-900">{t('qrSheet')}</h2>
          <p className="mb-3 mt-1 text-xs leading-relaxed text-stone-500">{t('qrSheetHint')}</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-28">
              <Field label={t('qrFrom')}>
                <Input type="number" min={1} max={count} value={from} onChange={(e) => setFrom(e.target.value)} />
              </Field>
            </div>
            <div className="w-28">
              <Field label={t('qrTo')}>
                <Input type="number" min={1} max={count} value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
            </div>
            <div className="w-52">
              <Field label={t('qrPerPage')}>
                <Select value={perPage} onChange={(e) => setPerPage(Number(e.target.value) as PerPage)}>
                  <option value={4}>{t('qrPer4')}</option>
                  <option value={9}>{t('qrPer9')}</option>
                </Select>
              </Field>
            </div>
            <Btn onClick={downloadSheet} disabled={!range || making !== null || dl !== null}>
              <AnimIcon name="download" size={15} />
              <span>{making === null ? t('qrMakePdf') : `${t('qrMaking')} ${making}/${range?.length || 0}`}</span>
            </Btn>
          </div>
          {!range && <p role="alert" className="mt-2 text-xs font-bold text-red-600">{t('qrRangeBad')}</p>}
          {printError && <div className="mt-2"><Err error={printError} /></div>}
        </div>
      </section>

      <div ref={gridRef} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
          <div
            key={n}
            data-card
            className="print-card rounded-3xl border bg-white p-4 text-center shadow-sm"
            style={{ borderColor: design === 'bold' ? color : '#e7e5e4', borderTopWidth: design === 'bold' ? 8 : 1 }}
          >
            <p className="mb-1 text-sm font-black text-stone-700">
              {t('table')} {n}
            </p>
            <p className="mb-2 truncate text-[11px] font-bold text-stone-400">{shop.name}</p>
            {qrUrls[n] ? (
              <img src={qrUrls[n]} alt={`QR ${n}`} className="mx-auto aspect-square w-full max-w-[180px]" />
            ) : (
              <div className="mx-auto aspect-square w-full max-w-[180px] animate-pulse rounded-xl bg-stone-100" />
            )}
            <p dir="ltr" className="mt-2 truncate text-[10px] text-stone-300">
              /{shop.slug}/t/{n}
            </p>
            <button
              onClick={() => downloadOne(n)}
              disabled={dl !== null || making !== null}
              className="no-print mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-stone-100 px-2 py-1.5 text-xs font-extrabold text-stone-600 transition hover:bg-stone-200"
            >
              {dl === n ? (
                t('downloading')
              ) : (
                <>
                  <AnimIcon name="download" size={13} />
                  <span>{t('downloadPng')}</span>
                </>
              )}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
