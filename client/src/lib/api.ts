import { useAuth } from '../stores/auth';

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
  }: { method?: string; body?: unknown; clientToken?: string | null; headers?: Record<string, string> } = {}
): Promise<T> {
  const token = useAuth.getState().token;
  // عزل المستأجرين: المحل المختار بيتبعت مع كل طلب، والخادم يرفض لو مش واضح
  const shopId = useAuth.getState().shopId;
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(shopId ? { 'x-shop-id': shopId } : {}),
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
    if (res.status === 401 && token) useAuth.getState().logout();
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

/** هيدرات الطلبات اليدوية (fetch خارج api): التوكن + المحل المختار، وإلا الخادم هيرفض */
export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const { token, shopId } = useAuth.getState();
  return {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(shopId ? { 'x-shop-id': shopId } : {}),
    ...(extra || {}),
  };
}

export const API_BASE = BASE;
