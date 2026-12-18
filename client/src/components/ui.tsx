import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { shake } from '../lib/anim';
import { useToasts, Toast } from '../lib/toast';
import {
  AnimIcon,
  AnimatedCheck,
  AnimatedCross,
  AnimatedStar,
  CATEGORY_ICON_CYCLE,
  LivePulseDot,
  SocialBrandIcon,
  isAnimIconName,
  type AnimIconName,
  type SocialPlatform,
} from './anim-icons';
import {
  FluidSheet,
  LiquidSegmented,
  MorphActionBtn,
  OdometerStepper,
  PebbleRating,
  RollingNumber,
  StepTrack,
  StretchSwitch,
  SwipeConfirmTrack,
} from './ui-moments';

export {
  AnimIcon,
  AnimatedCheck,
  AnimatedCross,
  AnimatedStar,
  CATEGORY_ICON_CYCLE,
  FluidSheet,
  LiquidSegmented,
  LivePulseDot,
  MorphActionBtn,
  OdometerStepper,
  PebbleRating,
  RollingNumber,
  SocialBrandIcon,
  StepTrack,
  StretchSwitch,
  SwipeConfirmTrack,
  type AnimIconName,
  type SocialPlatform,
};

/**
 * مكونات الواجهة بأسلوب ميزان: بطاقات بيضاء على رمادي، أزرار كبسولة بلون الثيم،
 * حقول بخلفية رمادي فاتح من غير حدود تقيلة. الحركة عبر GSAP وبتحترم reduced-motion.
 */

export function Btn({
  children,
  variant = 'primary',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' | 'soft' | 'dark' }) {
  const styles: Record<string, string> = {
    primary: 'bg-[var(--tint)] text-[var(--on-tint)] hover:brightness-110 disabled:bg-stone-300 disabled:text-white disabled:hover:brightness-100',
    dark: 'bg-stone-900 text-white hover:bg-black disabled:bg-stone-300 dark:bg-white dark:text-black',
    ghost: 'bg-transparent text-tint hover:bg-[var(--accent-soft)]',
    soft: 'bg-[var(--accent-soft)] text-tint hover:brightness-95',
    danger: 'bg-[#ff3b30] text-white hover:brightness-110 disabled:bg-stone-300',
  };
  return (
    <button
      {...props}
      className={`ease-apple inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition-[transform,background-color,border-color,color,box-shadow,filter] duration-200 active:scale-[0.97] disabled:cursor-not-allowed disabled:active:scale-100 ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full rounded-[12px] border border-transparent bg-[var(--surface-2)] px-3.5 py-2.5 text-[15px] font-medium text-stone-800 outline-none transition-[border-color,box-shadow,background-color] duration-200 placeholder:font-normal placeholder:text-stone-400 focus:border-[var(--tint)] focus:bg-[var(--surface)] focus:ring-4 focus:ring-[var(--accent-soft)] ${props.className || ''}`}
    />
  );
}

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={`ui-select-chevron w-full appearance-none rounded-[12px] border border-transparent bg-[var(--surface-2)] bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2212%22 height=%2212%22 viewBox=%220 0 24 24%22 fill=%22none%22 stroke=%22%2378716c%22 stroke-width=%222.5%22><path d=%22m6 9 6 6 6-6%22/></svg>')] bg-[length:12px] bg-no-repeat ps-3.5 py-2.5 pe-9 text-[15px] font-medium text-stone-800 outline-none transition-[border-color,box-shadow,background-color] duration-200 focus:border-[var(--tint)] focus:bg-[var(--surface)] focus:ring-4 focus:ring-[var(--accent-soft)] ${props.className || ''}`}
    />
  );
}

/** حقل نص متعدد الأسطر بنفس لغة الحقول */
export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full rounded-[12px] border border-transparent bg-[var(--surface-2)] px-3.5 py-2.5 text-[15px] font-medium leading-relaxed text-stone-800 outline-none transition-[border-color,box-shadow,background-color] duration-200 placeholder:font-normal placeholder:text-stone-400 focus:border-[var(--tint)] focus:bg-[var(--surface)] focus:ring-4 focus:ring-[var(--accent-soft)] ${props.className || ''}`}
    />
  );
}

export function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return <label htmlFor={htmlFor} className="mb-1.5 block px-1 text-[13px] font-semibold text-label-3">{children}</label>;
}

export function Field({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  const autoId = React.useId();
  // Only wire htmlFor/id when the child is a form control (or a component
  // forwarding props like Input/Select/Textarea). Div-wrapped children keep
  // the plain label, as before — no id on a non-labelable element.
  const isControl =
    React.isValidElement(children) &&
    (typeof children.type !== 'string' || ['input', 'textarea', 'select'].includes(children.type));
  const existingId = isControl ? (children.props as { id?: string }).id : undefined;
  const fieldId = existingId ?? autoId;
  const labelText = typeof label === 'string' ? label : undefined;
  const existingAria = isControl ? (children.props as { 'aria-label'?: string })['aria-label'] : undefined;
  const child = isControl
    ? React.cloneElement(children as React.ReactElement<{ id?: string; 'aria-label'?: string }>, {
        id: fieldId,
        ...(labelText && !existingAria ? { 'aria-label': labelText } : {}),
      })
    : children;
  return (
    <div>
      <Label htmlFor={isControl ? fieldId : undefined}>{label}</Label>
      {child}
    </div>
  );
}

/** بطاقة آبل موحدة: سطح أبيض بزوايا واسعة وظل ناعم */
export function Card({ children, className = '', ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`group-card p-5 ${className}`}>
      {children}
    </div>
  );
}

/** رأس قسم داخل بطاقة: أيقونة متجهية متحركة + عنوان ووصف */
export function CardHead({
  icon,
  title,
  desc,
  action,
}: {
  icon?: AnimIconName | React.ReactNode;
  title: string;
  desc?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <h3 className="inline-flex items-center gap-2.5 text-[17px] font-bold text-label">
          {icon &&
            (isAnimIconName(icon) ? (
              <span className="row-icon bg-[var(--tint)] text-[var(--on-tint)]">
                <AnimIcon name={icon} size={15} />
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center">{icon}</span>
            ))}
          <span>{title}</span>
        </h3>
        {desc && <p className="mt-0.5 text-[13px] font-medium text-label-3">{desc}</p>}
      </div>
      {action}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const titleId = useId();
  return (
    <FluidSheet
      open={open}
      onClose={onClose}
      ariaLabelledBy={titleId}
      maxWidthClass={wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'}
      roundedClass="rounded-t-[2rem] sm:rounded-[2rem]"
    >
      <div className="mb-4 flex items-center justify-between">
        <h3 id={titleId} className="text-lg font-bold text-label">{title}</h3>
        <button onClick={onClose} className="rounded-full bg-stone-100 p-2 text-stone-500 transition hover:bg-stone-200 active:scale-90" aria-label="close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
      {children}
    </FluidSheet>
  );
}

export function Chip({ color = 'stone', children }: { color?: 'stone' | 'teal' | 'amber' | 'red' | 'green' | 'sky'; children: React.ReactNode }) {
  const styles: Record<string, string> = {
    stone: 'bg-stone-100 text-stone-600',
    teal: 'bg-[var(--accent-soft)] text-tint',
    amber: 'bg-amber-50 text-amber-800',
    red: 'bg-red-50 text-red-700',
    green: 'bg-green-50 text-green-800',
    sky: 'bg-sky-50 text-sky-800',
  };
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${styles[color]}`}>{children}</span>;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-stone-400">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-stone-200 border-t-[var(--tint)]" />
      {label && <span className="text-sm font-bold">{label}</span>}
    </div>
  );
}

export function StatusChip({ status, t }: { status: 'trial' | 'active' | 'grace' | 'suspended' | 'locked'; t: (k: any) => string }) {
  if (status === 'trial') return <Chip color="amber">{t('statusTrial')}</Chip>;
  if (status === 'active') return <Chip color="green">{t('statusActive')}</Chip>;
  if (status === 'grace') return <Chip color="amber">{t('statusGrace')}</Chip>;
  return <Chip color="red">{t('statusLocked')}</Chip>;
}

export function Err({ error }: { error: unknown }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const m = error instanceof Error ? error.message : String(error);
    setMsg(m);
    const mm = m ? shake(ref.current) : null;
    return () => mm?.revert();
  }, [error]);
  if (!msg) return null;
  return <div ref={ref} role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm font-bold text-red-700">{msg}</div>;
}

export function Ok({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="inline-flex items-center gap-2 rounded-2xl bg-green-50 px-3.5 py-2.5 text-sm font-bold text-green-700 dark:bg-emerald-500/15 dark:text-emerald-300">
      <AnimatedCheck variant="badge" tone="emerald" size={18} />
      {children}
    </div>
  );
}

// ================= مكونات نظام التصميم المضافة (D7) =================

/** مفتاح تبديل بنمط iOS + UI Moments StretchToggle — تمدد مطاطي ناعم ودعم RTL/LTR كامل */
export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return <StretchSwitch checked={checked} onChange={onChange} disabled={disabled} label={label} />;
}

/** منتقي مقاطع بنمط macOS + مؤشر كبسولة زجاجية منزلقة — للمظهر: فاتح/داكن/النظام */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: React.ReactNode; title?: string }[]; onChange: (v: T) => void }) {
  return <LiquidSegmented value={value} options={options} onChange={onChange} />;
}

/** حالة فراغ بهيكل واضح وأيقونة متجهية نابضة */
export function EmptyState({ icon, title, desc }: { icon: AnimIconName | React.ReactNode; title: string; desc?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
      {isAnimIconName(icon) ? (
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-400 dark:bg-stone-800 dark:text-stone-500">
          <AnimIcon name={icon} size={22} />
        </span>
      ) : (
        <span className="inline-flex items-center justify-center opacity-75">{icon}</span>
      )}
      <p className="text-[15px] font-semibold text-label-2">{title}</p>
      {desc && <p className="max-w-xs text-[13px] font-medium text-label-3">{desc}</p>}
    </div>
  );
}

/** هيكل تحميل ناعم — بديل الـSpinners المحيطية */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-2xl bg-stone-200/80 ${className}`} />;
}

const ToastItem = React.forwardRef<HTMLDivElement, { item: Toast; onDismiss: (id: number) => void }>(function ToastItem(
  { item, onDismiss },
  ref
) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      ref={ref}
      layout
      role="status"
      aria-live="polite"
      drag={reduced ? false : 'y'}
      dragConstraints={{ top: -80, bottom: 0 }}
      dragElastic={0.2}
      onDragEnd={(_, info) => {
        if (info.offset.y < -28 || info.velocity.y < -260) onDismiss(item.id);
      }}
      onClick={() => onDismiss(item.id)}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.96 }}
      transition={reduced ? { duration: 0.12 } : { type: 'spring', bounce: 0.08, duration: 0.3 }}
      className={`pointer-events-auto flex w-full cursor-pointer items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-extrabold shadow-apple backdrop-blur ${
        item.kind === 'error' ? 'bg-red-600/95 text-white' : item.kind === 'info' ? 'bg-stone-800/95 text-white' : 'bg-teal-700/95 text-white'
      }`}
      dir="auto"
    >
      <span>
        {item.kind === 'error' ? (
          <AnimIcon name="warning" size={17} />
        ) : item.kind === 'info' ? (
          <AnimIcon name="info" size={17} />
        ) : (
          <AnimatedCheck variant="badge" tone="white" size={19} />
        )}
      </span>
      <span className="min-w-0 flex-1">{item.msg}</span>
    </motion.div>
  );
});

/** حاوية الإشعارات الفورية — تطبق popLayout من choreograph وسحب للأعلى للإغلاق على نفس محور الدخول */
export function Toaster() {
  const items = useToasts((s) => s.items);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[80] mx-auto flex max-w-md flex-col items-center gap-2 px-4">
      <AnimatePresence mode="popLayout">
        {items.map((t) => (
          <ToastItem key={t.id} item={t} onDismiss={dismiss} />
        ))}
      </AnimatePresence>
    </div>
  );
}


// ================= DataTable — جدول متقدم (D8) =================
// بحث/فرز/ترقيم/إظهار أعمدة — لغة آبل وRTL صحيح. البيانات تُمرر من الخادم كما هي.

export type Col<T> = {
  key: string;
  label: string;
  render: (row: T) => React.ReactNode;
  sortVal?: (row: T) => string | number;
  defaultHidden?: boolean;
  className?: string;
};

export function DataTable<T extends { id: string }>({
  rows,
  cols,
  pageSize = 10,
  emptyText,
  toolbar,
}: {
  rows: T[];
  cols: Col<T>[];
  pageSize?: number;
  emptyText: string;
  toolbar?: React.ReactNode;
}) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [dir, setDir] = useState<1 | -1>(1);
  const [page, setPage] = useState(0);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(cols.filter((c) => c.defaultHidden).map((c) => c.key)));
  const [colsOpen, setColsOpen] = useState(false);

  const visible = cols.filter((c) => !hidden.has(c.key));
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sortKey);
    if (!col || !col.sortVal) return rows;
    return [...rows].sort((a, b) => {
      const va = col.sortVal!(a);
      const vb = col.sortVal!(b);
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return 0;
    });
  }, [rows, sortKey, dir]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const slice = sorted.slice(cur * pageSize, cur * pageSize + pageSize);

  const toggleSort = (key: string) => {
    if (sortKey === key) setDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(key);
      setDir(1);
    }
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {toolbar}
        <div className="relative ms-auto">
          <button
            onClick={() => setColsOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 px-2.5 py-1.5 text-xs font-extrabold text-stone-500 transition hover:bg-stone-100"
          >
            <AnimIcon name="sliders" size={13} />
            <span>{cols.length - hidden.size}/{cols.length}</span>
          </button>
          {colsOpen && (
            <div className="absolute end-0 z-20 mt-1 w-44 rounded-2xl bg-white p-2 shadow-apple">
              {cols.map((c) => (
                <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-xs font-bold text-stone-600 hover:bg-stone-100">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-[var(--tint)]"
                    checked={!hidden.has(c.key)}
                    onChange={() =>
                      setHidden((h) => {
                        const n = new Set(h);
                        if (n.has(c.key)) n.delete(c.key);
                        else if (visible.length > 1) n.add(c.key);
                        return n;
                      })
                    }
                  />
                  {c.label}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {slice.length === 0 ? (
        <EmptyState icon="inbox" title={emptyText} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-xs text-stone-400">
                {visible.map((c) => (
                  <th key={c.key} className={`p-2 text-start ${c.className || ''}`}>
                    {c.sortVal ? (
                      <button onClick={() => toggleSort(c.key)} className="inline-flex items-center gap-1 font-extrabold transition hover:text-stone-600">
                        <span>{c.label}</span>
                        <span className="inline-flex items-center opacity-75">
                          {sortKey === c.key ? (
                            <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              {dir === 1 ? <path d="M2.5 7.5 6 4l3.5 3.5" /> : <path d="M2.5 4.5 6 8l3.5-3.5" />}
                            </svg>
                          ) : (
                            <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="opacity-50">
                              <path d="M3.5 4.5 6 2l2.5 2.5M3.5 7.5 6 10l2.5-2.5" />
                            </svg>
                          )}
                        </span>
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {slice.map((row) => (
                <tr key={row.id} data-card className="border-t border-stone-100 transition hover:bg-stone-50">
                  {visible.map((c) => (
                    <td key={c.key} className={`p-2 align-middle ${c.className || ''}`}>
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sorted.length > pageSize && (
        <div className="mt-3 flex items-center justify-center gap-3 text-xs font-extrabold text-stone-500">
          <button
            onClick={() => setPage(Math.max(0, cur - 1))}
            disabled={cur === 0}
            className="rounded-xl border border-stone-300 px-3 py-1.5 transition hover:bg-stone-100 disabled:opacity-40"
          >
            ‹
          </button>
          <span dir="ltr">
            {cur + 1} / {pages} · {sorted.length}
          </span>
          <button
            onClick={() => setPage(Math.min(pages - 1, cur + 1))}
            disabled={cur >= pages - 1}
            className="rounded-xl border border-stone-300 px-3 py-1.5 transition hover:bg-stone-100 disabled:opacity-40"
          >
            ›
          </button>
        </div>
      )}
    </div>
  );
}
