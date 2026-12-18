import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { dashT, money } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { useAuth, currentMembership} from '../../stores/auth';
import { compressImage } from '../../lib/img';
import { AnimIcon, AnimatedCheck, AnimatedCross, Btn, Chip, Err, Field, Input, Label, Modal, Ok, Select, Spinner } from '../../components/ui';
import { fadeInUp, popIn } from '../../lib/anim';
import ImportCsv from './ImportCsv';
import ProposalsCard from '../../components/ProposalsCard';
import { toast } from '../../lib/toast';

type Opt = { id: string; name: string; name_en: string | null; price_delta: number };
type Group = { id: string; name: string; name_en: string | null; selection: 'single' | 'multi'; required: boolean; options: Opt[] };
type Item = {
  id: string;
  category_id: string;
  name: string;
  name_en: string | null;
  description: string | null;
  description_en?: string | null;
  price: number;
  photo_url: string | null;
  available: boolean;
  sold_out?: boolean;
  allergens?: string[] | null;
  calories?: number | null;
  weight_g?: number | null;
  /** محطة التحضير: مطبخ/بار/محطة من محطات المحل */
  station?: string | null;
  groups: Group[];
};

type Station = { id: string; name: string; name_en: string | null; items: number };
type MenuData = { categories: { id: string; name: string; name_en: string | null; parent_id?: string | null; sort_order: number }[]; items: Item[] };

export default function DashMenu() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const currency = useAuth((st) => currentMembership(st.me, st.shopId)?.shop.currency) || 'EGP';
  const [data, setData] = useState<MenuData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [selCat, setSelCat] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ item: Item | null; open: boolean }>({ item: null, open: false });
  const [aiOpen, setAiOpen] = useState(false);
  const [trOpen, setTrOpen] = useState(false);
  // استيراد CSV (F-13)
  const [csvOpen, setCsvOpen] = useState(false);
  // الأصناف اللي صورتها بتتعمل دلوقتي في الخلفية
  // حدود الخطة المجانية (BIZ-02) للعرض
  const [usage, setUsage] = useState<{ plan: string; items_used: number; item_limit: number; orders_this_month: number; order_limit: number } | null>(null);
  // محطات التحضير: كل صنف بيتنسب لمحطة، وشاشة المطبخ بتتفلتر بيها
  const [stations, setStations] = useState<Station[]>([]);

  const usageRef = useRef<HTMLDivElement | null>(null);
  const wizardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    api<any>('/api/shop/usage')
      .then(setUsage)
      .catch(() => {});
    api<{ stations: Station[] }>('/api/shop/stations')
      .then((d) => setStations(d.stations || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!usage) return;
    const mm = fadeInUp(usageRef.current);
    return () => mm?.revert();
  }, [usage]);

  useEffect(() => {
    if (!(data && (data.categories.length === 0 || data.items.length === 0))) return;
    const mm = popIn(wizardRef.current);
    return () => mm?.revert();
  }, [data?.categories.length, data?.items.length]);

  const load = useCallback(async () => {
    try {
      const d = await api<MenuData>('/api/shop/menu');
      setData(d);
      setSelCat((cur) => cur || d.categories[0]?.id || null);
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <div><Err error={error} /></div>;
  if (!data) return <Spinner label={t('loading')} />;

  const childIds = data.categories.filter((c) => c.parent_id === selCat).map((c) => c.id);
  const items = data.items.filter((i) => i.category_id === selCat || childIds.includes(i.category_id));

  const addCategory = async () => {
    const name = prompt(t('categoryName'));
    if (!name) return;
    try {
      const c = await api<{ id: string }>('/api/shop/categories', { method: 'POST', body: { name } });
      await load();
      setSelCat(c.id);
    } catch (e: any) {
      alert(e.message);
    }
  };

  const addSubCategory = async (parentId: string) => {
    const name = prompt(t('subCategoryName'));
    if (!name) return;
    try {
      const c = await api<{ id: string }>('/api/shop/categories', { method: 'POST', body: { name, parent_id: parentId } });
      await load();
      setSelCat(c.id);
    } catch (e: any) {
      alert(e.message);
    }
  };

  const deleteCategory = async (id: string) => {
    if (!confirm(t('deleteCategoryWarn'))) return;
    try {
      await api(`/api/shop/categories/${id}`, { method: 'DELETE' });
      setSelCat(null);
      await load();
    } catch (e: any) {
      alert(e.message);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Btn onClick={() => setEditing({ item: null, open: true })} disabled={!selCat}>
          <AnimIcon name="plus" size={15} />
          <span>{t('addItem')}</span>
        </Btn>
        <Btn variant="soft" onClick={() => setCsvOpen(true)}>
          <AnimIcon name="upload" size={15} />
          <span>{t('menuImport')}</span>
        </Btn>
        <Btn variant="soft" onClick={() => setAiOpen(true)}>
          <AnimIcon name="sparkles" size={15} />
          <span>{t('aiImport')}</span>
        </Btn>
        <Btn variant="soft" onClick={() => setTrOpen(true)}>
          <AnimIcon name="globe" size={15} />
          <span>{t('translate')}</span>
        </Btn>
        <Btn variant="ghost" onClick={addCategory}>
          <AnimIcon name="plus" size={15} />
          <span>{t('addCategory')}</span>
        </Btn>
      </div>

      {/* مقترحات تعديل المنيو: موافقة بشرية قبل أي تغيير حقيقي */}
      <ProposalsCard lang={lang} currency={currency} />

      {/* حدود الخطة المجانية (BIZ-02) */}
      {usage && usage.plan !== 'pro' && (
        <div ref={usageRef} className="rounded-3xl border border-amber-200 bg-amber-50 p-3.5">
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-extrabold text-amber-800">
            <span className="inline-flex items-center gap-1"><AnimIcon name="layers" size={14} /><span>{t('itemsUsed')}: {usage.items_used}/{usage.item_limit}</span></span>
            <span className="inline-flex items-center gap-1"><AnimIcon name="receipt" size={14} /><span>{t('ordersThisMonth')}: {usage.orders_this_month}/{usage.order_limit}</span></span>
            <span className="ms-auto inline-flex items-center gap-1 text-amber-700"><AnimIcon name="arrow-up" size={14} /><span>{t('upgradeHint')}</span></span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-amber-200">
            <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.min(100, Math.round((usage.items_used / usage.item_limit) * 100))}%` }} />
          </div>
        </div>
      )}

      {/* معالج الإعداد (ADMIN-02) — يظهر حتى اكتمال الأساس */}
      {data && (data.categories.length === 0 || data.items.length === 0) && (
        <div ref={wizardRef} className="rounded-3xl border border-teal-200 bg-teal-50 p-4">
          <h3 className="mb-2 inline-flex items-center gap-2 text-sm font-black text-teal-900">
            <AnimIcon name="rocket" size={16} />
            <span>{t('wizardTitle')}</span>
          </h3>
          <ul className="space-y-2 text-sm font-bold text-teal-800">
            <li className="flex items-center gap-2">
              <AnimatedCheck variant="checkbox" checked={data.categories.length > 0} size={18} />
              <span>{t('wizardStep1')}</span>
            </li>
            <li className="flex items-center gap-2">
              <AnimatedCheck variant="checkbox" checked={data.items.length > 0} size={18} />
              <span>{t('wizardStep2')}</span>
            </li>
            <li className="flex items-center gap-2">
              <AnimatedCheck variant="checkbox" checked={false} size={18} />
              <span>{t('wizardStep3')} <span className="text-teal-600">← {t('settings')}</span></span>
            </li>
          </ul>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-[220px_1fr]">
        {/* التصنيفات */}
        <aside className="group-card p-3">
          <h3 className="mb-2 px-1 text-xs font-black text-stone-400">{t('categories')}</h3>
          <div className="flex flex-row flex-wrap gap-1.5 md:flex-col">
            {data.categories
              .filter((c) => !c.parent_id)
              .map((c) => {
                const kids = data.categories.filter((x) => x.parent_id === c.id);
                return (
                  <div key={c.id} className="space-y-1">
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setSelCat(c.id)}
                        className={`flex-1 rounded-xl px-3 py-2 text-start text-sm font-bold transition ${
                          selCat === c.id ? 'bg-teal-700 text-white' : 'text-stone-600 hover:bg-stone-100'
                        }`}
                      >
                        {c.name}
                      </button>
                      <button
                        onClick={() => addSubCategory(c.id)}
                        className="rounded-lg p-1.5 text-stone-400 hover:bg-teal-50 hover:text-teal-700"
                        aria-label={t('addSubCategory')}
                        title={t('addSubCategory')}
                      >
                        <AnimIcon name="plus" size={12} />
                      </button>
                      <button onClick={() => deleteCategory(c.id)} className="rounded-lg p-1.5 text-stone-300 hover:bg-red-50 hover:text-red-500" aria-label={t('delete')}>
                        <AnimatedCross size={13} />
                      </button>
                    </div>
                    {kids.map((k) => (
                      <div key={k.id} className="flex items-center gap-1 ps-3">
                        <button
                          onClick={() => setSelCat(k.id)}
                          className={`flex-1 rounded-xl px-3 py-1.5 text-start text-[13px] font-bold transition ${
                            selCat === k.id ? 'bg-teal-700 text-white' : 'text-stone-500 hover:bg-stone-100'
                          }`}
                        >
                          <span className={selCat === k.id ? 'opacity-70' : 'text-stone-300'}>↳</span> {k.name}
                        </button>
                        <button onClick={() => deleteCategory(k.id)} className="rounded-lg p-1.5 text-stone-300 hover:bg-red-50 hover:text-red-500" aria-label={t('delete')}>
                          <AnimatedCross size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })}
            {!data.categories.length && <p className="px-1 py-2 text-xs text-stone-400">—</p>}
          </div>
        </aside>

        {/* الأصناف */}
        <section className="space-y-2.5">
          {selCat && items.length === 0 && <p className="rounded-3xl bg-white p-6 text-center text-sm font-bold text-stone-400 shadow-sm">{t('selectCategory')}</p>}
          {items.map((it) => (
            <div key={it.id} className="flex items-center gap-3 rounded-3xl border border-stone-200 bg-white p-3 shadow-sm">
              {it.photo_url ? (
                <img src={it.photo_url} alt="" className="h-14 w-14 shrink-0 rounded-2xl object-cover" />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-stone-100 text-stone-500">
                  <AnimIcon name="utensils" size={22} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate font-extrabold text-stone-800">
                  {it.name}
                  {!it.available && <Chip color="red">{t('hidden')}</Chip>}
                  {it.available && it.sold_out && <Chip color="amber">{t('soldOut')}</Chip>}
                </p>
                {it.name_en && <p className="truncate text-xs text-stone-400" dir="ltr">{it.name_en}</p>}
                <p className="flex items-center gap-2 text-sm font-extrabold text-teal-700">
                  <span>{money(lang, it.price, currency)}</span>
                  {stations.length > 1 && (
                    <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-extrabold text-stone-600">
                      {((): string => {
                        const hit = stations.find((x) => x.id === (it.station || stations[0]?.id));
                        return hit ? (lang === 'en' ? hit.name_en || hit.name : hit.name) : '';
                      })()}
                    </span>
                  )}
                </p>
              </div>
              <Btn
                variant="ghost"
                aria-label={it.sold_out ? t('markAvailable') : t('markSoldOut')}
                onClick={async () => {
                  try {
                    await api(`/api/shop/items/${it.id}`, { method: 'PUT', body: { name: it.name, price: it.price, sold_out: !it.sold_out } });
                    await load();
                  } catch (e: any) {
                    alert(e.message);
                  }
                }}
              >
                {it.sold_out ? <AnimatedCheck variant="badge" tone="emerald" size={18} /> : <AnimIcon name="ban" size={17} className="text-amber-600" />}
              </Btn>
              <Btn variant="ghost" onClick={() => setEditing({ item: it, open: true })} aria-label={t('edit')}>
                <AnimIcon name="pencil" size={16} />
              </Btn>
            </div>
          ))}
        </section>
      </div>

      {editing.open && (
        <ItemEditor
          stations={stations}
          item={editing.item}
          categoryId={selCat}
          onClose={() => setEditing({ item: null, open: false })}
          onSaved={load}
        />
      )}
      {aiOpen && <AiImportModal onClose={() => setAiOpen(false)} onPublished={load} />}
      {trOpen && <TranslateModal onClose={() => setTrOpen(false)} onApplied={load} />}
      {csvOpen && <ImportCsv onClose={() => setCsvOpen(false)} onDone={load} />}
    </div>
  );
}

// ================= محرر الصنف + مجموعات الخيارات =================

type GroupDraft = { id: string | null; name: string; name_en: string; selection: 'single' | 'multi'; required: boolean; options: { name: string; name_en: string; price_delta: number }[] };

function ItemEditor({
  item,
  categoryId,
  stations,
  onClose,
  onSaved,
}: {
  item: Item | null;
  categoryId: string | null;
  stations: Station[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [name, setName] = useState(item?.name || '');
  const [nameEn, setNameEn] = useState(item?.name_en || '');
  const [desc, setDesc] = useState(item?.description || '');
  const [descEn, setDescEn] = useState(item?.description_en || '');
  const [price, setPrice] = useState(item?.price ?? 0);
  const [available, setAvailable] = useState(item?.available !== false);
  const [soldOut, setSoldOut] = useState(item?.sold_out === true);
  const [station, setStation] = useState(item?.station || stations[0]?.id || 'kitchen');
  const [allergensText, setAllergensText] = useState((item?.allergens || []).join('، '));
  const [calories, setCalories] = useState(item?.calories ?? '');
  const [weightG, setWeightG] = useState(item?.weight_g ?? '');
  const [photoUrl, setPhotoUrl] = useState(item?.photo_url || '');
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(item?.id || null);
  const [groups, setGroups] = useState<GroupDraft[]>(
    (item?.groups || []).map((g) => ({ id: g.id, name: g.name, name_en: g.name_en || '', selection: g.selection, required: g.required, options: g.options.map((o) => ({ name: o.name, name_en: o.name_en || '', price_delta: o.price_delta })) }))
  );
  const [groupEdit, setGroupEdit] = useState<number | null>(null);

  const itemId = item?.id || savedId;

  // توليد صورة الصنف بالذكاء الاصطناعي من الاسم (D7) — بتتحفظ على السيرفر وتتربط بالصنف
  const [genBusy, setGenBusy] = useState(false);
  const generateImage = async () => {
    setGenBusy(true);
    setError(null);
    try {
      const id = itemId || (await saveItem());
      if (!id) return;
      const r = await api<{ photo_url: string }>(`/api/shop/items/${id}/generate-image`, { method: 'POST' });
      setPhotoUrl(r.photo_url);
      toast(t('aiPhotoDone'));
      await onSaved();
    } catch (e: any) {
      setError(e.message);
    }
    setGenBusy(false);
  };

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const dataUrl = await compressImage(file);
      const res = await api<{ url: string }>('/api/shop/uploads', { method: 'POST', body: { dataUrl } });
      setPhotoUrl(res.url);
    } catch (e: any) {
      setError(e.message);
    }
    setUploading(false);
  };

  const saveItem = async (): Promise<string | null> => {
    setError(null);
    const allergens = allergensText
      .split(/[,،]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    const body = {
      category_id: categoryId,
      name,
      name_en: nameEn || null,
      description: desc || null,
      description_en: descEn || null,
      price,
      available,
      sold_out: soldOut,
      station,
      allergens,
      calories: calories === '' ? null : Number(calories),
      weight_g: weightG === '' ? null : Number(weightG),
      photo_url: photoUrl || null,
    };
    try {
      if (itemId) {
        await api(`/api/shop/items/${itemId}`, { method: 'PUT', body });
        return itemId;
      }
      const created = await api<{ id: string }>('/api/shop/items', { method: 'POST', body });
      setSavedId(created.id);
      return created.id;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  };

  const saveAll = async () => {
    setBusy(true);
    const id = await saveItem();
    if (id) {
      // حفظ المجموعات المضافة/المعدلة
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i];
        if (!g.name || !g.options.length) continue;
        try {
          if (g.id) await api(`/api/shop/groups/${g.id}`, { method: 'PUT', body: g });
          else {
            const created = await api<{ id: string }>(`/api/shop/items/${id}/groups`, { method: 'POST', body: g });
            setGroups((gs) => gs.map((x, xi) => (xi === i ? { ...x, id: created.id } : x)));
          }
        } catch (e: any) {
          setError(e.message);
        }
      }
      await onSaved();
      onClose();
      // صنف جديد من غير صورة: نعمل له صورة في الخلفية بعد ما المحرر يتقفل
    }
    setBusy(false);
  };

  const saveSingleGroup = async (idx: number) => {
    const g = groups[idx];
    let targetItemId = itemId;
    if (!targetItemId) {
      targetItemId = await saveItem();
      if (!targetItemId) return;
    }
    try {
      if (g.id) await api(`/api/shop/groups/${g.id}`, { method: 'PUT', body: g });
      else {
        const created = await api<{ id: string }>(`/api/shop/items/${targetItemId}/groups`, { method: 'POST', body: g });
        setGroups((gs) => gs.map((x, xi) => (xi === idx ? { ...x, id: created.id } : x)));
      }
      setGroupEdit(null);
      await onSaved();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const deleteGroup = async (idx: number) => {
    const g = groups[idx];
    if (g.id && confirm(t('confirmDelete'))) {
      try {
        await api(`/api/shop/groups/${g.id}`, { method: 'DELETE' });
        await onSaved();
      } catch (e: any) {
        setError(e.message);
        return;
      }
    }
    setGroups((gs) => gs.filter((_, i) => i !== idx));
    setGroupEdit(null);
  };

  return (
    <Modal open onClose={onClose} title={item ? `${t('edit')}: ${item.name}` : t('addItem')} wide>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('itemName')}><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('itemNameEn')}><Input dir="ltr" value={nameEn} onChange={(e) => setNameEn(e.target.value)} /></Field>
          <Field label={t('price')}><Input type="number" min={0} step="0.5" value={price} onChange={(e) => setPrice(Number(e.target.value))} /></Field>
          <Field label={t('available')}>
            <button
              onClick={() => setAvailable((a) => !a)}
              className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-extrabold ${available ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-600 border border-red-200'}`}
            >
              {available ? <AnimatedCheck variant="stroke" tone="emerald" size={14} /> : <AnimatedCross size={14} />}
              <span>{available ? t('available') : t('hidden')}</span>
            </button>
          </Field>
        </div>
        {/* نفد اليوم: يظهر معتيمًا للزبون ويُرفض من الخادم — بلا حذف */}
        <button
          onClick={() => setSoldOut((v) => !v)}
          className={`inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-extrabold transition ${
            soldOut ? 'bg-orange-100 text-orange-700 border border-orange-300' : 'bg-stone-100 text-stone-500 border border-stone-200 hover:bg-stone-200'
          }`}
        >
          {soldOut ? (
            <>
              <AnimIcon name="ban" size={15} />
              <span>{t('markSoldOut')} — اضغط للإلغاء</span>
            </>
          ) : (
            <>
              <AnimIcon name="utensils" size={15} />
              <span>{t('markAvailable')}</span>
            </>
          )}
        </button>
        {stations.length > 0 && (
          <Field label={t('kdsStation')}>
            <Select value={station} onChange={(e) => setStation(e.target.value)}>
              {stations.map((st) => (
                <option key={st.id} value={st.id}>
                  {lang === 'en' ? st.name_en || st.name : st.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('description')}><Input value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
        <Field label={t('descEn')}><Input dir="ltr" value={descEn} onChange={(e) => setDescEn(e.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('allergens')}>
            <Input value={allergensText} onChange={(e) => setAllergensText(e.target.value)} placeholder="مكسرات، جلوتين…" />
          </Field>
          <Field label={t('calories')}>
            <Input type="number" min={0} value={calories} onChange={(e) => setCalories(e.target.value)} />
          </Field>
          <Field label={t('weightG')}>
            <Input type="number" min={0} value={weightG} onChange={(e) => setWeightG(e.target.value)} />
          </Field>
        </div>
        <p className="text-xs text-stone-400">{t('allergensHint')}</p>
        <div className="flex items-end gap-3">
          {photoUrl && <img src={photoUrl} alt="" className="h-16 w-16 rounded-2xl object-cover" />}
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-stone-300 px-3 py-2 text-sm font-bold text-stone-600 hover:bg-stone-50">
            <AnimIcon name="image" size={15} />
            <span>{uploading ? t('uploading') : t('uploadPhoto')}</span>
            <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          <button
            type="button"
            onClick={generateImage}
            disabled={genBusy || uploading || !name.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-600 bg-teal-50 px-3 py-2 text-sm font-extrabold text-teal-800 transition hover:bg-teal-100 active:scale-95 disabled:opacity-60"
          >
            {genBusy ? <AnimIcon name="hourglass" size={15} live /> : <AnimIcon name="sparkles" size={15} />}
            <span>{genBusy ? t('aiPhotoBusy') : t('aiPhoto')}</span>
          </button>
        </div>

        {error && <Err error={error} />}

        <div className="border-t border-stone-200 pt-3">
          <div className="mb-2 flex items-center justify-between">
            <Label>{t('optionGroups')}</Label>
            <Btn variant="soft" onClick={() => { setGroups((gs) => [...gs, { id: null, name: '', name_en: '', selection: 'single', required: true, options: [{ name: '', name_en: '', price_delta: 0 }] }]); setGroupEdit(groups.length); }}>
              <AnimIcon name="plus" size={14} />
              <span>{t('addGroup')}</span>
            </Btn>
          </div>
          <div className="space-y-2">
            {groups.map((g, gi) => (
              <div key={gi} className="rounded-2xl border border-stone-200 p-3">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-stone-700">{g.name || '—'}</span>
                  <Chip color={g.selection === 'single' ? 'sky' : 'teal'}>{g.selection === 'single' ? t('single') : t('multi')}</Chip>
                  <Chip color={g.required ? 'red' : 'stone'}>{g.required ? t('required') : t('optional')}</Chip>
                  <span className="text-xs text-stone-400">{g.options.length} {t('options')}</span>
                  <span className="ms-auto flex gap-1">
                    <button onClick={() => setGroupEdit(groupEdit === gi ? null : gi)} className="rounded-lg p-1.5 hover:bg-stone-100" aria-label={t('edit')}>
                      <AnimIcon name="pencil" size={14} />
                    </button>
                    <button onClick={() => deleteGroup(gi)} className="rounded-lg p-1.5 text-stone-300 hover:bg-red-50 hover:text-red-500" aria-label={t('delete')}>
                      <AnimatedCross size={13} />
                    </button>
                  </span>
                </div>
                {groupEdit === gi && (
                  <div className="mt-3 space-y-2 border-t border-stone-100 pt-3">
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Field label={t('groupName')}><Input value={g.name} onChange={(e) => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, name: e.target.value } : x)))} /></Field>
                      <Field label={t('selection')}>
                        <Select value={g.selection} onChange={(e) => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, selection: e.target.value as 'single' | 'multi' } : x)))}>
                          <option value="single">{t('single')}</option>
                          <option value="multi">{t('multi')}</option>
                        </Select>
                      </Field>
                      <Field label={t('required')}>
                        <Select value={g.required ? '1' : '0'} onChange={(e) => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, required: e.target.value === '1' } : x)))}>
                          <option value="1">{t('required')}</option>
                          <option value="0">{t('optional')}</option>
                        </Select>
                      </Field>
                    </div>
                    <p className="text-xs font-bold text-stone-400">{t('options')}:</p>
                    {g.options.map((o, oi) => (
                      <div key={oi} className="flex items-center gap-2">
                        <Input placeholder={lang === 'ar' ? 'الاسم' : 'Name'} value={o.name} onChange={(e) => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, options: x.options.map((y, yi) => (yi === oi ? { ...y, name: e.target.value } : y)) } : x)))} />
                        <Input dir="ltr" placeholder="EN" className="!w-24" value={o.name_en} onChange={(e) => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, options: x.options.map((y, yi) => (yi === oi ? { ...y, name_en: e.target.value } : y)) } : x)))} />
                        <Input type="number" step="0.5" min={0} className="!w-28" value={o.price_delta} onChange={(e) => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, options: x.options.map((y, yi) => (yi === oi ? { ...y, price_delta: Number(e.target.value) } : y)) } : x)))} />
                        <button onClick={() => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, options: x.options.filter((_, yi) => yi !== oi) } : x)))} className="p-1 text-stone-300 hover:text-red-500" aria-label={t('delete')}>
                          <AnimatedCross size={13} />
                        </button>
                      </div>
                    ))}
                    <div className="flex gap-2">
                      <Btn variant="ghost" onClick={() => setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, options: [...x.options, { name: '', name_en: '', price_delta: 0 }] } : x)))}>
                        <AnimIcon name="plus" size={14} />
                        <span>{t('addOption')}</span>
                      </Btn>
                      <Btn onClick={() => saveSingleGroup(gi)}>{t('save')}</Btn>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="flex gap-2 pt-1">
          <Btn className="flex-1 py-2.5" onClick={saveAll} disabled={busy || !name || price < 0}>{busy ? '…' : t('save')}</Btn>
          <Btn variant="ghost" onClick={onClose}>{t('cancel')}</Btn>
        </div>
      </div>
    </Modal>
  );
}

// ================= استيراد الـ AI من صورة المنيو =================

type AiDraft = { categories: { name: string; name_en: string | null; items: { name: string; name_en: string | null; price: number; sizes: { name: string; price_delta: number }[]; extras: { name: string; price_delta: number }[]; include: boolean }[] }[] };

function parseGroupText(s: string): { name: string; price_delta: number }[] {
  return s
    .split(/[,،]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const [n, d] = p.split(':');
      return { name: (n || '').trim(), price_delta: Number((d || 0).toString().trim()) || 0 };
    })
    .filter((o) => o.name);
}

function groupsToText(g: { name: string; price_delta: number }[]) {
  return g.map((o) => `${o.name}:${o.price_delta}`).join('، ');
}

/** المتبقي من حصة الذكاء الاصطناعي اليومية للكافيه (استخراج أو ترجمة) */
type AiQuota = Record<'extract' | 'translate' | 'ask', { used: number; limit: number; remaining: number }>;
function AiQuotaNote({ kind, refresh = 0 }: { kind: 'extract' | 'translate'; refresh?: number }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [q, setQ] = useState<AiQuota | null>(null);
  useEffect(() => {
    let alive = true;
    api<AiQuota>('/api/shop/ai/quota')
      .then((d) => alive && setQ(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [refresh]);
  if (!q || !q[kind]) return null;
  const left = q[kind].remaining;
  return (
    <p className={`text-xs font-bold ${left > 0 ? 'text-stone-500' : 'text-rose-600'}`}>
      {t('aiQuotaLeft', { left, limit: q[kind].limit })}
    </p>
  );
}

function AiImportModal({ onClose, onPublished }: { onClose: () => void; onPublished: () => Promise<void> }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [files, setFiles] = useState<File[]>([]);
  const [draft, setDraft] = useState<AiDraft | null>(null);
  const [phase, setPhase] = useState<'pick' | 'review' | 'publishing'>('pick');
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState('');

  const extract = async () => {
    setError(null);
    setPhase('pick');
    try {
      const images = await Promise.all(files.slice(0, 3).map((f) => compressImage(f, 1600, 0.85)));
      const res = await api<AiDraft>('/api/shop/ai/extract-menu', {
        method: 'POST',
        body: { images: images.map((d) => d) },
      });
      setDraft({ ...res, categories: res.categories.map((c) => ({ ...c, items: c.items.map((i) => ({ ...i, include: true })) })) });
      setPhase('review');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const publish = async () => {
    if (!draft) return;
    setPhase('publishing');
    setError(null);
    try {
      let catIndex = 0;
      for (const c of draft.categories) {
        const items = c.items.filter((i) => i.include && i.name);
        if (!items.length) continue;
        catIndex++;
        setProgress(`${c.name} (${catIndex}/${draft.categories.length})`);
        const cat = await api<{ id: string }>('/api/shop/categories', { method: 'POST', body: { name: c.name, name_en: c.name_en || undefined } });
        for (const it of items) {
          const item = await api<{ id: string }>('/api/shop/items', {
            method: 'POST',
            body: { category_id: cat.id, name: it.name, name_en: it.name_en || null, price: Number(it.price) || 0 },
          });
          if (it.sizes.length)
            await api(`/api/shop/items/${item.id}/groups`, {
              method: 'POST',
              body: { name: lang === 'ar' ? 'الحجم' : 'Size', selection: 'single', required: true, options: it.sizes },
            });
          if (it.extras.length)
            await api(`/api/shop/items/${item.id}/groups`, {
              method: 'POST',
              body: { name: lang === 'ar' ? 'إضافات' : 'Extras', selection: 'multi', required: false, options: it.extras },
            });
        }
      }
      await onPublished();
      onClose();
    } catch (e: any) {
      setError(e.message);
      setPhase('review');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <AnimIcon name="sparkles" size={18} className="text-teal-700" />
          <span>{t('aiImport')}</span>
        </span>
      }
      wide
    >
      {phase === 'pick' && (
        <div className="space-y-3">
          <p className="text-sm text-stone-500">{t('aiHint')}</p>
          <AiQuotaNote kind="extract" refresh={error ? 1 : 0} />
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-teal-300 bg-teal-50/50 px-4 py-8 text-center text-sm font-bold text-teal-700 hover:bg-teal-50">
            <AnimIcon name="image" size={18} />
            <span>{t('uploadPhoto')} (1-3)</span>
            <input type="file" accept="image/*" multiple hidden onChange={(e) => setFiles(Array.from(e.target.files || []))} />
          </label>
          {files.length > 0 && <p className="text-xs font-bold text-stone-500">{files.map((f) => f.name).join(' · ')}</p>}
          {error && <Err error={error} />}
          <Btn className="w-full py-2.5" onClick={extract} disabled={!files.length}>
            <AnimIcon name="sparkles" size={16} />
            <span>{t('aiExtract')}</span>
          </Btn>
        </div>
      )}

      {phase === 'review' && draft && (
        <div className="space-y-3">
          <p className="inline-flex w-full items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-800">
            <AnimIcon name="warning" size={14} />
            <span>{t('aiReview')}</span>
          </p>
          {error && <Err error={error} />}
          {draft.categories.map((c, ci) => (
            <div key={ci} className="rounded-2xl border border-stone-200 p-3">
              <div className="mb-2 flex gap-2">
                <Input value={c.name} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, name: e.target.value } : x)) })} />
                <Input dir="ltr" placeholder="EN" className="!w-36" value={c.name_en || ''} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, name_en: e.target.value } : x)) })} />
              </div>
              <div className="space-y-1.5">
                {c.items.map((it, ii) => (
                  <div key={ii} className="flex flex-wrap items-center gap-2 rounded-xl bg-stone-50 p-2">
                    <input type="checkbox" checked={it.include} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, items: x.items.map((y, yi) => (yi === ii ? { ...y, include: e.target.checked } : y)) } : x)) })} />
                    <Input className="!w-40" value={it.name} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, items: x.items.map((y, yi) => (yi === ii ? { ...y, name: e.target.value } : y)) } : x)) })} />
                    <Input dir="ltr" placeholder="EN" className="!w-28" value={it.name_en || ''} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, items: x.items.map((y, yi) => (yi === ii ? { ...y, name_en: e.target.value } : y)) } : x)) })} />
                    <Input type="number" min={0} step="0.5" className="!w-24" value={it.price} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, items: x.items.map((y, yi) => (yi === ii ? { ...y, price: Number(e.target.value) } : y)) } : x)) })} />
                    {it.sizes.length > 0 && (
                      <Input className="!w-52" value={groupsToText(it.sizes)} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, items: x.items.map((y, yi) => (yi === ii ? { ...y, sizes: parseGroupText(e.target.value) } : y)) } : x)) })} />
                    )}
                    {it.extras.length > 0 && (
                      <Input className="!w-52" value={groupsToText(it.extras)} onChange={(e) => setDraft({ ...draft, categories: draft.categories.map((x, i) => (i === ci ? { ...x, items: x.items.map((y, yi) => (yi === ii ? { ...y, extras: parseGroupText(e.target.value) } : y)) } : x)) })} />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
          <p className="text-[11px] text-stone-400">{t('aiSizesHint')}</p>
          <Btn className="w-full py-2.5" onClick={publish}>
            <AnimIcon name="rocket" size={16} />
            <span>{t('aiPublish')}</span>
          </Btn>
        </div>
      )}

      {phase === 'publishing' && (
        <div className="py-8 text-center">
          <Spinner label={`${t('aiPublishing')} ${progress}`} />
        </div>
      )}
    </Modal>
  );
}

// ================= ترجمة المنيو AI (A-01): اقتراح → مراجعة → اعتماد =================

type TranslateProposal = {
  categories: { id: string; name_en: string }[];
  items: { id: string; name_en: string; description_en: string | null }[];
};

function TranslateModal({ onClose, onApplied }: { onClose: () => void; onApplied: () => Promise<void> }) {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [proposal, setProposal] = useState<TranslateProposal | null>(null);
  const [busy, setBusy] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setProposal(await api<TranslateProposal>('/api/shop/menu/translate', { method: 'POST' }));
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  };

  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = async () => {
    if (!proposal) return;
    setApplying(true);
    setError(null);
    try {
      const d = await api<MenuData>('/api/shop/menu');
      const catById = new Map(d.categories.map((c) => [c.id, c]));
      const itemById = new Map(d.items.map((i) => [i.id, i]));
      for (const p of proposal.categories) {
        const c = catById.get(p.id);
        if (!c) continue;
        await api(`/api/shop/categories/${p.id}`, { method: 'PUT', body: { name: c.name, name_en: p.name_en } });
      }
      for (const p of proposal.items) {
        const i = itemById.get(p.id);
        if (!i) continue;
        await api(`/api/shop/items/${p.id}`, {
          method: 'PUT',
          body: { name: i.name, price: i.price, name_en: p.name_en, description_en: p.description_en },
        });
      }
      setDone(true);
      await onApplied();
      setTimeout(onClose, 900);
    } catch (e: any) {
      setError(e.message);
    }
    setApplying(false);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <AnimIcon name="globe" size={18} className="text-teal-700" />
          <span>{busy ? t('translating') : t('translate')}</span>
        </span>
      }
      wide
    >
      {busy && <Spinner label={t('translating')} />}
      {!busy && error && !proposal && (
        <div className="space-y-3">
          <Err error={error} />
          <AiQuotaNote kind="translate" refresh={busy ? 0 : 1} />
          <Btn onClick={run} aria-label={lang === 'ar' ? 'إعادة المحاولة' : 'Retry'}>
            <AnimIcon name="refresh" size={15} />
          </Btn>
        </div>
      )}
      {proposal && (
        <div className="space-y-3">
          <p className="rounded-xl bg-teal-50 px-3 py-2 text-xs font-bold text-teal-800">{t('translateHint')}</p>
          <AiQuotaNote kind="translate" refresh={busy ? 0 : 1} />
          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {proposal.items.map((p) => (
              <div key={p.id} className="rounded-2xl border border-stone-200 px-3 py-2">
                <p className="text-sm font-extrabold text-stone-800" dir="ltr">{p.name_en}</p>
                {p.description_en && <p className="text-xs text-stone-500" dir="ltr">{p.description_en}</p>}
              </div>
            ))}
            {proposal.categories.map((p) => (
              <div key={p.id} className="rounded-2xl bg-stone-50 px-3 py-2 text-sm font-bold text-stone-600" dir="ltr">
                {p.name_en}
              </div>
            ))}
          </div>
          {done && <Ok>{t('applied')}</Ok>}
          {error && <Err error={error} />}
          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={onClose} aria-label={t('cancel')}>
              <AnimatedCross size={14} />
            </Btn>
            <Btn onClick={apply} disabled={applying || done}>{applying ? '…' : t('applyAll')}</Btn>
          </div>
        </div>
      )}
    </Modal>
  );
}
