import { logoutSettled, useAuth } from '../stores/auth';

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) || '';

export class ApiError extends Error {
  status: number;
  code: string;
  /** تفاصيل الخادم: دعوة ترقية (FEATURE_LOCKED / PLAN_LIMIT / SUBSCRIPTION_INACTIVE) وغيره */
  details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** هل الخطأ دعوة ترقية؟ الواجهة بترسمه كلوحة ترقية مش كخطأ أحمر */
export function isUpgradeError(err: unknown): err is ApiError {
  return err instanceof ApiError && Boolean(err.details && (err.details as { upgrade?: boolean }).upgrade);
}

export async function api<T = unknown>(
  path: string,
  {
    method = 'GET',
    body,
    clientToken,
    headers: extraHeaders,
    cache,
  }: { method?: string; body?: unknown; clientToken?: string | null; headers?: Record<string, string>; cache?: RequestCache } = {}
): Promise<T> {
  const { session } = useAuth.getState();
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      cache,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...authHeaders(),
        ...(clientToken ? { 'x-client-session': clientToken } : {}),
        ...(extraHeaders || {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    // the browser's own text here is English ("Failed to fetch")
    throw new ApiError(0, 'NETWORK', 'النت فاصل أو ضعيف. اتأكد من الاتصال وجرب تاني');
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    /* لا يوجد JSON */
  }
  if (!res.ok) {
    const err = json?.error || {};
    if (res.status === 401 && session) useAuth.getState().logout();
    // errors from the hosting layer (not our API) come back without our JSON shape
    const fallback =
      res.status === 413 ? 'الملف أو البيانات أكبر من المسموح. صغّر الصورة وجرب تاني'
      : res.status === 429 ? 'محاولات كتير ورا بعض. استنى دقيقة وجرب تاني'
      : res.status === 504 || res.status === 502 || res.status === 503 ? 'السيرفر اتأخر في الرد. جرب تاني بعد شوية'
      : 'حصلت مشكلة غير متوقعة. جرب تاني';
    throw new ApiError(res.status, err.code || 'ERROR', err.message || fallback, err.details);
  }
  return json as T;
}

/**
 * خطوات الدخول (كلمة المرور، 2FA، أول أدمن): بتطلب من الخادم يحط الجلسة في كوكي HttpOnly
 * بدل ما يرجّع التوكن للصفحة. mfaToken = توكن الخطوة التانية المؤقت (5 دقائق).
 */
export async function authPost(path: string, body: unknown, mfaToken?: string | null) {
  await logoutSettled();
  const res = await fetch(BASE + path, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      'x-session-mode': 'cookie',
      ...(mfaToken ? { authorization: `Bearer ${mfaToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error?.message || 'خطأ');
  return json;
}

/**
 * هيدرات الطلبات اليدوية (fetch خارج api): المحل المختار، وتوكن الدعم لو التاب ده جلسة دعم.
 * جلسة اللوحة العادية في الكوكي، فالطلب لازم معاه credentials: 'include'.
 */
export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const { impToken, shopId } = useAuth.getState();
  return {
    ...(impToken ? { authorization: `Bearer ${impToken}` } : {}),
    // عزل المستأجرين: المحل المختار بيتبعت مع كل طلب، والخادم يرفض لو مش واضح
    ...(shopId ? { 'x-shop-id': shopId } : {}),
    ...(extra || {}),
  };
}

export const API_BASE = BASE;
