/**
 * Tracks recently completed MCP OAuth authorization requests on this browser/PWA so
 * background-resumed or OS-reloaded `/oauth/consent?request=...` tabs return cleanly to jelly.
 */

export const OAUTH_COMPLETED_KEY = 'jelly_oauth_completed_requests';
const MAX_COMPLETED_IDS = 10;

function getDefaultStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined;
  } catch {
    return undefined;
  }
}

function readCompletedIds(storage: Storage | undefined): string[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(OAUTH_COMPLETED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}

export function markOAuthRequestCompleted(requestId: string, storage = getDefaultStorage()): void {
  const clean = requestId.trim();
  if (!clean || !storage) return;
  try {
    const existing = readCompletedIds(storage).filter((id) => id !== clean);
    const next = [...existing, clean].slice(-MAX_COMPLETED_IDS);
    storage.setItem(OAUTH_COMPLETED_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage failures (e.g. private browsing / quota)
  }
}

export function isOAuthRequestCompleted(requestId: string, storage = getDefaultStorage()): boolean {
  const clean = requestId.trim();
  if (!clean || !storage) return false;
  return readCompletedIds(storage).includes(clean);
}

export function shouldOpenConsentPage(
  loc: Pick<Location, 'pathname' | 'search'>,
  storage = getDefaultStorage()
): boolean {
  if (loc.pathname !== '/oauth/consent') return false;
  const requestId = new URLSearchParams(loc.search).get('request') || '';
  if (requestId && isOAuthRequestCompleted(requestId, storage)) {
    return false;
  }
  return true;
}
