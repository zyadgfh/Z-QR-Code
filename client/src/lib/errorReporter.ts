/**
 * مراسل أخطاء الواجهة (P1) — بلا SDK وبلا DSN في المتصفح.
 *
 * يرسل إلى /api/telemetry/client-error، والخادم هو من يتحدث مع Sentry.
 * التكلفة على الحزمة: ملف صغير يُستورد ديناميكيًا بعد الرسم الأول، فلا يدخل
 * حزمة الإقلاع ولا يقترب من سقف 200KB.
 *
 * ما لا نرسله عمدًا: أي مدخلات نماذج، أي بيانات طلب، أي query string،
 * أي معرّف جلسة — الرسالة والمكدّس والمسار فقط، بعد تنقية الخادم.
 */

const ENDPOINT = '/api/telemetry/client-error';
const MAX_PER_SESSION = 8;
const DEDUPE_MS = 60_000;
const MAX_MESSAGE = 500;
const MAX_STACK = 3000;

type Payload = {
  message: string;
  stack?: string;
  route: string;
  level?: 'error' | 'warning';
};

const seen = new Map<string, number>();
let sent = 0;
let installed = false;

const IGNORED = [
  // انقطاع شبكة طبيعي أو إلغاء طلب عند التنقل — ضجيج بلا قيمة
  /AbortError/i,
  /Failed to fetch/i,
  /Load failed/i,
  /NetworkError when attempting to fetch/i,
  // إضافات المتصفح (تُرمى من ملحقات المستخدم لا من موقعنا)
  /chrome-extension:|moz-extension:|safari-extension:/i,
  // خطأ تحميل حزمة بعد نشرة جديدة: المتصفح يحمّل نسخة قديمة، إعادة تحميل تحلّه
  /ChunkLoadError|Loading chunk \d+ failed|Importing a module script failed/i,
  /ResizeObserver loop/i,
];

function shouldIgnore(message: string): boolean {
  return !message || IGNORED.some((re) => re.test(message));
}

function routeOf(): string {
  // المسار فقط: لا query ولا hash (قد يحمل كود جلسة أو رقم ترابيزة)
  return String(window.location.pathname || '/').slice(0, 200);
}

function dedupeKey(message: string): string {
  return `${routeOf()}|${message.slice(0, 120)}`;
}

function canSend(): boolean {
  if (sent >= MAX_PER_SESSION) return false;
  return true;
}

function report(payload: Payload): void {
  if (shouldIgnore(payload.message)) return;
  if (!canSend()) return;

  const key = dedupeKey(payload.message);
  const now = Date.now();
  const last = seen.get(key) || 0;
  if (now - last < DEDUPE_MS) return;
  seen.set(key, now);
  sent += 1;

  const body = JSON.stringify({
    message: payload.message.slice(0, MAX_MESSAGE),
    stack: (payload.stack || '').slice(0, MAX_STACK),
    route: payload.route,
    level: payload.level || 'error',
  });

  try {
    void fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true, // ينجح حتى لو غادر المستخدم الصفحة
      credentials: 'omit',
    }).catch(() => undefined);
  } catch {
    /* القياس لا يكسر الواجهة أبدًا */
  }
}

/** تركيب المستمعين — يُستدعى مرة واحدة من main.tsx */
export function installErrorReporter(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (event) => {
    const err = event.error as Error | undefined;
    report({
      message: String(err?.message || event.message || 'Script error'),
      stack: String(err?.stack || ''),
      route: routeOf(),
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string; stack?: string } | string;
    const message = typeof reason === 'string' ? reason : String(reason?.message || 'Unhandled rejection');
    report({
      message,
      stack: typeof reason === 'string' ? '' : String(reason?.stack || ''),
      route: routeOf(),
    });
  });
}

/** للاختبارات: تصفير الحالة الداخلية */
export function __resetErrorReporter(): void {
  seen.clear();
  sent = 0;
  installed = false;
}

export { shouldIgnore, routeOf, ENDPOINT, MAX_PER_SESSION };
