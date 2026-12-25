import { Link } from 'react-router-dom';
import {
  LogOut,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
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
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#080c13]/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand + Match Selector */}
        <div className="flex items-center gap-3 sm:gap-4">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-white transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-cyan-500 text-slate-950 shadow-lg shadow-emerald-500/20">
              <Radio className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="leading-tight">
              <div className="font-display text-base font-bold tracking-tight sm:text-lg">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </div>
              <div className="text-[10px] font-medium uppercase tracking-[0.18em] text-slate-400">
                Match Centre
              </div>
            </div>
          </Link>

          {matches.length > 1 && (
            <label className="sr-only" htmlFor="match-selector">
              Select match
            </label>
          )}
          {matches.length > 1 && (
            <select
              id="match-selector"
              value={activeMatchId}
              onChange={(e) => onSelectMatch(e.target.value)}
              className="rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 focus:border-emerald-400 focus:outline-none"
            >
              {matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Status & Controls */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* WebSocket Connection Indicator */}
          <div
            role="status"
            aria-live="polite"
            className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
              connectionStatus === 'connected'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : connectionStatus === 'reconnecting'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {connectionStatus === 'connected' ? (
              <>
                <span className="relative flex h-2 w-2 text-emerald-400 live-pulse">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                <Wifi className="h-3.5 w-3.5 hidden sm:inline" aria-hidden="true" />
                <span>Connected</span>
                {lastSeq > 0 && (
                  <span className="hidden rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-emerald-200 md:inline">
                    #{lastSeq}
                  </span>
                )}
              </>
            ) : connectionStatus === 'reconnecting' ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>
                  Reconnecting{reconnectAttempt > 1 ? ` (${reconnectAttempt})` : ''}
                </span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Disconnected</span>
                <button
                  type="button"
                  onClick={onManualReconnect}
                  className="ml-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-100 hover:bg-rose-500/30"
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
              className="flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-50"
            >
              {matchStatus === 'live' ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Pause Sim</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Start Sim</span>
                </>
              )}
            </button>
          )}

          {/* Auth Actions */}
          {user ? (
            <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1">
              <div className="flex items-center gap-1.5 text-xs">
                {user.role === 'admin' && (
                  <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" aria-label="Admin" />
                )}
                <span className="max-w-[110px] truncate font-medium text-slate-200">
                  {user.name}
                </span>
                <span className="hidden rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-400 sm:inline">
                  {user.role}
                </span>
              </div>
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                aria-label="Sign out"
                className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <Link
                to="/login"
                className="rounded-lg border border-slate-700/80 bg-slate-900/80 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:text-white"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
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
