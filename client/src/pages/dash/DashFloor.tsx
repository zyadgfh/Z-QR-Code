import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { ArrowDownLeft, Check, ChevronDown, CircleDollarSign, Clock3, LayoutGrid, Link2, MapPin, Maximize2, Move, Pencil, Plus, RefreshCw, Save, Square, Unlink2, Users, X } from 'lucide-react';
import { api } from '../../lib/api';
import { money } from '../../lib/i18n';
import { useDashLang } from '../../stores/dashlang';
import { useShopSignal, useLiveRef } from '../../lib/signal';
import type { Membership } from '../../stores/auth';
import SessionSplit from '../../components/SessionSplit';
import './dashFloor.css';

type Size = 'compact' | 'standard' | 'large';
type Shape = 'rectangle' | 'round';
type Area = { id: string; name: string; name_en?: string | null };
type Table = { number: number; area_id: string; x: number; y: number; size: Size; shape: Shape; seats: number };
type Layout = { revision: number; areas: Area[]; tables: Table[] };
type Status = 'free' | 'open' | 'reserved' | 'payment';
type Tile = { number: number; state: Status; reservation_time: string | null; session_id: string | null; total: number; merged: number[]; group_id: string | null; bill_revision?: string };
type Floor = { layout: Layout; tiles: Tile[]; locations: { id: string; name: string }[]; branch_id: string | null; can_merge: boolean };
type Mode = 'live' | 'edit' | 'merge';
type Drag = { id: number; n: number; x: number; y: number; clientX: number; clientY: number; sx: number; sy: number };
const W = 960;
const H = 480;
const SIZES: Record<Size, [number, number]> = { compact: [115, 92], standard: [140, 104], large: [186, 110] };
const STATES: { id: Status; ar: string; en: string }[] = [
  { id: 'free', ar: 'فاضية', en: 'Free' }, { id: 'open', ar: 'جلسة مفتوحة', en: 'Open' },
  { id: 'reserved', ar: 'محجوزة', en: 'Reserved' }, { id: 'payment', ar: 'في انتظار الدفع', en: 'Awaiting payment' },
];
const clamp = (n: number, max: number) => Math.round(Math.min(max, Math.max(0, n)));
const bounds = (t: Table) => ({ ...t, x: clamp(t.x, W - SIZES[t.size][0]), y: clamp(t.y, H - SIZES[t.size][1]) });
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

export default function DashFloor() {
  const { mem } = useOutletContext<{ mem: Membership }>();
  const { lang } = useDashLang();
  const ar = lang === 'ar';
  const currency = mem.shop.currency || 'EGP';
  const [floor, setFloor] = useState<Floor | null>(null);
  const [branch, setBranch] = useState('');
  const [mode, setMode] = useState<Mode>('live');
  const [draft, setDraft] = useState<Layout | null>(null);
  const [areaId, setArea] = useState('');
  const [selected, setSelected] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'close' | 'unmerge' | 'discard' | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const request = useRef(0);
  const branchRef = useRef('');
  const qs = branch ? `?branch_id=${encodeURIComponent(branch)}` : '';
  const load = useCallback(async (useBranch = branchRef.current) => {
    const id = ++request.current;
    try {
      const data = await api<Floor>(`/api/shop/floor${useBranch ? `?branch_id=${encodeURIComponent(useBranch)}` : ''}`);
      if (id !== request.current) return;
      setFloor(data);
      setLoadError('');
    } catch (e) {
      if (id === request.current) setLoadError(errorText(e));
    }
  }, []);
  const autoRefresh = () => { if (!document.hidden) void load(); };
  const orderSignal = useShopSignal('orders', autoRefresh);
  const floorSignal = useShopSignal('floor', autoRefresh);
  const live = useLiveRef(orderSignal && floorSignal);
  useEffect(() => {
    void load();
    let tick = 0;
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(() => {
      tick += 1;
      if (!live.current || tick % 6 === 0) refresh();
    }, 20000);
    document.addEventListener('visibilitychange', refresh);
    return () => { request.current += 1; window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [load, live, mem.shop_id]);

  const layout = mode === 'edit' ? draft : floor?.layout;
  const activeArea = layout?.areas.find((a) => a.id === areaId) || layout?.areas[0];
  const tables = layout?.tables.filter((t) => t.area_id === activeArea?.id) || [];
  const selectedTable = layout?.tables.find((t) => t.number === selected);
  const tileMap = new Map(floor?.tiles.map((tile) => [tile.number, tile]));
  const selectedTile = selected === null ? undefined : tileMap.get(selected);
  const count = (status: Status) => floor?.tiles.filter((t) => t.state === status).length || 0;
  const label = (state: Status) => { const hit = STATES.find((s) => s.id === state)!; return ar ? hit.ar : hit.en; };
  const roomName = (a: Area) => (ar ? a.name : (a.name_en || a.name));
  const refresh = () => { void load(); };
  const editable = mem.role === 'owner';

  const changeBranch = (id: string) => {
    branchRef.current = id;
    setBranch(id); setFloor(null); setArea(''); setSelected(null); setPicked([]); setError(''); setLoadError(''); setNotice(''); setConfirm(null);
    void load(id);
  };
  const setTable = (number: number, patch: Partial<Table>) => {
    setDraft((d) => d && ({ ...d, tables: d.tables.map((t) => t.number === number ? bounds({ ...t, ...patch }) : t) }));
  };
  const chooseArea = (id: string) => {
    setArea(id);
    setSelected(null);
    setConfirm(null);
  };
  const startEdit = () => {
    if (!floor || busy) return;
    setDraft(floor.layout); setMode('edit'); setSelected(null); setPicked([]); setError(''); setNotice(''); setConfirm(null);
  };
  const discard = () => { setDraft(null); setMode('live'); setSelected(null); setError(''); setConfirm(null); };
  const select = (number: number) => {
    setError(''); setNotice(''); setConfirm(null);
    if (mode === 'merge') {
      setPicked((p) => p.includes(number) ? p.filter((n) => n !== number) : p.length < 12 ? [...p, number] : p);
    } else setSelected(number);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const saveLayout = () => run(async () => {
    if (!draft || draft.areas.some((a) => !a.name.trim())) {
      setError(ar ? 'اكتب اسم لكل صالة قبل الحفظ.' : 'Give every room a name before saving.'); return;
    }
    const saved = await api<Layout>(`/api/shop/floor${qs}`, { method: 'PUT', body: draft });
    setFloor((f) => f && ({ ...f, layout: saved }));
    setMode('live'); setDraft(null); setSelected(null);
    setNotice(ar ? 'تصميم الصالة اتحفظ.' : 'Floor layout saved.');
    await load();
  });
  const mutate = (action: 'open' | 'merge' | 'unmerge', body: object) => run(async () => {
    await api(`/api/shop/floor/${action}${qs}`, { method: 'POST', body });
    setConfirm(null); setMode('live'); setPicked([]);
    setNotice(action === 'merge' ? (ar ? 'الترابيزات بقت على حساب واحد.' : 'The tables now share one bill.')
      : action === 'unmerge' ? (ar ? 'كل ترابيزة رجعت لحسابها.' : 'Each table has its own bill again.') : '');
    await load();
  });
  const close = () => run(async () => {
    if (!selectedTile?.session_id) return;
    await api(`/api/shop/sessions/${encodeURIComponent(selectedTile.session_id)}/close`, { method: 'POST', body: { group_id: selectedTile.group_id } });
    setConfirm(null);
    setNotice(ar ? 'الحساب اتقفل.' : 'Bill closed.');
    await load();
  });

  const beginDrag = (e: PointerEvent<HTMLButtonElement>, t: Table) => {
    if (mode !== 'edit' || busy || !e.isPrimary || e.button !== 0 || !canvas.current) return;
    const rect = canvas.current.getBoundingClientRect();
    drag.current = { id: e.pointerId, n: t.number, x: t.x, y: t.y, clientX: e.clientX, clientY: e.clientY, sx: W / rect.width, sy: H / rect.height };
    setSelected(t.number);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    setTable(d.n, { x: d.x + (e.clientX - d.clientX) * d.sx, y: d.y + (e.clientY - d.clientY) * d.sy });
  };
  const endDrag = (e: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };
  const keyboardMove = (e: KeyboardEvent<HTMLButtonElement>, t: Table) => {
    if (mode !== 'edit' || busy) return;
    const byArrow: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const d = byArrow[e.key];
    if (!d) return;
    e.preventDefault(); setSelected(t.number);
    const step = e.shiftKey ? 20 : 5;
    setTable(t.number, { x: t.x + d[0] * step, y: t.y + d[1] * step });
  };
  const addArea = () => {
    if (!draft || draft.areas.length >= 12) return;
    const id = `room_${globalThis.crypto?.randomUUID?.() || `${Date.now()}_${draft.areas.length}`}`;
    setDraft({ ...draft, areas: [...draft.areas, { id, name: `${ar ? 'صالة' : 'Room'} ${draft.areas.length + 1}` }] });
    chooseArea(id);
  };
  const rename = (name: string) => setDraft((d) => d && ({ ...d, areas: d.areas.map((a) => a.id === activeArea?.id ? { ...a, name, name_en: null } : a) }));
  const removeArea = () => {
    if (!draft || !activeArea || tables.length || draft.areas.length <= 1) return;
    const areas = draft.areas.filter((a) => a.id !== activeArea.id);
    setDraft({ ...draft, areas }); chooseArea(areas[0].id);
  };
  const tNumber = (n: number) => `${ar ? 'ترابيزة' : 'Table'} ${n}`;
  const isCurrent = !!floor && !loadError;
  const liveMoney = selectedTile?.session_id ? money(lang, selectedTile.total, currency) : null;

  return (
    <main className="floor-page" aria-labelledby="floor-title">
      <header className="floor-header">
        <div>
          <p className="floor-kicker"><LayoutGrid size={15} /> {ar ? 'إدارة الصالة' : 'DINING ROOM'}</p>
          <h1 id="floor-title">{ar ? 'خريطة الصالة' : 'Floor plan'}</h1>
          <p className="floor-subtitle">{ar ? 'كل الترابيزات والحسابات في مكان واحد.' : 'See every table and bill in one place.'}</p>
        </div>
        <div className="floor-actions">
          {mode === 'live' && !!floor?.locations.length && (
            <label className="floor-branch"><MapPin size={16} /><select value={branch} onChange={(e) => changeBranch(e.target.value)} aria-label={ar ? 'الفرع' : 'Location'}>
              <option value="">{ar ? 'المقر الرئيسي' : 'Main location'}</option>
              {floor.locations.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select><ChevronDown size={13} /></label>
          )}
          {mode === 'live' && (
            <><button type="button" className="floor-button" onClick={refresh} aria-label={ar ? 'تحديث الخريطة' : 'Refresh floor'}><RefreshCw size={16} /><span>{ar ? 'تحديث' : 'Refresh'}</span></button>
              {editable && <button type="button" className="floor-button is-primary" onClick={startEdit} disabled={!isCurrent || busy}><Pencil size={16} />{ar ? 'تعديل التصميم' : 'Edit layout'}</button>}</>
          )}
          {mode === 'edit' && <>
            <button type="button" className="floor-button" disabled={busy} onClick={() => draft === floor?.layout ? discard() : setConfirm('discard')}>{ar ? 'خروج من التعديل' : 'Exit editor'}</button>
            <button type="button" className="floor-button is-primary" onClick={saveLayout} disabled={busy}><Save size={16} />{ar ? 'حفظ التصميم' : 'Save layout'}</button>
          </>}
        </div>
      </header>

      {(loadError || error) && <p role="alert" className="floor-message is-error">{error || `${ar ? 'تعذّر تحديث الخريطة: ' : 'Could not refresh the floor: '}${loadError}`}</p>}
      {notice && <p role="status" className="floor-message"><Check size={16} />{notice}</p>}
      {confirm === 'discard' && <div className="floor-message is-error">
        {ar ? 'تخرج من غير حفظ التعديلات؟' : 'Leave without saving your changes?'}
        <button className="floor-button" type="button" onClick={discard}>{ar ? 'خروج بدون حفظ' : 'Discard changes'}</button>
        <button className="floor-button" type="button" onClick={() => setConfirm(null)}>{ar ? 'رجوع' : 'Keep editing'}</button>
      </div>}
      {!floor && !loadError && <p className="floor-message" role="status">{ar ? 'الخريطة بتتحمّل…' : 'Loading the floor…'}</p>}

      {layout && <>
        {mode !== 'edit' && <div className="floor-statuses" aria-label={ar ? 'حالة الترابيزات' : 'Table statuses'}>
          {STATES.map((state) => <div className="floor-status-card" key={state.id} data-status={state.id}>
            <span className="floor-dot" /><span>{ar ? state.ar : state.en}</span><strong>{count(state.id)}</strong>
          </div>)}
        </div>}
        <div className="floor-workspace">
          <section className="floor-board-panel" aria-label={ar ? 'خريطة الترابيزات' : 'Table map'}>
            <div className="floor-board-head">
              <div role="group" aria-label={ar ? 'الصالات' : 'Rooms'} className="floor-rooms">
                {layout.areas.map((a) => <button key={a.id} type="button" aria-pressed={a.id === activeArea?.id} onClick={() => chooseArea(a.id)}>{roomName(a)}</button>)}
                {mode === 'edit' && <button type="button" className="floor-add" onClick={addArea} disabled={busy || layout.areas.length >= 12}><Plus size={15} />{ar ? 'إضافة صالة' : 'Add room'}</button>}
              </div>
              {mode === 'live' && floor?.can_merge && <button type="button" className="floor-button" disabled={!isCurrent || busy} onClick={() => {
                setMode('merge'); setPicked([]); setSelected(null); setError(''); setConfirm(null); setNotice('');
              }}><Link2 size={16} />{ar ? 'دمج ترابيزات' : 'Merge tables'}</button>}
            </div>
            <div className="floor-canvas-scroll" dir="ltr">
              <div ref={canvas} className={`floor-canvas${mode === 'edit' ? ' is-editor' : ''}`} data-testid="floor-canvas">
                {tables.map((t) => {
                  const tile = tileMap.get(t.number);
                  const status = tile?.state || 'free';
                  const on = mode === 'merge' ? picked.includes(t.number) : selected === t.number;
                  const [w, h] = SIZES[t.size];
                  const detail = mode === 'edit' ? `${t.seats} ${ar ? 'كراسي' : 'seats'}`
                    : status === 'reserved' ? tile?.reservation_time : tile?.session_id ? money(lang, tile.total, currency) : `${t.seats} ${ar ? 'كراسي' : 'seats'}`;
                  return <button key={t.number} type="button" data-table={t.number} data-status={mode === 'edit' ? 'editor' : status}
                    className={`floor-table floor-table-${t.shape}${on ? ' is-picked' : ''}`}
                    style={{ left: `${t.x / W * 100}%`, top: `${t.y / H * 100}%`, width: `${w / W * 100}%`, height: `${h / H * 100}%` }}
                    dir={ar ? 'rtl' : 'ltr'} aria-label={`${tNumber(t.number)}, ${mode === 'edit' ? detail : label(status)}`}
                    aria-pressed={on} disabled={mode === 'merge' && Boolean(tile?.reservation_time || tile?.group_id)}
                    onClick={() => select(t.number)} onPointerDown={(e) => beginDrag(e, t)} onPointerMove={moveDrag}
                    onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag} onKeyDown={(e) => keyboardMove(e, t)}>
                    <span className="floor-table-top">{mode === 'edit' ? <Move size={13} /> : <span className="floor-dot" />}{tNumber(t.number)}{mode !== 'edit' && !!tile?.group_id && <Link2 size={13} aria-label={ar ? 'مدمجة' : 'Merged'} />}</span>
                    {mode !== 'edit' && <span className="floor-table-status">{label(status)}</span>}
                    <span className="floor-table-detail" dir="auto">{detail}</span>
                  </button>;
                })}
                {!tables.length && <p className="floor-empty-room" dir={ar ? 'rtl' : 'ltr'}>{ar ? 'مفيش ترابيزات في الصالة دي لسه.' : 'No tables in this room yet.'}</p>}
              </div>
            </div>
            <div className="floor-board-foot"><span><LayoutGrid size={14} />{ar ? `${tables.length} ترابيزة في الصالة` : `${tables.length} tables in this room`}</span>
              <span>{mode === 'edit' ? <><Move size={14} />{ar ? 'اسحب الترابيزة أو استخدم مفاتيح الأسهم' : 'Drag a table or use the arrow keys'}</>
                : <><ArrowDownLeft size={14} />{ar ? 'اضغط على ترابيزة للتفاصيل' : 'Select a table for details'}</>}</span></div>
          </section>

          <aside className="floor-inspector" aria-label={ar ? 'تفاصيل الصالة' : 'Floor details'}>
            {mode === 'edit' && activeArea && <>
              <p className="floor-kicker"><Pencil size={15} />{ar ? 'محرّر الصالة' : 'LAYOUT EDITOR'}</p>
              <h2>{selectedTable ? tNumber(selectedTable.number) : (ar ? 'إعدادات الصالة' : 'Room settings')}</h2>
              <label>{ar ? 'اسم الصالة' : 'Room name'}<input aria-label={ar ? 'اسم الصالة' : 'Room name'} maxLength={48} value={roomName(activeArea)} onChange={(e) => rename(e.target.value)} disabled={busy} /></label>
              {selectedTable ? <>
                <div className="floor-divider" />
                <label>{ar ? 'الصالة' : 'Room'}<select value={selectedTable.area_id} disabled={busy} onChange={(e) => {
                  setTable(selectedTable.number, { area_id: e.target.value }); setArea(e.target.value);
                }}>{layout.areas.map((a) => <option key={a.id} value={a.id}>{roomName(a)}</option>)}</select></label>
                <label>{ar ? 'عدد الكراسي' : 'Seats'}<input type="number" min={1} max={30} inputMode="numeric" value={selectedTable.seats} disabled={busy}
                  onChange={(e) => setTable(selectedTable.number, { seats: Math.max(1, clamp(Number(e.target.value), 30)) })} /></label>
                <label>{ar ? 'شكل الترابيزة' : 'Table shape'}<select value={selectedTable.shape} disabled={busy} onChange={(e) => setTable(selectedTable.number, { shape: e.target.value as Shape })}>
                  <option value="rectangle">{ar ? 'مستطيلة' : 'Rectangular'}</option><option value="round">{ar ? 'بحواف دائرية' : 'Round edges'}</option>
                </select></label>
                <label>{ar ? 'الحجم' : 'Size'}<select value={selectedTable.size} disabled={busy} onChange={(e) => setTable(selectedTable.number, { size: e.target.value as Size })}>
                  <option value="compact">{ar ? 'صغيرة' : 'Compact'}</option><option value="standard">{ar ? 'متوسطة' : 'Standard'}</option><option value="large">{ar ? 'كبيرة' : 'Large'}</option>
                </select></label>
              </> : <p className="floor-hint">{ar ? 'اختار ترابيزة لتغيّر مكانها أو شكلها أو عدد كراسيها. أرقام الترابيزات هي نفس أرقام أكواد الـ QR.' : 'Select a table to change its position, shape, or seats. Numbers match your existing QR codes.'}</p>}
              {!tables.length && layout.areas.length > 1 && <button type="button" className="floor-button is-danger" onClick={removeArea} disabled={busy}>{ar ? 'احذف الصالة الفاضية' : 'Delete empty room'}</button>}
            </>}
            {mode === 'merge' && <>
              <p className="floor-kicker"><Link2 size={16} />{ar ? 'حساب مشترك' : 'SHARED BILL'}</p>
              <h2>{ar ? 'اختار الترابيزات' : 'Select tables'}</h2>
              <p className="floor-hint">{ar ? 'اختار ترابيزتين على الأقل. كل طلباتهم على حساب واحد، والترابيزات المحجوزة ما بتتدمجش.' : 'Select at least two tables. All their orders will share one bill. Reserved tables cannot be merged.'}</p>
              <div className="floor-picked">{picked.map((n) => <button key={n} className="floor-button" type="button" onClick={() => select(n)}>{tNumber(n)}<X size={13} /></button>)}</div>
              <button className="floor-button is-primary" disabled={!isCurrent || busy || picked.length < 2} type="button" onClick={() => mutate('merge', { tables: picked })}><Link2 size={16} />{ar ? `ادمج الترابيزات (${picked.length})` : `Merge tables (${picked.length})`}</button>
              <button type="button" className="floor-button" disabled={busy} onClick={() => { setMode('live'); setPicked([]); setError(''); }}>{ar ? 'إلغاء' : 'Cancel'}</button>
            </>}
            {mode === 'live' && (selectedTable ? <>
              <p className="floor-kicker"><Square size={14} />{ar ? 'تفاصيل الترابيزة' : 'TABLE DETAILS'}</p>
              <h2>{tNumber(selectedTable.number)}</h2>
              {selectedTile && <div className="floor-selection-status" data-status={selectedTile.state}>
                <span className="floor-dot" />{label(selectedTile.state)}{liveMoney && <strong dir="auto">{liveMoney}</strong>}
              </div>}
              <div className="floor-detail-line"><Users size={15} />{selectedTable.seats} {ar ? 'كراسي' : 'seats'}</div>
              {selectedTile?.reservation_time && <div className="floor-detail-line"><Clock3 size={15} />{ar ? 'حجز الساعة' : 'Reservation at'} <b dir="ltr">{selectedTile.reservation_time}</b></div>}
              {selectedTile?.group_id && <p className="floor-detail-line"><Link2 size={15} />{ar ? 'حساب واحد للترابيزات' : 'One bill for tables'} <b dir="ltr">{selectedTile.merged.join(' + ')}</b></p>}
              {selectedTile?.session_id && <a className="floor-button is-primary" href="#floor-bill"><CircleDollarSign size={16} />{ar ? 'عرض الفاتورة' : 'View bill'}</a>}
              {selectedTile?.state === 'free' && floor?.can_merge && <button className="floor-button is-primary" type="button" disabled={!isCurrent || busy} onClick={() => mutate('open', { number: selectedTable.number })}><Plus size={16} />{ar ? 'افتح جلسة' : 'Open session'}</button>}
              {selectedTile?.group_id && floor?.can_merge && <button className="floor-button" type="button" disabled={!isCurrent || busy} onClick={() => setConfirm('unmerge')}><Unlink2 size={16} />{ar ? 'افصل الترابيزات' : 'Separate tables'}</button>}
              {confirm === 'unmerge' && selectedTile?.group_id && <div className="floor-confirm">
                <p>{ar ? 'طلبات كل ترابيزة هترجع لحسابها. تفصلهم؟' : 'Each table keeps its own orders. Separate them?'}</p>
                <button type="button" className="floor-button is-primary" disabled={busy || !isCurrent} onClick={() => mutate('unmerge', { group_id: selectedTile.group_id })}>{ar ? 'تأكيد الفصل' : 'Confirm separation'}</button>
                <button type="button" className="floor-button" onClick={() => setConfirm(null)}>{ar ? 'رجوع' : 'Back'}</button>
              </div>}
            </> : <>
              <p className="floor-kicker"><MapPin size={15} />{ar ? 'نظرة مباشرة' : 'LIVE VIEW'}</p>
              <h2>{ar ? 'تابع الصالة' : 'Watch the floor'}</h2>
              <p className="floor-hint">{ar ? 'اختار ترابيزة من الخريطة عشان تفتح جلستها أو تشوف حسابها وحالة الحجز.' : 'Select a table to open its session or see the bill and reservation status.'}</p>
              <div className="floor-divider" />
              <div className="floor-detail-line"><Users size={16} />{ar ? `${tables.reduce((a, t) => a + t.seats, 0)} كرسي في الصالة` : `${tables.reduce((a, t) => a + t.seats, 0)} seats in this room`}</div>
              <div className="floor-detail-line"><Maximize2 size={15} />{ar ? `${layout.areas.length} صالة` : `${layout.areas.length} rooms`}</div>
            </>)}
          </aside>
        </div>
        {mode === 'live' && selectedTile?.session_id && <section id="floor-bill" className="floor-bill" aria-label={ar ? 'الفاتورة' : 'Bill'}>
          <div className="floor-bill-heading"><h2>{selectedTile.group_id ? (ar ? 'الحساب المشترك' : 'Shared bill') : (ar ? 'حساب الترابيزة' : 'Table bill')}</h2>
            {floor?.can_merge && <button type="button" className="floor-button is-danger" disabled={!isCurrent || busy} onClick={() => setConfirm('close')}>{ar ? 'اقفل الحساب' : 'Close bill'}</button>}</div>
          {confirm === 'close' && <div className="floor-confirm">
            <p>{selectedTile.group_id ? (ar ? 'تأكيد إقفال الحساب وكل جلسات الترابيزات المدمجة؟' : 'Close this bill and all its linked table sessions?') : (ar ? 'تأكيد إقفال الحساب؟' : 'Close this bill?')}</p>
            <button type="button" className="floor-button is-danger" disabled={!isCurrent || busy} onClick={close}>{ar ? 'تأكيد الإقفال' : 'Confirm close'}</button>
            <button type="button" className="floor-button" onClick={() => setConfirm(null)}>{ar ? 'رجوع' : 'Back'}</button>
          </div>}
          <SessionSplit key={`${selectedTile.session_id}:${selectedTile.group_id || ''}`} sessionId={selectedTile.session_id} currency={currency} lang={lang}
            canRefund={mem.role === 'owner' || Boolean(mem.perms?.finance_manage)} onChanged={refresh} shared={Boolean(selectedTile.group_id)} billRevision={selectedTile.bill_revision} />
        </section>}
      </>}
    </main>
  );
}
