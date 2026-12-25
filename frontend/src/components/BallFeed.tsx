import { Sparkles, AlertCircle, Clock } from 'lucide-react';
import type { BallRecord } from '../types';
import { ballBadgeClasses } from './ScoreboardHero';

interface BallFeedProps {
  balls: BallRecord[];
  isLoading: boolean;
}

export function BallFeed({ balls, isLoading }: BallFeedProps) {
  if (isLoading) {
    return (
      <div className="space-y-3 p-4">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-16 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60"
          />
        ))}
      </div>
    );
  }

  if (balls.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
        <Clock className="mb-2 h-7 w-7 text-slate-600" aria-hidden="true" />
        <p className="text-sm font-medium text-slate-300">No deliveries bowled yet</p>
        <p className="mt-1 text-xs text-slate-500">
          The live simulator will stream balls here every 3 seconds.
        </p>
      </div>
    );
  }

  // Newest first
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <ul
      aria-label="Ball by ball commentary feed"
      className="divide-y divide-slate-800/70"
    >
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
            className={`px-4 py-3.5 transition-colors hover:bg-slate-900/40 ${
              index === 0 ? 'animate-ball-in' : ''
            } ${isNewOverStart ? 'border-t-2 border-t-slate-700/80' : ''}`}
          >
            <div className="flex items-start gap-3">
              {/* Over + Ball Badge */}
              <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                <span
                  className={`inline-flex h-9 min-w-9 items-center justify-center rounded-xl border px-2 font-mono text-xs font-bold tabular-nums ${ballBadgeClasses(
                    ball
                  )}`}
                >
                  {ball.badge}
                </span>
                <span className="font-mono text-[10px] font-medium text-slate-500 tabular-nums">
                  {displayOver}
                </span>
              </div>

              {/* Delivery Details + Async AI Commentary */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-slate-100">
                    <span className="text-cyan-300">{ball.bowler}</span>{' '}
                    <span className="text-slate-500">to</span>{' '}
                    <span className="font-semibold text-white">{ball.batter}</span>
                    {ball.is_wicket && (
                      <span className="ml-2 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-300">
                        OUT · {ball.wicket_type || 'wicket'}
                      </span>
                    )}
                    {!ball.is_legal && ball.extra_type && (
                      <span className="ml-2 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                        {ball.extra_type}
                      </span>
                    )}
                  </p>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500">
                    {ball.score_total}/{ball.score_wickets} · seq #{ball.seq}
                  </span>
                </div>

                {/* AI Commentary status line */}
                <div className="mt-1.5 text-xs leading-relaxed">
                  {ball.commentary_status === 'generated' && ball.commentary ? (
                    <p className="flex items-start gap-1.5 text-slate-300">
                      <Sparkles
                        className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400"
                        aria-hidden="true"
                      />
                      <span>{ball.commentary}</span>
                    </p>
                  ) : ball.commentary_status === 'pending' ? (
                    <p className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                      <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400/70" />
                      Generating AI commentary…
                    </p>
                  ) : (
                    <p className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                      <AlertCircle className="h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />
                      {ball.commentary_status === 'unavailable'
                        ? 'AI commentary unavailable (configure GEMINI_API_KEY or GROQ_API_KEY)'
                        : 'AI commentary failed for this delivery'}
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
