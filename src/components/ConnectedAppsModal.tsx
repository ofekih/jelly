import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Plug, Trash2 } from 'lucide-react';
import { auth } from '../firebase';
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
}

function formatShortDate(ms: number): string {
  if (!ms) return '';
  try {
    return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const ConnectedAppsModal: React.FC<ConnectedAppsModalProps> = ({ isOpen, onClose }) => {
  const [clients, setClients] = useState<ConnectedAppGrant[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<ConnectedAppGrant | null>(null);
  const [revoking, setRevoking] = useState(false);

  const serverUrl = `${window.location.origin}/mcp`;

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
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load connected AI apps.');
      setClients(Array.isArray(data.clients) ? data.clients : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load connected AI apps.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) void loadClients();
  }, [isOpen, loadClients]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(serverUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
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

  return (
    <>
      <Sheet onClose={onClose} maxWidthClassName="max-w-sm" maxHeightClassName="max-h-[88vh]">
        {(scrollContainerRef) => (
          <>
            <SheetHeader
              icon={<Plug className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
              title="Connected AI apps"
              onClose={onClose}
            />
            <div ref={scrollContainerRef} className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/70 dark:border-zinc-800 space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  MCP server URL
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 text-[11px] font-mono bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-700 rounded-xl px-2.5 py-2 text-zinc-800 dark:text-zinc-200 truncate">
                    {serverUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  Paste this URL into Claude, Gemini, ChatGPT, or another MCP client to connect your jelly lists.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Authorized apps
                </div>

                {loading ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4 text-center">Loading...</p>
                ) : error ? (
                  <p className="text-xs text-rose-600 dark:text-rose-400 py-2">{error}</p>
                ) : clients.length === 0 ? (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4 text-center leading-relaxed">
                    No AI apps connected yet.
                  </p>
                ) : (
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
                              className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-wide shrink-0 ${
                                client.canWrite
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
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
                          className="p-2 rounded-xl text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
                          aria-label={`Revoke ${client.clientName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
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
