import { useEffect, useRef, useState } from 'react';
import { API_BASE, authHeaders } from './api';
import { useAuth } from '../stores/auth';

/**
 * إشارة التغيير اللحظية (قرار التكلفة، البند 5).
 *
 * السيرفر بيغيّر رقم في مستند صغير `signals/<hmac>` مع كل تغيير (طلب، نداء ويتر، شات، تنبيه).
 * المتصفح بيسمع للمستند ده مباشرة من Firestore، ومايطلبش البيانات من الـ API إلا لما الرقم يتغير.
 * مكتبة Firebase بتتحمّل عند الحاجة بس، فمش داخلة في الحزمة الأولى.
 *
 * لو الإشارة مش متاحة (الإعداد ناقص، أو القواعد مش منشورة، أو الشبكة قافلة Firestore) live بتفضل false
 * والصفحة بترجع للاستطلاع العادي. فمفيش حاجة بتبوظ.
 */

type RealtimeConfig = {
  enabled: boolean;
  project_id?: string;
  database_id?: string;
  collection?: string;
  api_key?: string | null;
};

type Watcher = (id: string, onChange: () => void, onState: (live: boolean) => void) => () => void;

let watcherPromise: Promise<Watcher | null> | null = null;

async function loadWatcher(): Promise<Watcher | null> {
  try {
    const res = await fetch(`${API_BASE}/api/public/realtime-config`);
    if (!res.ok) return null;
    const cfg = (await res.json()) as RealtimeConfig;
    if (!cfg.enabled || !cfg.project_id || !cfg.collection) return null;
    const [{ initializeApp, getApps }, fs] = await Promise.all([import('firebase/app'), import('firebase/firestore')]);
    const name = 'zqr-signals';
    const app =
      getApps().find((a) => a.name === name) ||
      initializeApp({ projectId: cfg.project_id, ...(cfg.api_key ? { apiKey: cfg.api_key } : {}) }, name);
    const db =
      cfg.database_id && cfg.database_id !== '(default)' ? fs.getFirestore(app, cfg.database_id) : fs.getFirestore(app);
    const collection = cfg.collection;
    return (id, onChange, onState) => {
      let first = true;
      return fs.onSnapshot(
        fs.doc(db, collection, id),
        () => {
          onState(true);
          // أول لقطة هي الحالة الحالية: الصفحة حمّلت بياناتها بالفعل
          if (first) {
            first = false;
            return;
          }
          onChange();
        },
        () => onState(false)
      );
    };
  } catch {
    return null;
  }
}

function getWatcher() {
  if (!watcherPromise) watcherPromise = loadWatcher();
  return watcherPromise;
}

/** فاصل الاستطلاع: بطيء (احتياطي) والإشارة شغالة، والعادي لو مش شغالة */
export const SAFETY_POLL_MS = 30000;
export const pollMs = (live: boolean, normalMs: number) => (live ? SAFETY_POLL_MS : normalMs);

/**
 * يسمع لإشارة بمعرّفها وينادي onChange مع كل تغيير. بيرجّع live = true لما الاستماع شغال فعلًا.
 * id = null يعني لسه مفيش إشارة (مثلًا قبل أول رد من الـ API).
 */
export function useSignal(id: string | null | undefined, onChange: () => void): boolean {
  const [live, setLive] = useState(false);
  const cb = useRef(onChange);
  cb.current = onChange;

  useEffect(() => {
    if (!id) {
      setLive(false);
      return;
    }
    let stop: (() => void) | null = null;
    let cancelled = false;
    // تجميع التغييرات المتلاحقة في طلب واحد
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (!cancelled) cb.current();
      }, 150);
    };
    void getWatcher().then((watch) => {
      if (cancelled || !watch) return;
      stop = watch(id, fire, (v) => {
        if (!cancelled) setLive(v);
      });
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stop?.();
      setLive(false);
    };
  }, [id]);

  return live;
}

export type ShopSignalKind = 'orders' | 'alerts' | 'waiter' | 'chat' | 'floor';
type ShopSignals = Partial<Record<ShopSignalKind, string>>;

let shopSignal: { session: string; ids: Promise<ShopSignals | null> } | null = null;

function shopSignalIds(session: string): Promise<ShopSignals | null> {
  if (shopSignal && shopSignal.session === session) return shopSignal.ids;
  const ids = fetch(`${API_BASE}/api/shop/realtime`, { credentials: 'include', headers: authHeaders() })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { signals?: ShopSignals } | null) => (j && j.signals) || null)
    .catch(() => null);
  shopSignal = { session, ids };
  // فشل مؤقت: نسمح بمحاولة تانية في المرة الجاية
  void ids.then((v) => {
    if (!v && shopSignal && shopSignal.ids === ids) shopSignal = null;
  });
  return ids;
}

/** إشارة من إشارات الكافيه للوحة (الطلبات، التنبيهات، نداء الويتر، الشات) */
export function useShopSignal(kind: ShopSignalKind, onChange: () => void): boolean {
  const session = useAuth((s) => s.session);
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!session) {
      setId(null);
      return;
    }
    let cancelled = false;
    void shopSignalIds(session).then((v) => {
      if (!cancelled) setId((v && v[kind]) || null);
    });
    return () => {
      cancelled = true;
    };
  }, [session, kind]);
  return useSignal(id, onChange);
}

/** نسخة ref من live عشان دوال الاستطلاع تقرا القيمة الحالية من غير ما تتعاد */
export function useLiveRef(live: boolean, onChange?: () => void) {
  const ref = useRef(live);
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (ref.current !== live) {
      ref.current = live;
      cb.current?.();
    }
  }, [live]);
  return ref;
}
