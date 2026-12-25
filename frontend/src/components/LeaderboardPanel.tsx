import { Award, Medal, Trophy } from 'lucide-react';
import type { LeaderboardEntry } from '../types';

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  currentUserId?: string;
  isLoading: boolean;
}

export function LeaderboardPanel({
  entries,
  currentUserId,
  isLoading,
}: LeaderboardPanelProps) {
  if (isLoading) {
    return (
      <div className="space-y-2 p-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-900/70" />
        ))}
      </div>
    );
  }

  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <h3 className="font-display text-sm font-bold text-white">Live Fan Leaderboard</h3>
        </div>
        <span className="text-[10px] uppercase tracking-wider text-slate-500">
          Updates every over
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 px-4 py-8 text-center">
          <Award className="mx-auto mb-2 h-6 w-6 text-slate-600" aria-hidden="true" />
          <p className="text-xs font-medium text-slate-300">No scored predictions yet</p>
          <p className="mt-1 text-[11px] text-slate-500">
            Predict an upcoming over to appear on the live leaderboard!
          </p>
        </div>
      ) : (
        <ol aria-label="Prediction leaderboard" className="space-y-2">
          {entries.map((entry) => {
            const isYou = entry.userId === currentUserId;
            return (
              <li
                key={entry.userId}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs ${
                  isYou
                    ? 'border-emerald-500/40 bg-emerald-500/10'
                    : 'border-slate-800/80 bg-slate-950/60'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold tabular-nums ${
                      entry.rank === 1
                        ? 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40'
                        : entry.rank === 2
                          ? 'bg-slate-300/20 text-slate-200 ring-1 ring-slate-300/30'
                          : entry.rank === 3
                            ? 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-500/30'
                            : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {entry.rank <= 3 ? (
                      <Medal className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      entry.rank
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {entry.name}
                      {isYou && (
                        <span className="ml-1.5 text-[10px] font-medium text-emerald-300">
                          (You)
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      {entry.correctPredictions} exact · {entry.adjacentPredictions} close ·{' '}
                      {entry.totalPredictions} picks
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <div className="font-display text-base font-bold text-emerald-300">
                    {entry.totalPoints}
                  </div>
                  <div className="text-[9px] uppercase tracking-wider text-slate-500">pts</div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
