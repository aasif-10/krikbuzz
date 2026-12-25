import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { ApiError, api } from '../services/api';
import type { ChatMessageItem, User } from '../types';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessageItem[];
  user: User | null;
  isLoading: boolean;
}

export function ChatPanel({ matchId, messages, user, isLoading }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'rejected' | 'error'; message: string } | null>(
    null
  );
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || !user || sending) return;

    setSending(true);
    setNotice(null);

    try {
      await api.postChat(matchId, trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          const reason =
            err.details && typeof err.details === 'object' && 'reason' in err.details
              ? String((err.details as { reason?: string }).reason)
              : err.message;
          setNotice({
            kind: 'rejected',
            message: `Blocked by moderation: ${reason}`,
          });
        } else if (err.status === 429) {
          setNotice({
            kind: 'error',
            message: `Slow down! Max 5 messages per 10 seconds.${
              err.retryAfterSeconds ? ` Retry in ${err.retryAfterSeconds}s.` : ''
            }`,
          });
        } else if (err.status === 503) {
          setNotice({
            kind: 'error',
            message: err.message || 'Moderation service is currently unavailable.',
          });
        } else {
          setNotice({ kind: 'error', message: err.message });
        }
      } else {
        setNotice({ kind: 'error', message: 'Failed to send message.' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[460px] flex-col">
      {/* Header hint */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-2.5 text-[11px] text-slate-400">
        <span className="flex items-center gap-1.5 font-medium text-slate-200">
          <MessageSquare className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
          Live Fan Chat
        </span>
        <span>AI moderated · 5 / 10s</span>
      </div>

      {/* Message List */}
      <div
        role="log"
        aria-live="polite"
        aria-label="Fan chat messages"
        className="flex-1 space-y-2.5 overflow-y-auto px-4 py-3"
      >
        {isLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-900/70" />
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <MessageSquare className="mb-2 h-6 w-6 text-slate-700" aria-hidden="true" />
            <p className="text-xs text-slate-400">Start the matchday chatter!</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Keep it respectful — every message is moderated before broadcast.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const mine = m.userId === user?.id;
            return (
              <div
                key={m.id}
                className={`rounded-xl border px-3 py-2 text-xs ${
                  mine
                    ? 'border-emerald-500/25 bg-emerald-500/10'
                    : 'border-slate-800/80 bg-slate-950/60'
                }`}
              >
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                    {m.userName}
                    {m.userRole === 'admin' && (
                      <span className="rounded bg-cyan-500/20 px-1 py-0.5 text-[9px] uppercase tracking-wider text-cyan-300">
                        Admin
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] text-slate-500 tabular-nums">
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="break-words text-slate-200">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Notices */}
      {notice && (
        <div
          role="alert"
          className={`mx-3 mb-2 flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
            notice.kind === 'rejected'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          {notice.kind === 'rejected' ? (
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{notice.message}</span>
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-slate-800/80 p-3">
        {user ? (
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="chat-input"
              type="text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={400}
              placeholder="Cheer your team…"
              className="flex-1 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!text.trim() || sending}
              aria-label="Send chat message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
            <span>Sign in to join the live chat.</span>
            <Link
              to="/login"
              className="rounded-lg bg-slate-800 px-2.5 py-1 font-semibold text-white hover:bg-slate-700"
            >
              Log in
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
