/** تنبيه صوتي موحد عبر Web Audio — بدون ملفات صوتية. يفتح تلقائيًا مع أول تفاعل للمستخدم. */
let ctx: AudioContext | null = null;
let lastBeepAt = 0;
let listenersBound = false;

const SOUND_KEY = 'qm-sound';

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? '1' : '0');
    window.dispatchEvent(new CustomEvent('qm-sound-changed', { detail: on }));
  } catch {
    /* التخزين غير متاح */
  }
  if (on) {
    ensureAudio();
  }
}

export function ensureAudio() {
  try {
    if (!ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  } catch {
    /* المتصفح لا يدعم */
  }
  return ctx;
}

function tone(c: AudioContext, freq: number, at: number, dur = 0.28) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.connect(g);
  g.connect(c.destination);
  o.type = 'sine';
  o.frequency.value = freq;
  const t = c.currentTime + at;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function playDoubleTone(c: AudioContext) {
  const now = Date.now();
  if (now - lastBeepAt < 650) return;
  lastBeepAt = now;
  tone(c, 920, 0);
  tone(c, 1240, 0.4);
}

/** صفير مزدوج مميز للتنبيهات الفورية */
export function alertBeep() {
  const c = ensureAudio();
  if (!c) return;
  if (c.state === 'running') {
    playDoubleTone(c);
    return;
  }
  if (c.state === 'suspended') {
    c.resume()
      .then(() => {
        if (c.state === 'running') playDoubleTone(c);
      })
      .catch(() => {});
  }
}

/** تشغيل صوت التنبيه مع احترام زر كتم/تفعيل الصوت */
export function playAlertIfEnabled() {
  if (!isSoundEnabled()) return;
  alertBeep();
}

function bindGlobalUnlock() {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;
  const unlock = () => {
    const c = ensureAudio();
    if (c && c.state === 'running') {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchstart', unlock);
    }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'qm-push-sound') {
        playAlertIfEnabled();
      }
    });
  }
}

bindGlobalUnlock();
