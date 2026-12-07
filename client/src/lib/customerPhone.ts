/**
 * رقم الزبون المحفوظ على الجهاز (شاشة الترحيب عند مسح QR):
 * - qm-cust-phone            : الرقم (عام لكل المحلات لأن هوية Telegram/Authenticator عامة)
 * - qm-cust-welcome:<slug>   : 'done' بعد التسجيل وتفعيل الحماية، أو 'later' إن أجّل الزبون الحماية
 *   ('later' يعيد تذكيره بخطوة الحماية في الزيارة التالية — مرة واحدة لكل جلسة)
 */
const PHONE_KEY = 'qm-cust-phone';
const NAME_KEY = 'qm-cust-name';
const welcomeKey = (slug: string) => `qm-cust-welcome:${slug}`;
const nagKey = (slug: string) => `qm-cust-welcome-nag:${slug}`;

export type WelcomeState = 'new' | 'later' | 'done';

function safeGet(store: Storage, key: string): string | null {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}
function safeSet(store: Storage, key: string, value: string) {
  try {
    store.setItem(key, value);
  } catch {
    /* وضع التصفح الخاص: نتجاهل */
  }
}

export function readCustomerPhone(): string {
  return safeGet(localStorage, PHONE_KEY) || '';
}

export function saveCustomerPhone(phone: string) {
  const clean = phone.trim();
  if (clean) safeSet(localStorage, PHONE_KEY, clean);
}

export function readCustomerName(): string {
  return safeGet(localStorage, NAME_KEY) || '';
}

export function saveCustomerName(name: string) {
  const clean = name.trim().slice(0, 40);
  if (clean) safeSet(localStorage, NAME_KEY, clean);
}

export function readWelcomeState(slug: string): WelcomeState {
  const v = safeGet(localStorage, welcomeKey(slug));
  return v === 'done' || v === 'later' ? v : 'new';
}

export function saveWelcomeState(slug: string, state: Exclude<WelcomeState, 'new'>) {
  safeSet(localStorage, welcomeKey(slug), state);
  if (state === 'later') safeSet(sessionStorage, nagKey(slug), '1');
}

/** هل نعرض شاشة الترحيب الآن؟ جديد ← دائمًا؛ مؤجَّل ← مرة كل جلسة؛ مكتمل ← لا */
export function shouldShowWelcome(slug: string): boolean {
  const st = readWelcomeState(slug);
  if (st === 'new') return true;
  if (st === 'later') return safeGet(sessionStorage, nagKey(slug)) !== '1';
  return false;
}
