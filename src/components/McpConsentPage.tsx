import React, { useEffect, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { Check, Eye, Lock, Pencil, ShieldCheck } from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { readLocalSettings } from '../lib/localSettings';
import { markOAuthRequestCompleted } from '../lib/oauthConsentReturn';
import { JellyBeanIcon } from './JellyBeanIcon';

interface AuthRequestDetails {
  clientName: string;
  clientId: string;
  redirectHost: string;
  requestedScopes: string[];
  expiresAt: number;
}

interface McpConsentPageProps {
  onReturnToApp?: () => void;
}

export const McpConsentPage: React.FC<McpConsentPageProps> = ({ onReturnToApp }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [requestInfo, setRequestInfo] = useState<AuthRequestDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [allowWrite, setAllowWrite] = useState(true);
  const [submitting, setSubmitting] = useState<'allow' | 'deny' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const handedOffRef = useRef(false);
  const leftAfterHandoffRef = useRef(false);
  const returnedRef = useRef(false);
  const onReturnToAppRef = useRef(onReturnToApp);
  onReturnToAppRef.current = onReturnToApp;

  const requestId = new URLSearchParams(window.location.search).get('request') || '';

  useEffect(() => {
    const { darkMode } = readLocalSettings();
    const isDark =
      typeof darkMode === 'boolean' ? darkMode : window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.classList.toggle('dark', isDark);
  }, []);

  useEffect(() => {
    void getRedirectResult(auth).catch(() => undefined);
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    const returnIfResumed = () => {
      if (!handedOffRef.current || !leftAfterHandoffRef.current || returnedRef.current) return;
      returnedRef.current = true;
      if (onReturnToAppRef.current) {
        onReturnToAppRef.current();
      } else {
        window.location.replace('/');
      }
    };

    const markLeft = () => {
      if (handedOffRef.current) leftAfterHandoffRef.current = true;
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        markLeft();
      } else if (document.visibilityState === 'visible') {
        returnIfResumed();
      }
    };

    const handleFocus = () => returnIfResumed();

    const handlePageShow = (e: PageTransitionEvent) => {
      if (handedOffRef.current && (e.persisted || leftAfterHandoffRef.current)) {
        leftAfterHandoffRef.current = true;
        returnIfResumed();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', markLeft);
    window.addEventListener('blur', markLeft);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', markLeft);
      window.removeEventListener('blur', markLeft);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  useEffect(() => {
    if (!requestId) {
      setLoadError('Missing authorization request. Start connecting again from your AI app.');
      return;
    }
    let cancelled = false;
    fetch(`/mcp/oauth/request?id=${encodeURIComponent(requestId)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'This sign-in request has expired or was already used.');
        }
        return data as AuthRequestDetails;
      })
      .then((data) => {
        if (!cancelled) setRequestInfo(data);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Unable to load authorization request.');
      });
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  const handleGoogleSignIn = async () => {
    setActionError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      if (err?.code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      if (err?.code !== 'auth/popup-closed-by-user') {
        setActionError('Could not sign in with Google. Please try again.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleDecision = async (decision: 'allow' | 'deny') => {
    if (!requestId || submitting) return;
    setActionError(null);
    setSubmitting(decision);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (decision === 'allow') {
        if (!user) throw new Error('Sign in with Google first.');
        const idToken = await user.getIdToken();
        headers.Authorization = `Bearer ${idToken}`;
      }
      const res = await fetch('/mcp/oauth/approve', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          requestId,
          decision,
          scope: allowWrite ? 'mcp:read mcp:write' : 'mcp:read',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.redirectUrl) {
        throw new Error(data.error || 'Could not complete authorization.');
      }
      // If the callback opens a native app via App/Universal Links, the PWA stays alive in the background.
      // Mark this request done and rewrite history to '/' so resuming or reloading lands on jelly.
      markOAuthRequestCompleted(requestId);
      handedOffRef.current = true;
      leftAfterHandoffRef.current = false;
      window.history.replaceState(null, '', '/');
      window.location.replace(data.redirectUrl);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Something went wrong.');
      setSubmitting(null);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-3xl shadow-2xl border border-zinc-200/80 dark:border-zinc-800 p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-zinc-900 dark:bg-zinc-800 flex items-center justify-center shadow-xs shrink-0">
            <JellyBeanIcon size={28} />
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-extrabold tracking-tight text-zinc-900 dark:text-zinc-100">
              Connect to jelly
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Authorize an AI assistant to access your lists
            </p>
          </div>
        </div>

        {loadError ? (
          <div className="space-y-4">
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-700 dark:text-rose-300 leading-relaxed">
              {loadError}
            </div>
            <a
              href="/"
              className="block w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-center text-xs font-semibold text-zinc-800 dark:text-zinc-100 transition-colors"
            >
              Back to jelly
            </a>
          </div>
        ) : !requestInfo || !authReady ? (
          <div className="py-10 text-center text-xs text-zinc-500 dark:text-zinc-400">
            Loading authorization request...
          </div>
        ) : (
          <>
            <div className="p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200/70 dark:border-zinc-800 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                  {requestInfo.clientName}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                  <Lock className="w-2.5 h-2.5" />
                  MCP OAuth
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                Redirects back to {requestInfo.redirectHost}
              </p>
            </div>

            {!user ? (
              <div className="space-y-3">
                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  Sign in with your jelly Google account to choose permissions for{' '}
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">{requestInfo.clientName}</span>.
                </p>
                {actionError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">{actionError}</p>
                )}
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={signingIn}
                  className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  {signingIn ? 'Signing in...' : 'Sign in with Google'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDecision('deny')}
                  disabled={submitting !== null}
                  className="w-full py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-zinc-50 dark:bg-zinc-800/40 border border-zinc-200/70 dark:border-zinc-800">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {user.displayName || 'Signed in'}
                    </div>
                    {user.email && (
                      <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">{user.email}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOut(auth)}
                    className="text-[11px] font-semibold text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 shrink-0 cursor-pointer"
                  >
                    Switch account
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Access level
                  </div>

                  <button
                    type="button"
                    onClick={() => setAllowWrite(true)}
                    className={`w-full text-left p-3 rounded-2xl border transition-all cursor-pointer ${
                      allowWrite
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        <Pencil className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Read & Write
                        <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">Recommended</span>
                      </span>
                      {allowWrite && <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                      Browse lists, recommendations, and friends, plus rank spots, save bookmarks, edit notes, and post public reviews.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAllowWrite(false)}
                    className={`w-full text-left p-3 rounded-2xl border transition-all cursor-pointer ${
                      !allowWrite
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-bold text-zinc-900 dark:text-zinc-100">
                        <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Read-only
                      </span>
                      {!allowWrite && <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                    </div>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                      Browse your ranked lists, bookmarks, recommendations, friends’ lists, and reviews without making changes.
                    </p>
                  </button>
                </div>

                {actionError && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">{actionError}</p>
                )}

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleDecision('deny')}
                    disabled={submitting !== null}
                    className="py-2.5 px-4 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {submitting === 'deny' ? 'Denying...' : 'Deny'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDecision('allow')}
                    disabled={submitting !== null}
                    className="py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {submitting === 'allow' ? 'Connecting...' : 'Allow'}
                  </button>
                </div>

                <p className="text-[10px] text-zinc-400 dark:text-zinc-500 flex items-center justify-center gap-1 text-center">
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  <span>You can revoke access any time in Settings → Connected AI apps.</span>
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
