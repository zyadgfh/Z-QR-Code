const PREFIX = 'qm-client-session:';

function key(scope: string, id: string) {
  return `${PREFIX}${scope}:${id}`;
}

export function readClientToken(scope: string, id: string): string | null {
  try {
    return sessionStorage.getItem(key(scope, id));
  } catch {
    return null;
  }
}

export function saveClientToken(scope: string, id: string, token: string | null | undefined): void {
  if (!token) return;
  try {
    sessionStorage.setItem(key(scope, id), token);
  } catch {
    // Private browsing/storage restrictions must not break the public menu.
  }
}

export function clearClientToken(scope: string, id: string): void {
  try {
    sessionStorage.removeItem(key(scope, id));
  } catch {
    // Best effort only.
  }
}

/**
 * معرّف عشوائي ثابت للجهاز، لحدود الاستخدام اليومية بس (زي «اسأل المنيو»: 5 أسئلة لكل زبون).
 * من غيره كل زباين الكافيه على نفس الواي فاي هيتحسبوا زبون واحد.
 */
export function deviceId(): string {
  const k = `${PREFIX}device`;
  try {
    const cur = localStorage.getItem(k);
    if (cur) return cur;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const id = 'dev-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(k, id);
    return id;
  } catch {
    return 'dev-anon';
  }
}
