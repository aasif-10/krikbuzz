import type { BallRecord } from '../types';
import { ballBadgeClasses } from './ScoreboardHero';

interface BallFeedProps {
  balls: BallRecord[];
  isLoading: boolean;
}

export function BallFeed({ balls, isLoading }: BallFeedProps) {
  if (isLoading) {
    return (
      <div className="space-y-2 p-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="h-14 animate-pulse rounded border border-neutral-900 bg-neutral-950" />
        ))}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="px-6 py-14 text-center">
        <p className="text-sm font-medium text-neutral-300">No deliveries yet</p>
        <p className="mt-1 text-xs text-neutral-500">
          Deliveries stream automatically every 3 seconds.
        </p>
      </div>
    );
  }

  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <ul aria-label="Ball by ball commentary feed" className="divide-y divide-neutral-900">
      {ordered.map((ball, index) => {
        const displayOver = `${ball.over - 1}.${ball.ball}`;
        const prevBall = ordered[index - 1];
        const isNewOverStart =
          prevBall &&
          prevBall.cycle === ball.cycle &&
          prevBall.innings === ball.innings &&
          prevBall.over !== ball.over;

        return (
          <li
            key={ball.seq}
            className={`px-4 py-3.5 transition-colors hover:bg-neutral-950/80 ${
              index === 0 ? 'animate-ball-in' : ''
            } ${isNewOverStart ? 'border-t border-t-neutral-700' : ''}`}
          >
            <div className="flex items-start gap-3.5">
              {/* Over + Badge */}
              <div className="flex w-10 shrink-0 flex-col items-center gap-1 pt-0.5">
                <span
                  className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-1.5 font-mono text-[11px] tabular-nums ${ballBadgeClasses(
                    ball
                  )}`}
                >
                  {ball.badge}
                </span>
                <span className="font-mono text-[10px] tabular-nums text-neutral-500">
                  {displayOver}
                </span>
              </div>

              {/* Delivery Details + Async Commentary */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] text-neutral-300">
                    <span className="font-medium text-white">{ball.bowler}</span>{' '}
                    <span className="text-neutral-500">to</span>{' '}
                    <span className="font-medium text-white">{ball.batter}</span>
                    {ball.is_wicket && (
                      <span className="ml-2 rounded-sm bg-white px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-black">
                        OUT · {ball.wicket_type || 'wicket'}
                      </span>
                    )}
                    {!ball.is_legal && ball.extra_type && (
                      <span className="ml-2 rounded-sm border border-neutral-600 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-neutral-300">
                        {ball.extra_type}
                      </span>
                    )}
                  </p>
                  <span className="font-mono text-[11px] tabular-nums text-neutral-500">
                    {ball.score_total}/{ball.score_wickets} · #{ball.seq}
                  </span>
                </div>

                <div className="mt-1.5 text-xs leading-relaxed">
                  {ball.commentary_status === 'generated' && ball.commentary ? (
                    <p className="text-neutral-300">{ball.commentary}</p>
                  ) : ball.commentary_status === 'pending' ? (
                    <p className="inline-flex items-center gap-1.5 font-mono text-[10px] text-neutral-600">
                      <span className="inline-block h-1 w-1 animate-pulse rounded-full bg-neutral-400" />
                      writing commentary…
                    </p>
                  ) : (
                    <p className="font-mono text-[10px] text-neutral-600">
                      {ball.commentary_status === 'unavailable'
                        ? 'commentary paused / unavailable'
                        : 'commentary rate-limited or failed'}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
