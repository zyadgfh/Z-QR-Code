import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { dashT, fmtDate } from '../lib/i18n';
import { useDashLang } from '../stores/dashlang';
import { AnimIcon, Card, CardHead, EmptyState, Err, Skeleton, type AnimIconName } from './ui';

type Entry = { id: string; email: string | null; role: string | null; action: string; detail: string; created_at: number };

const ICONS: Record<string, AnimIconName> = {
  'settings.update': 'settings',
  'staff.create': 'user-plus',
  'staff.delete': 'trash',
  'staff.perms': 'key',
  'item.create': 'utensils',
  'item.update': 'pencil',
  'item.delete': 'trash',
  'discount.create': 'tag',
  'branch.create': 'building',
  'branch.update': 'building',
  'branch.delete': 'trash',
  'shop.mark_paid': 'credit-card',
  'shop.lock': 'lock',
  'shop.unlock': 'unlock',
  'shop.archive': 'archive',
  'shop.restore': 'restore',
};

/** أسماء الإجراءات بلغة الواجهة — الكود الخام لا يظهر للمستخدم */
const ACTION_LABELS: Record<string, { ar: string; en: string }> = {
  'settings.update': { ar: 'تعديل الإعدادات', en: 'Settings updated' },
  'staff.create': { ar: 'إضافة موظف', en: 'Staff added' },
  'staff.update': { ar: 'تعديل موظف', en: 'Staff updated' },
  'staff.delete': { ar: 'حذف موظف', en: 'Staff removed' },
  'staff.perms': { ar: 'تعديل صلاحيات موظف', en: 'Staff permissions changed' },
  'staff.password_reset': { ar: 'إعادة تعيين كلمة سر موظف', en: 'Staff password reset' },
  'item.create': { ar: 'إضافة صنف', en: 'Item added' },
  'item.update': { ar: 'تعديل صنف', en: 'Item updated' },
  'item.delete': { ar: 'حذف صنف', en: 'Item deleted' },
  'item.image_ai': { ar: 'توليد صورة صنف', en: 'Item image generated' },
  'discount.create': { ar: 'إنشاء خصم', en: 'Discount created' },
  'branch.create': { ar: 'إضافة فرع', en: 'Branch added' },
  'branch.update': { ar: 'تعديل فرع', en: 'Branch updated' },
  'branch.delete': { ar: 'حذف فرع', en: 'Branch deleted' },
  'session.close': { ar: 'إقفال حساب طاولة', en: 'Table bill closed' },
  'order.cancel': { ar: 'إلغاء أوردر', en: 'Order cancelled' },
  'order.pos_create': { ar: 'أوردر من الكاشير', en: 'Order created at counter' },
  'order.call_pickup': { ar: 'طلب استلام أوردر', en: 'Order pickup called' },
  'waiter.acknowledge': { ar: 'استلام نداء الويتر', en: 'Waiter call acknowledged' },
  'waiter.complete': { ar: 'إنهاء نداء الويتر', en: 'Waiter call completed' },
  'staff_alert.create': { ar: 'تنبيه للموظفين', en: 'Staff alert sent' },
  'staff_alert.resolve': { ar: 'إغلاق تنبيه موظفين', en: 'Staff alert closed' },
  'chat.close': { ar: 'إغلاق محادثة الدعم', en: 'Support chat closed' },
  'domain.set': { ar: 'ربط دومين', en: 'Domain connected' },
  'domain.verify': { ar: 'التحقق من الدومين', en: 'Domain verified' },
  'shop.mark_paid': { ar: 'تسجيل دفع الاشتراك', en: 'Subscription marked paid' },
  'shop.lock': { ar: 'إيقاف المحل', en: 'Shop locked' },
  'shop.unlock': { ar: 'تشغيل المحل', en: 'Shop unlocked' },
  'shop.archive': { ar: 'أرشفة المحل', en: 'Shop archived' },
  'shop.restore': { ar: 'استعادة المحل', en: 'Shop restored' },
};

const ROLE_LABELS: Record<string, { ar: string; en: string }> = {
  owner: { ar: 'المالك', en: 'Owner' },
  manager: { ar: 'مدير', en: 'Manager' },
  cashier: { ar: 'كاشير', en: 'Cashier' },
  kitchen: { ar: 'مطبخ', en: 'Kitchen' },
  waiter: { ar: 'ويتر', en: 'Waiter' },
  staff: { ar: 'موظف', en: 'Staff' },
  admin: { ar: 'إدارة المنصة', en: 'Platform admin' },
};

const ID_ONLY = /^(?:[a-z]{2,6}_)?[A-Za-z0-9-]*[0-9][A-Za-z0-9-]*$/;

/** التفاصيل تُعرض فقط لو كانت مفهومة — المعرّفات الداخلية (user_…, cs_…) تُخفى */
function cleanDetail(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return '';
  if (/^[a-z]{2,6}_[A-Za-z0-9-]{4,}$/i.test(s)) return '';
  const m = s.match(/^([A-Za-z0-9_-]{6,}):\s*(.+)$/);
  if (m) {
    const rest = m[2].trim();
    if (!rest || /^[a-z]{2,6}_[A-Za-z0-9-]{4,}$/i.test(rest) || ID_ONLY.test(rest)) return '';
    return rest;
  }
  return s;
}

/** سجل التدقيق (D8) — من فعل ماذا على هذا المحل؛ البيانات من الخادم حصرًا */
export default function AuditCard() {
  const { lang } = useDashLang();
  const t = dashT(lang);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Entry[]>('/api/shop/audit')
      .then((rows) => setEntries(rows.slice(0, 15)))
      .catch((e) => setError(e.message));
  }, []);

  return (
    <Card data-card>
      <CardHead icon="scroll" title={t('auditTitle')} desc={t('auditDesc')} />
      {error && <Err error={error} />}
      {!entries && !error && (
        <div className="space-y-2">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-2/3" />
        </div>
      )}
      {entries && entries.length === 0 && <EmptyState icon="scroll" title={t('auditEmpty')} />}
      {entries && entries.length > 0 && (
        <ul className="space-y-1.5">
          {entries.map((e) => (
            <li key={e.id} data-card className="flex items-center gap-2.5 rounded-2xl bg-[#f5f5f7] px-3 py-2">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-white text-stone-600 shadow-2xs dark:bg-stone-800 dark:text-stone-300">
                <AnimIcon name={ICONS[e.action] || 'scroll'} size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-extrabold text-stone-700">
                  {e.email || ROLE_LABELS[e.role || '']?.[lang] || '—'}
                  {' · '}
                  {ACTION_LABELS[e.action]?.[lang] || e.action.replace(/[._]/g, ' ')}
                </p>
                {cleanDetail(e.detail) && (
                  <p className="truncate text-[11px] font-bold text-stone-400" dir="auto">{cleanDetail(e.detail)}</p>
                )}
              </div>
              <span className="shrink-0 text-[10px] font-bold text-stone-400">{fmtDate(lang, e.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
