/**
 * مخططات SVG مخصصة للوحات القيادة — بلا أي مكتبة خارجية (قرار المقابلة Q4).
 * الحركة عبر حزمة anim.ts (gsap.matchMedia + reduced-motion + تنظيف حتمي).
 * الألوان من متغيرات CSS (--chart-*) فتتبدل تلقائيًا بين الفاتح والداكن.
 * كل المخططات RTL-آمنة: النصوص والتسميات HTML خارج الـSVG، والإحداثيات محايدة.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { gsap, drawOn } from '../lib/anim';
import { animateMeterBars } from '../lib/anim';
import { AnimIcon, type AnimIconName } from './anim-icons';

export interface ChartPoint {
  label: string;
  value: number;
}

const MOTION_OK = '(prefers-reduced-motion: no-preference)';

const VIEW_W = 720;

function niceMax(v: number) {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const unit = pow / 2;
  return Math.max(unit, Math.ceil(v / unit) * unit);
}

function smoothPath(pts: { x: number; y: number }[], yMin: number, yMax: number) {
  if (!pts.length) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  const clamp = (n: number) => Math.min(yMax, Math.max(yMin, n));
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = clamp(p1.y + (p2.y - p0.y) / 6);
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = clamp(p2.y - (p3.y - p1.y) / 6);
    d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/* ============================================================
   مخطط منطقة/خط مع تلميح زجاجي تفاعلي
   ============================================================ */
export function AreaLineChart({
  data,
  height = 230,
  formatValue,
  ariaLabel,
  color = 'var(--chart-1)',
}: {
  data: ChartPoint[];
  height?: number;
  formatValue: (n: number) => string;
  ariaLabel?: string;
  color?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  const H = height;
  const padT = 14;
  const padB = 10;
  const max = useMemo(() => niceMax(Math.max(...data.map((d) => d.value), 0)), [data]);
  const pts = useMemo(() => {
    const n = Math.max(data.length, 1);
    const step = n > 1 ? VIEW_W / (n - 1) : 0;
    return data.map((d, i) => ({
      x: n > 1 ? i * step : VIEW_W / 2,
      y: padT + (1 - Math.min(d.value / max, 1)) * (H - padT - padB),
    }));
  }, [data, max, H]);

  const lineD = useMemo(() => smoothPath(pts, padT - 2, H - padB + 2), [pts, H]);
  const areaD = useMemo(
    () => (pts.length > 1 ? `${lineD} L ${VIEW_W} ${H - padB} L 0 ${H - padB} Z` : ''),
    [lineD, pts.length, H]
  );

  useEffect(() => {
    const mm = drawOn(svgRef.current);
    return () => mm?.revert();
  }, [data]);

  const gridLines = [0.25, 0.5, 0.75];
  const labelEvery = data.length > 16 ? Math.ceil(data.length / 8) : 1;

  return (
    <div className="relative" role="img" aria-label={ariaLabel}>
      <svg ref={svgRef} viewBox={`0 0 ${VIEW_W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={`ag-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {gridLines.map((g) => (
          <line
            key={g}
            x1="0"
            x2={VIEW_W}
            y1={padT + g * (H - padT - padB)}
            y2={padT + g * (H - padT - padB)}
            stroke="var(--chart-grid)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {areaD ? <path data-fade-in d={areaD} fill={`url(#ag-${uid})`} stroke="none" /> : null}
        {lineD ? (
          <path data-draw d={lineD} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ) : null}
      </svg>

      {/* مناطق التحويم القابلة للتركيز (إتاحة لوحة المفاتيح) */}
      <div className="absolute inset-0 flex" style={{ paddingBottom: 0 }}>
        {data.map((d, i) => (
          <button
            key={`${d.label}-${i}`}
            type="button"
            className="h-full flex-1 cursor-default rounded-lg border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-[var(--tint)] focus-visible:ring-offset-2"
            aria-label={`${d.label}: ${formatValue(d.value)}`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          />
        ))}
      </div>

      {hover !== null && data[hover] ? (
        <>
          <div
            className="pointer-events-none absolute h-2.5 w-2.5 rounded-full border-2"
            style={{
              left: `${(pts[hover].x / VIEW_W) * 100}%`,
              top: `${(pts[hover].y / H) * 100}%`,
              transform: 'translate(-50%, -50%)',
              background: color,
              borderColor: 'var(--surface)',
              boxShadow: 'var(--shadow-apple)',
            }}
          />
          <div
            className="glass-tooltip"
            style={{
              left: `${(pts[hover].x / VIEW_W) * 100}%`,
              top: `${(pts[hover].y / H) * 100}%`,
              transform:
                hover === 0 ? 'translate(6px, -130%)' : hover === data.length - 1 ? 'translate(calc(-100% - 6px), -130%)' : 'translate(-50%, -130%)',
            }}
          >
            <span style={{ color: 'var(--text-muted)' }}>{data[hover].label}</span>
            <span className="ms-2">{formatValue(data[hover].value)}</span>
          </div>
        </>
      ) : null}

      {/* الرسم نفسه من الشمال لليمين دايمًا، فالتسميات لازم تمشي معاه حتى في الواجهة العربية */}
      <div dir="ltr" className="mt-1 flex justify-between text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
        {data.map((d, i) =>
          i % labelEvery === 0 || i === data.length - 1 ? (
            <span key={`lb-${d.label}-${i}`}>{d.label}</span>
          ) : null
        )}
      </div>
    </div>
  );
}

/* ============================================================
   أعمدة رأسية — تنمو من القاعدة (attr y/height)
   ============================================================ */
export function BarChart({
  data,
  height = 190,
  formatValue,
  ariaLabel,
  color = 'var(--chart-1)',
}: {
  data: ChartPoint[];
  height?: number;
  formatValue: (n: number) => string;
  ariaLabel?: string;
  color?: string;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const H = height;
  const padT = 12;
  const padB = 6;
  const max = useMemo(() => niceMax(Math.max(...data.map((d) => d.value), 0)), [data]);

  const bars = useMemo(() => {
    const n = Math.max(data.length, 1);
    const slot = VIEW_W / n;
    const w = Math.min(30, slot * 0.55);
    return data.map((d, i) => {
      const h = Math.max((d.value / max) * (H - padT - padB), 2);
      const x = i * slot + (slot - w) / 2;
      const y = H - padB - h;
      return { x, y, w, h };
    });
  }, [data, max, H]);

  useEffect(() => {
    const mm = gsap.matchMedia();
    mm.add(MOTION_OK, () => {
      const rects = svgRef.current?.querySelectorAll<SVGRectElement>('rect[data-vbar]');
      if (!rects?.length) return;
      const tweens: gsap.core.Tween[] = [];
      rects.forEach((rect, i) => {
        const yF = Number(rect.dataset.y);
        const hF = Number(rect.dataset.h);
        tweens.push(
          gsap.fromTo(
            rect,
            { attr: { y: yF + hF, height: 0 } },
            { attr: { y: yF, height: hF }, duration: 0.55, delay: Math.min(i * 0.02, 0.2), ease: 'power2.out', overwrite: 'auto' }
          )
        );
      });
      return () => {
        tweens.forEach((t) => t.kill());
        rects.forEach((rect) => gsap.set(rect, { attr: { y: Number(rect.dataset.y), height: Number(rect.dataset.h) } }));
      };
    });
    return () => mm.revert();
  }, [data]);

  const labelEvery = data.length > 16 ? Math.ceil(data.length / 8) : 1;

  return (
    <div className="relative" role="img" aria-label={ariaLabel}>
      <svg ref={svgRef} viewBox={`0 0 ${VIEW_W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-hidden="true">
        {bars.map((b, i) => (
          <rect
            key={data[i]?.label ?? i}
            data-vbar
            data-y={b.y}
            data-h={b.h}
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx="3"
            fill={hover === i ? color : `color-mix(in srgb, ${color} 72%, transparent)`}
          />
        ))}
      </svg>
      <div dir="ltr" className="absolute inset-0 flex">
        {data.map((d, i) => (
          <button
            key={`${d.label}-${i}`}
            type="button"
            className="h-full flex-1 cursor-default rounded-lg border-0 bg-transparent p-0 outline-none focus-visible:ring-2 focus-visible:ring-[var(--tint)] focus-visible:ring-offset-2"
            aria-label={`${d.label}: ${formatValue(d.value)}`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
          />
        ))}
      </div>
      {hover !== null && data[hover] ? (
        <div
          className="glass-tooltip"
          style={{
            left: `${((bars[hover].x + bars[hover].w / 2) / VIEW_W) * 100}%`,
            top: `${(bars[hover].y / H) * 100}%`,
            transform: hover === 0 ? 'translate(6px, -130%)' : hover === data.length - 1 ? 'translate(calc(-100% - 6px), -130%)' : 'translate(-50%, -130%)',
          }}
        >
          <span style={{ color: 'var(--text-muted)' }}>{data[hover].label}</span>
          <span className="ms-2">{formatValue(data[hover].value)}</span>
        </div>
      ) : null}
      <div dir="ltr" className="mt-1 flex justify-between text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
        {data.map((d, i) =>
          i % labelEvery === 0 || i === data.length - 1 ? (
            <span key={`bl-${d.label}-${i}`}>{d.label}</span>
          ) : null
        )}
      </div>
    </div>
  );
}

/* ============================================================
   حلقة دونات مع وسط زجاجي ومفتاح ألوان
   ============================================================ */
const DONUT_PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-5)', 'var(--chart-4)', 'var(--text-muted)'];

export function DonutChart({
  data,
  size = 168,
  thickness = 18,
  centerTitle,
  centerValue,
  formatValue,
  ariaLabel,
}: {
  data: { label: string; value: number; color?: string }[];
  size?: number;
  thickness?: number;
  centerTitle?: string;
  centerValue?: string;
  formatValue: (n: number) => string;
  ariaLabel?: string;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const total = data.reduce((acc, d) => acc + d.value, 0);
  const c = size / 2;
  const r = (size - thickness) / 2 - 3;
  const C = 2 * Math.PI * r;

  const segments = useMemo(() => {
    let acc = 0;
    return data.map((d, i) => {
      const frac = total > 0 ? d.value / total : 0;
      const dash = frac * C;
      const seg = { ...d, color: d.color || DONUT_PALETTE[i % DONUT_PALETTE.length], dash, offset: -acc, frac };
      acc += dash;
      return seg;
    });
  }, [data, total, C]);

  useEffect(() => {
    const mm = gsap.matchMedia();
    mm.add(MOTION_OK, () => {
      const arcs = svgRef.current?.querySelectorAll<SVGCircleElement>('circle[data-arc]');
      if (!arcs?.length) return;
      const tweens: gsap.core.Tween[] = [];
      arcs.forEach((arc, i) => {
        const dashF = `${Number(arc.dataset.dash)} ${C - Number(arc.dataset.dash)}`;
        tweens.push(
          gsap.fromTo(
            arc,
            { attr: { 'stroke-dasharray': `0 ${C}` } },
            { attr: { 'stroke-dasharray': dashF }, duration: 0.7, delay: 0.1 + i * 0.12, ease: 'power2.inOut', overwrite: 'auto' }
          )
        );
      });
      return () => {
        tweens.forEach((t) => t.kill());
        arcs.forEach((arc) => gsap.set(arc, { attr: { 'stroke-dasharray': `${Number(arc.dataset.dash)} ${C - Number(arc.dataset.dash)}` } }));
      };
    });
    return () => mm.revert();
  }, [data, total, C]);

  return (
    <div className="flex flex-wrap items-center gap-5" role="img" aria-label={ariaLabel}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg ref={svgRef} width={size} height={size} aria-hidden="true">
          <circle cx={c} cy={c} r={r} fill="none" stroke="var(--chart-grid)" strokeWidth={thickness} />
          {segments.map((s) => (
            <circle
              key={s.label}
              data-arc
              data-dash={s.dash}
              cx={c}
              cy={c}
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={thickness}
              strokeDasharray={`${s.dash} ${C - s.dash}`}
              strokeDashoffset={s.offset}
              transform={`rotate(-90 ${c} ${c})`}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-black" style={{ color: 'var(--text)' }}>{centerValue}</span>
          {centerTitle ? (
            <span className="text-[11px] font-bold" style={{ color: 'var(--text-muted)' }}>{centerTitle}</span>
          ) : null}
        </div>
      </div>
      <div className="flex min-w-40 flex-1 flex-col gap-1.5" data-fade-in>
        {segments.map((s) => (
          <div key={s.label} className="flex items-center gap-2 text-xs font-bold" style={{ color: 'var(--text-2)' }}>
            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: s.color }} />
            <span className="truncate">{s.label}</span>
            <span className="ms-auto tabular-nums">{formatValue(s.value)}</span>
            <span className="w-10 text-end tabular-nums" style={{ color: 'var(--text-muted)' }}>{Math.round(s.frac * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ============================================================
   سباركلاين مصغرة لبطاقات KPI
   ============================================================ */
export function Sparkline({ data, width = 120, height = 34, color = 'var(--chart-1)' }: { data: number[]; width?: number; height?: number; color?: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const max = Math.max(...data, 1);
  const pts = useMemo(() => {
    const n = Math.max(data.length, 1);
    const step = n > 1 ? width / (n - 1) : 0;
    return data.map((v, i) => ({ x: n > 1 ? i * step : width / 2, y: 3 + (1 - Math.min(v / max, 1)) * (height - 6) }));
  }, [data, max, width, height]);
  const d = useMemo(() => smoothPath(pts, 0, height), [pts, height]);

  useEffect(() => {
    const mm = drawOn(svgRef.current);
    return () => mm?.revert();
  }, [data]);

  return (
    <svg ref={svgRef} viewBox={`0 0 ${width} ${height}`} width={width} height={height} preserveAspectRatio="none" aria-hidden="true" className="shrink-0">
      {d ? <path data-draw d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" /> : null}
    </svg>
  );
}

/* ============================================================
   قائمة أشرطة أفقية (أعلى الأصناف، الفروع) — تعيد استخدام animateMeterBars
   ============================================================ */
export function HBarList({
  items,
  formatValue,
  emptyText,
  barBackground,
}: {
  items: { label: string; value: number }[];
  formatValue: (n: number) => string;
  emptyText?: ReactNode;
  barBackground?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const max = Math.max(...items.map((i) => i.value), 1);

  useEffect(() => {
    const mm = animateMeterBars(rootRef.current);
    return () => mm?.revert();
  }, [items]);

  if (!items.length) return <div className="py-6 text-center text-xs font-bold" style={{ color: 'var(--text-muted)' }}>{emptyText}</div>;

  return (
    <div ref={rootRef} className="flex flex-col gap-3">
      {items.map((it) => (
        <div key={it.label}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs font-bold" style={{ color: 'var(--text-2)' }}>
            <span className="truncate">{it.label}</span>
            <span className="shrink-0 tabular-nums">{formatValue(it.value)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full" style={{ background: 'var(--surface-3)' }}>
            <div
              className="dash-hbar-fill h-full rounded-full"
              data-bar-x
              style={{ width: `${Math.max(4, (it.value / max) * 100)}%`, background: barBackground || 'linear-gradient(90deg, var(--accent), color-mix(in srgb, var(--accent) 62%, transparent))' }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ============================================================
   بطاقة مؤشر KPI — عدّاد تصاعدي + دلتا الفترة السابقة + سباركلاين
   ============================================================ */
export function KpiCard({
  icon,
  label,
  value,
  format,
  delta,
  deltaLabel,
  spark,
  ariaLabel,
}: {
  icon: AnimIconName | ReactNode;
  label: string;
  value: number;
  format: (n: number) => string;
  delta?: number | null;
  deltaLabel?: string;
  spark?: number[];
  ariaLabel?: string;
}) {
  const valRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = valRef.current;
    if (!el) return;
    const mm = gsap.matchMedia();
    mm.add(MOTION_OK, () => {
      const proxy = { v: 0 };
      const tween = gsap.to(proxy, {
        v: value,
        duration: 0.9,
        ease: 'power2.out',
        overwrite: 'auto',
        onUpdate: () => {
          el.textContent = format(proxy.v);
        },
        onComplete: () => {
          el.textContent = format(value);
        },
      });
      return () => {
        tween.kill();
        el.textContent = format(value);
      };
    });
    mm.add('(prefers-reduced-motion: reduce)', () => {
      el.textContent = format(value);
    });
    return () => mm.revert();
  }, [value, format]);

  const hasDelta = delta !== null && delta !== undefined && Number.isFinite(delta);
  const up = (delta ?? 0) >= 0;

  return (
    <div data-card className="dash-card dash-card--accent p-5 flex flex-col gap-3" aria-label={ariaLabel}>
      <div className="flex items-center gap-2.5">
        <span className="grid h-9 w-9 place-items-center rounded-xl" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
          {typeof icon === 'string' ? <AnimIcon name={icon as AnimIconName} size={17} /> : icon}        </span>
        <span className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>{label}</span>
      </div>
      <div className="flex items-end justify-between gap-3">
        <span ref={valRef} className="text-2xl font-black tabular-nums leading-none" style={{ color: 'var(--text)' }}>
          {format(value)}
        </span>
        {spark && spark.length > 1 ? <Sparkline data={spark} /> : null}
      </div>
      {hasDelta ? (
        <div className="flex items-center gap-1.5 text-[11px] font-black">
          <span className={up ? 'dash-kpi-delta-up' : 'dash-kpi-delta-down'}>
            {up ? '\u2191' : '\u2193'} {Math.abs(delta).toFixed(0)}%
          </span>
          {deltaLabel ? <span style={{ color: 'var(--text-muted)' }}>{deltaLabel}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
