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
          <div key={i} className="h-11 animate-pulse rounded border border-neutral-900 bg-neutral-950" />
        ))}
      </div>
    );
  }

  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-white">Leaderboard</h3>
        <span className="font-mono text-[10px] text-neutral-500">per over</span>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-md border border-neutral-900 bg-black px-4 py-10 text-center">
          <p className="text-xs text-neutral-400">No scored predictions yet.</p>
          <p className="mt-1 text-[11px] text-neutral-600">
            Predict an upcoming over to rank here.
          </p>
        </div>
      ) : (
        <ol
          aria-label="Prediction leaderboard"
          className="divide-y divide-neutral-900 rounded-md border border-neutral-800 bg-black"
        >
          {entries.map((entry) => {
            const isYou = entry.userId === currentUserId;
            return (
              <li
                key={entry.userId}
                className={`flex items-center justify-between gap-3 px-3 py-2.5 text-xs ${
                  isYou ? 'bg-neutral-950' : ''
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded font-mono text-[11px] font-semibold tabular-nums ${
                      entry.rank === 1
                        ? 'bg-white text-black'
                        : 'border border-neutral-800 text-neutral-400'
                    }`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate font-medium text-white">
                      {entry.name}
                      {isYou && (
                        <span className="ml-1.5 font-mono text-[10px] text-neutral-400">you</span>
                      )}
                    </div>
                    <div className="font-mono text-[10px] tabular-nums text-neutral-500">
                      {entry.correctPredictions} exact · {entry.adjacentPredictions} close ·{' '}
                      {entry.totalPredictions} picks
                    </div>
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-sm font-bold text-white">{entry.totalPoints}</div>
                  <div className="text-[9px] uppercase text-neutral-600">pts</div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
