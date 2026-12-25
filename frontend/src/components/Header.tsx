import { Link } from 'react-router-dom';
import { LogOut, Pause, Play, RefreshCw } from 'lucide-react';
import type { MatchSummary, User, WsConnectionStatus } from '../types';

interface HeaderProps {
  matches: MatchSummary[];
  activeMatchId: string;
  onSelectMatch: (id: string) => void;
  matchStatus?: 'live' | 'paused' | 'completed';
  connectionStatus: WsConnectionStatus;
  reconnectAttempt: number;
  lastSeq: number;
  onManualReconnect: () => void;
  user: User | null;
  onLogout: () => void;
  onToggleSimulation?: (action: 'start' | 'pause') => void;
  isSimPending?: boolean;
}

export function Header({
  matches,
  activeMatchId,
  onSelectMatch,
  matchStatus,
  connectionStatus,
  reconnectAttempt,
  lastSeq,
  onManualReconnect,
  user,
  onLogout,
  onToggleSimulation,
  isSimPending,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-40 border-b border-neutral-800 bg-black/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Minimal Brand Wordmark */}
        <div className="flex items-center gap-4">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-white transition hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded bg-white font-mono text-xs font-bold tracking-tighter text-black"
            >
              K
            </span>
            <span className="text-sm font-semibold tracking-tight sm:text-[15px]">
              Krikbuzz <span className="font-normal text-neutral-400">Live</span>
            </span>
          </Link>

          {matches.length > 1 && (
            <>
              <label className="sr-only" htmlFor="match-selector">
                Select match
              </label>
              <select
                id="match-selector"
                value={activeMatchId}
                onChange={(e) => onSelectMatch(e.target.value)}
                className="rounded-md border border-neutral-800 bg-neutral-950 px-2.5 py-1 text-xs font-medium text-neutral-200 focus:border-white focus:outline-none"
              >
                {matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>

        {/* Status & Controls */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          {/* WebSocket Connection Indicator */}
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              connectionStatus === 'connected'
                ? 'border-neutral-700 bg-neutral-950 text-white'
                : connectionStatus === 'reconnecting'
                  ? 'border-neutral-600 bg-neutral-950 text-neutral-200'
                  : 'border-neutral-500 border-dashed bg-black text-neutral-300'
            }`}
          >
            {connectionStatus === 'connected' ? (
              <>
                <span className="relative flex h-1.5 w-1.5 text-white live-pulse">
                  <span className="h-1.5 w-1.5 rounded-full bg-white" />
                </span>
                <span>Connected</span>
                {lastSeq > 0 && (
                  <span className="hidden border-l border-neutral-800 pl-2 font-mono text-[10px] tabular-nums text-neutral-400 md:inline">
                    #{lastSeq}
                  </span>
                )}
              </>
            ) : connectionStatus === 'reconnecting' ? (
              <>
                <RefreshCw className="h-3 w-3 animate-spin text-white" aria-hidden="true" />
                <span>
                  Reconnecting{reconnectAttempt > 1 ? ` (${reconnectAttempt})` : ''}
                </span>
              </>
            ) : (
              <>
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full border border-neutral-300 bg-transparent"
                />
                <span>Disconnected</span>
                <button
                  type="button"
                  onClick={onManualReconnect}
                  className="ml-1 rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-black transition hover:bg-neutral-200"
                >
                  Retry
                </button>
              </>
            )}
          </div>

          {/* Admin-only simulation toggle */}
          {user?.role === 'admin' && onToggleSimulation && (
            <button
              type="button"
              disabled={isSimPending}
              onClick={() => onToggleSimulation(matchStatus === 'live' ? 'pause' : 'start')}
              className="flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-950 px-2.5 py-1 text-xs font-medium text-white transition hover:border-white disabled:opacity-50"
            >
              {matchStatus === 'live' ? (
                <>
                  <Pause className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" aria-hidden="true" />
                  <span className="hidden sm:inline">Resume</span>
                </>
              )}
            </button>
          )}

          {/* Auth Actions */}
          {user ? (
            <div className="flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-950 px-2.5 py-1">
              <div className="flex items-center gap-1.5 text-xs">
                <span className="max-w-[110px] truncate font-medium text-white">
                  {user.name}
                </span>
                {user.role === 'admin' && (
                  <span className="rounded border border-neutral-700 px-1 py-0.5 font-mono text-[9px] uppercase tracking-wider text-neutral-300">
                    admin
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                aria-label="Sign out"
                className="rounded p-0.5 text-neutral-500 transition hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <Link
                to="/login"
                className="rounded-md border border-neutral-800 bg-black px-3 py-1 text-xs font-medium text-neutral-200 transition hover:border-neutral-500 hover:text-white"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="rounded-md bg-white px-3 py-1 text-xs font-semibold text-black transition hover:bg-neutral-200"
              >
                Sign up
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
