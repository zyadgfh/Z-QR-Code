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
