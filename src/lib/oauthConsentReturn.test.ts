import { describe, expect, it } from 'vitest';
import {
  OAUTH_COMPLETED_KEY,
  isOAuthRequestCompleted,
  markOAuthRequestCompleted,
  shouldOpenConsentPage,
} from './oauthConsentReturn';

function makeMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe('oauthConsentReturn', () => {
  it('opens consent page only on /oauth/consent for uncompleted requests', () => {
    const storage = makeMemoryStorage();
    expect(shouldOpenConsentPage({ pathname: '/', search: '' }, storage)).toBe(false);
    expect(shouldOpenConsentPage({ pathname: '/l/abc', search: '?request=req_1' }, storage)).toBe(false);
    expect(shouldOpenConsentPage({ pathname: '/oauth/consent', search: '?request=req_1' }, storage)).toBe(true);
    expect(shouldOpenConsentPage({ pathname: '/oauth/consent', search: '' }, storage)).toBe(true);
  });

  it('skips consent page once a request has been marked completed', () => {
    const storage = makeMemoryStorage();
    markOAuthRequestCompleted('req_1', storage);
    expect(isOAuthRequestCompleted('req_1', storage)).toBe(true);
    expect(shouldOpenConsentPage({ pathname: '/oauth/consent', search: '?request=req_1' }, storage)).toBe(false);
    // A brand-new request still opens consent
    expect(shouldOpenConsentPage({ pathname: '/oauth/consent', search: '?request=req_2' }, storage)).toBe(true);
  });

  it('bounds stored request IDs to the 10 most recent entries', () => {
    const storage = makeMemoryStorage();
    for (let i = 1; i <= 12; i++) {
      markOAuthRequestCompleted(`req_${i}`, storage);
    }
    const stored = JSON.parse(storage.getItem(OAUTH_COMPLETED_KEY) || '[]');
    expect(stored).toHaveLength(10);
    expect(isOAuthRequestCompleted('req_1', storage)).toBe(false);
    expect(isOAuthRequestCompleted('req_2', storage)).toBe(false);
    expect(isOAuthRequestCompleted('req_3', storage)).toBe(true);
    expect(isOAuthRequestCompleted('req_12', storage)).toBe(true);
  });

  it('handles malformed storage JSON and throwing storage gracefully', () => {
    const badStorage = makeMemoryStorage();
    badStorage.setItem(OAUTH_COMPLETED_KEY, '{broken');
    expect(shouldOpenConsentPage({ pathname: '/oauth/consent', search: '?request=req_1' }, badStorage)).toBe(true);
    markOAuthRequestCompleted('req_1', badStorage);
    expect(isOAuthRequestCompleted('req_1', badStorage)).toBe(true);

    const throwingStorage: Storage = {
      get length() {
        return 0;
      },
      clear() {},
      getItem() {
        throw new Error('blocked');
      },
      key() {
        return null;
      },
      removeItem() {},
      setItem() {
        throw new Error('quota');
      },
    };
    expect(() => markOAuthRequestCompleted('req_x', throwingStorage)).not.toThrow();
    expect(shouldOpenConsentPage({ pathname: '/oauth/consent', search: '?request=req_x' }, throwingStorage)).toBe(true);
  });
});
