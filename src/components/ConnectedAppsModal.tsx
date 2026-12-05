import React, { useCallback, useEffect, useState } from 'react';
import { AudioLines, Check, ChevronDown, Copy, ExternalLink, Lock, LogIn, Trash2, Users } from 'lucide-react';
import { auth, IS_EMULATOR } from '../firebase';
import type { AiNoteVisibility } from '../types';
import {
  AI_CLIENT_GUIDES,
  AI_TRY_PROMPTS,
  CLAUDE_DIRECTORY_URL,
  MCP_SERVER_URL,
  buildCursorInstallHref,
  type AiClientId,
} from '../lib/mcpGuide';
import { ConfirmModal } from './ConfirmModal';
import { Sheet, SheetHeader } from './Sheet';

interface ConnectedAppGrant {
  id: string;
  clientId: string;
  clientName: string;
  scope: string;
  canWrite: boolean;
  createdAt: number;
  lastUsedAt: number;
}

interface ConnectedAppsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isSignedIn: boolean;
  onSignIn?: () => void;
  aiNoteVisibility?: AiNoteVisibility | null;
  onAiNoteVisibilityChange?: (visibility: AiNoteVisibility) => void;
}

function formatShortDate(ms: number): string {
  if (!ms) return '';
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const ConnectedAppsModal: React.FC<ConnectedAppsModalProps> = ({
  isOpen,
  onClose,
  isSignedIn,
  onSignIn,
  aiNoteVisibility = null,
  onAiNoteVisibilityChange,
}) => {
  const [clients, setClients] = useState<ConnectedAppGrant[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedApp, setSelectedApp] = useState<AiClientId>('claude');
  const [setupExpanded, setSetupExpanded] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedPromptIdx, setCopiedPromptIdx] = useState<number | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ConnectedAppGrant | null>(null);
  const [revoking, setRevoking] = useState(false);

  const serverUrl = MCP_SERVER_URL;
  const activeGuide = AI_CLIENT_GUIDES.find((g) => g.id === selectedApp) ?? AI_CLIENT_GUIDES[0];
  const hasConnected = isSignedIn && clients.length > 0;
  const showSetup = !hasConnected || setupExpanded;

  const loadClients = useCallback(async () => {
    const user = auth.currentUser;
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/mcp/clients', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        if (IS_EMULATOR) {
          setClients([]);
          return;
        }
        throw new Error('Could not load connected AI apps.');
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load connected AI apps.');
      setClients(Array.isArray(data.clients) ? data.clients : []);
    } catch (err) {
      if (IS_EMULATOR) {
        setClients([]);
      } else {
        setError(err instanceof Error ? err.message : 'Could not load connected AI apps.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSetupExpanded(false);
      if (isSignedIn) void loadClients();
    }
  }, [isOpen, isSignedIn, loadClients]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(serverUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleCopyPrompt = async (prompt: string, index: number) => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedPromptIdx(index);
      setTimeout(() => setCopiedPromptIdx((cur) => (cur === index ? null : cur)), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const confirmRevoke = async () => {
    const target = revokeTarget;
    const user = auth.currentUser;
    if (!target || !user || revoking) return;
    setRevoking(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/mcp/clients/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Failed to revoke access.');
      setClients((prev) => prev.filter((c) => c.id !== target.id));
      setRevokeTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke access.');
      setRevokeTarget(null);
    } finally {
      setRevoking(false);
    }
  };

  if (!isOpen) return null;

  const chatNotesCard =
    isSignedIn && onAiNoteVisibilityChange ? (
      <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
            Chat notes
          </div>
          <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
            Where assistant notes go
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              { id: 'private' as const, label: 'Private', sub: 'Only you', Icon: Lock },
              { id: 'friends' as const, label: 'List note', sub: 'Visible to friends', Icon: Users },
            ]
          ).map(({ id, label, sub, Icon }) => {
            const active = aiNoteVisibility === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => onAiNoteVisibilityChange(id)}
                className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${
                  active
                    ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-500 text-zinc-900 dark:text-zinc-100 shadow-2xs ring-1 ring-emerald-500/30'
                    : 'bg-white/70 dark:bg-zinc-900/50 border-zinc-200/80 dark:border-zinc-700/80 text-zinc-600 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-zinc-600'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    active ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-400'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold leading-tight">{label}</div>
                  <div className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">{sub}</div>
                </div>
                {active && <Check className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />}
              </button>
            );
          })}
        </div>
        {!aiNoteVisibility && (
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
            Your assistant will ask once on your first ranking—or pick a default now.
          </p>
        )}
      </div>
    ) : null;

  return (
    <>
      <Sheet onClose={onClose} maxWidthClassName="max-w-md sm:max-w-lg" maxHeightClassName="max-h-[88vh]">
        {(scrollContainerRef) => (
          <>
            <SheetHeader
              icon={<AudioLines className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
              title="Use with Gemini & Claude"
              onClose={onClose}
            />
            <div ref={scrollContainerRef} className="p-4 sm:p-5 space-y-3 sm:space-y-4 overflow-y-auto flex-1">
              <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                Rank places by voice after dinner, get recommendations from your lists, or plan where to go with friends right inside chat.
              </p>

              {!isSignedIn && onSignIn && (
                <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-between gap-3">
                  <p className="text-xs text-emerald-900 dark:text-emerald-200 leading-snug">
                    Sign in with Google first so your assistant can link to your jelly account.
                  </p>
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign in</span>
                  </button>
                </div>
              )}

              {/* Active connections & Chat notes default for returning users */}
              {hasConnected && (
                <div className="space-y-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Connected apps
                  </div>
                  <div className="space-y-2">
                    {clients.map((client) => (
                      <div
                        key={client.id}
                        className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                              {client.clientName}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                                client.canWrite
                                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-zinc-200/80 text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              {client.canWrite ? 'Read & Write' : 'Read-only'}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                            Connected {formatShortDate(client.createdAt)}
                            {client.lastUsedAt ? ` · Last used ${formatShortDate(client.lastUsedAt)}` : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setRevokeTarget(client)}
                          className="p-2.5 rounded-xl text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
                          aria-label={`Revoke ${client.clientName}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {hasConnected && chatNotesCard}

              {/* Collapsible toggle when already connected */}
              {hasConnected && (
                <button
                  type="button"
                  onClick={() => setSetupExpanded((v) => !v)}
                  aria-expanded={setupExpanded}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 flex items-center justify-between gap-2 text-xs font-semibold text-zinc-800 dark:text-zinc-100 transition-colors cursor-pointer"
                >
                  <span>Connect another assistant</span>
                  <ChevronDown
                    className={`w-4 h-4 text-zinc-400 transition-transform ${setupExpanded ? 'rotate-180' : ''}`}
                  />
                </button>
              )}

              {showSetup && (
                <div className="space-y-3">
                  {/* Step 1: Copy URL */}
                  <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 space-y-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      1. Copy your jelly link
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 min-w-0 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-700 rounded-xl px-2.5 py-2 text-zinc-800 dark:text-zinc-200 truncate">
                        {serverUrl}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl()}
                        className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                      >
                        {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Step 2: Per-app setup tabs */}
                  <div className="p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 space-y-2.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                      2. Add it in your assistant
                    </div>
                    <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900">
                      {AI_CLIENT_GUIDES.map((guide) => {
                        const active = guide.id === selectedApp;
                        return (
                          <button
                            key={guide.id}
                            type="button"
                            onClick={() => setSelectedApp(guide.id)}
                            className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                              active
                                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-2xs'
                                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                            }`}
                          >
                            {guide.label}
                          </button>
                        );
                      })}
                    </div>
                    <ol className="space-y-1.5 pl-4 list-decimal text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      {activeGuide.steps.map((step, i) => (
                        <li key={i}>
                          {step.before}
                          <strong className="font-semibold text-zinc-900 dark:text-zinc-100">{step.highlight}</strong>
                          {step.after}
                        </li>
                      ))}
                    </ol>
                    {selectedApp === 'claude' && (
                      <a
                        href={CLAUDE_DIRECTORY_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <span>Open in Claude Directory</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    {selectedApp === 'cursor' && (
                      <a
                        href={buildCursorInstallHref(serverUrl)}
                        className="w-full py-2 px-3 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-700 hover:border-emerald-500 dark:hover:border-emerald-500 text-xs font-semibold text-zinc-800 dark:text-zinc-200 flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <span>One-click install in Cursor</span>
                        <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                      </a>
                    )}
                  </div>
                </div>
              )}

              {/* Try saying examples */}
              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  {hasConnected && !setupExpanded ? 'Try saying…' : '3. Try saying…'}
                </div>
                <div className="space-y-1.5">
                  {AI_TRY_PROMPTS.map((prompt, idx) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleCopyPrompt(prompt, idx)}
                      className="w-full text-left px-3 py-1.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 hover:border-emerald-500/60 dark:hover:border-emerald-500/60 text-xs text-zinc-700 dark:text-zinc-200 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                    >
                      <span className="leading-snug">“{prompt}”</span>
                      <span className="text-[11px] font-semibold text-zinc-400 shrink-0">
                        {copiedPromptIdx === idx ? 'Copied' : 'Copy'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {!hasConnected && chatNotesCard}

              {/* Loading / error / empty state footer when signed in with no connected apps */}
              {isSignedIn && !hasConnected && (loading || error) && (
                <div className="pt-1 text-center">
                  {loading ? (
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">Checking connected apps...</p>
                  ) : error ? (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
                  ) : null}
                </div>
              )}
            </div>
          </>
        )}
      </Sheet>

      <ConfirmModal
        isOpen={Boolean(revokeTarget)}
        title="Revoke AI access?"
        message={
          revokeTarget
            ? `${revokeTarget.clientName} will immediately lose access to your jelly lists until you reconnect it.`
            : ''
        }
        confirmLabel={revoking ? 'Revoking...' : 'Revoke'}
        onConfirm={() => void confirmRevoke()}
        onCancel={() => setRevokeTarget(null)}
      />
    </>
  );
};
