import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUp } from 'lucide-react';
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
            message: `Blocked: ${reason}`,
          });
        } else if (err.status === 429) {
          setNotice({
            kind: 'error',
            message: `Rate limit (5 / 10s).${
              err.retryAfterSeconds ? ` Retry in ${err.retryAfterSeconds}s.` : ''
            }`,
          });
        } else if (err.status === 503) {
          setNotice({
            kind: 'error',
            message: err.message || 'Moderation service unavailable.',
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
      <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-2.5 text-[11px]">
        <span className="font-semibold uppercase tracking-wider text-white">Chat</span>
        <span className="font-mono text-[10px] text-neutral-500">moderated · 5 / 10s</span>
      </div>

      {/* Messages */}
      <div
        role="log"
        aria-live="polite"
        aria-label="Fan chat messages"
        className="flex-1 space-y-2 overflow-y-auto px-4 py-3"
      >
        {isLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-neutral-950" />
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="text-xs text-neutral-400">No messages yet.</p>
            <p className="mt-1 text-[11px] text-neutral-600">
              Moderated automatically before broadcast.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const mine = m.userId === user?.id;
            return (
              <div
                key={m.id}
                className={`rounded-md border px-3 py-2 text-xs ${
                  mine
                    ? 'border-neutral-600 bg-neutral-950'
                    : 'border-neutral-900 bg-black'
                }`}
              >
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-medium text-white">
                    {m.userName}
                    {m.userRole === 'admin' && (
                      <span className="rounded border border-neutral-700 px-1 py-0.5 font-mono text-[8px] uppercase text-neutral-300">
                        admin
                      </span>
                    )}
                  </span>
                  <span className="font-mono text-[10px] tabular-nums text-neutral-600">
                    {new Date(m.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <p className="break-words text-neutral-300">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {notice && (
        <div
          role="alert"
          className={`mx-3 mb-2 rounded-md border px-2.5 py-2 text-[11px] ${
            notice.kind === 'rejected'
              ? 'border-white bg-neutral-950 text-white'
              : 'border-neutral-600 border-dashed bg-black text-neutral-300'
          }`}
        >
          {notice.message}
        </div>
      )}

      {/* Composer */}
      <div className="border-t border-neutral-800 p-3">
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
              placeholder="Write a message…"
              className="flex-1 rounded-md border border-neutral-800 bg-black px-3 py-2 text-xs text-white placeholder-neutral-600 focus:border-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!text.trim() || sending}
              aria-label="Send chat message"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white text-black transition hover:bg-neutral-200 disabled:opacity-30"
            >
              <ArrowUp className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2 text-xs text-neutral-500">
            <span>Sign in to chat.</span>
            <Link
              to="/login"
              className="rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-black hover:bg-neutral-200"
            >
              Log in
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
