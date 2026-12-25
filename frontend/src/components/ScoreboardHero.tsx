import type { BallRecord, BatterStats, BowlerStats, MatchStateSnapshot } from '../types';

interface ScoreboardHeroProps {
  title: string;
  venue: string;
  format: string;
  oversPerInnings: number;
  status: 'live' | 'paused' | 'completed';
  state: MatchStateSnapshot;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  recentBalls: BallRecord[];
}

export function ballBadgeClasses(ball: Pick<BallRecord, 'is_wicket' | 'runs' | 'extra_type'>): string {
  if (ball.is_wicket) {
    return 'bg-white text-black border-white ring-1 ring-white ring-offset-2 ring-offset-[#0a0a0a] font-bold';
  }
  if (ball.runs === 6) {
    return 'bg-white text-black border-white font-bold';
  }
  if (ball.runs === 4) {
    return 'bg-neutral-900 text-white border-white/80 font-bold';
  }
  if (ball.extra_type === 'wide' || ball.extra_type === 'noball') {
    return 'bg-black text-neutral-300 border-dashed border-neutral-500';
  }
  if (ball.extra_type === 'bye' || ball.extra_type === 'legbye') {
    return 'bg-black text-neutral-300 border-dashed border-neutral-600';
  }
  if (ball.runs === 0) {
    return 'bg-black text-neutral-500 border-neutral-800';
  }
  return 'bg-neutral-900 text-neutral-100 border-neutral-700';
}

export function ScoreboardHero({
  title,
  venue,
  format,
  oversPerInnings,
  status,
  state,
  batters,
  bowlers,
  recentBalls,
}: ScoreboardHeroProps) {
  const strikerStats = batters.find((b) => b.name === state.striker);
  const nonStrikerStats = batters.find((b) => b.name === state.non_striker);
  const bowlerStats = bowlers.find((bw) => bw.name === state.bowler);

  const lastTwelve = recentBalls.slice(-12);
  const runsNeeded =
    state.innings === 2 && state.target_runs !== null
      ? Math.max(0, state.target_runs - state.total_runs)
      : null;
  const ballsRemaining = Math.max(0, oversPerInnings * 6 - state.legal_balls);

  return (
    <section
      aria-label="Live cricket scoreboard"
      className="rounded-lg border border-neutral-800 bg-[#0a0a0a]"
    >
      <div className="p-5 sm:p-6">
        {/* Meta Row */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-white">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status === 'live' ? 'bg-white animate-pulse' : 'border border-neutral-400 bg-transparent'
                }`}
              />
              {status === 'live' ? 'LIVE' : status.toUpperCase()}
            </span>
            <span className="text-neutral-700">/</span>
            <span>
              {format} · {oversPerInnings} ov
            </span>
            <span className="text-neutral-700">/</span>
            <span className="tabular-nums">
              Innings {state.innings} · Cycle #{state.cycle}
            </span>
          </div>
          <span className="text-neutral-500">{venue}</span>
        </div>

        {/* Main Score + Active Players */}
        <div className="grid gap-6 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <p className="text-xs text-neutral-500">{title}</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h1 className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
                {state.batting_team}
              </h1>
              <span className="text-sm text-neutral-500">
                vs <span className="text-neutral-300">{state.bowling_team}</span>
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-baseline gap-x-4 gap-y-1" aria-live="polite">
              <span className="font-mono text-5xl font-bold tracking-tight text-white tabular-nums sm:text-6xl">
                {state.total_runs}/{state.wickets}
              </span>
              <span className="font-mono text-lg font-medium text-neutral-400 tabular-nums sm:text-xl">
                {state.overs} ov
              </span>
            </div>

            {/* Key Metrics Row */}
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-neutral-900 pt-3.5 text-xs tabular-nums">
              <div>
                <span className="text-neutral-500">CRR </span>
                <span className="font-mono font-semibold text-white">
                  {state.run_rate.toFixed(2)}
                </span>
              </div>

              {state.required_run_rate !== null && state.target_runs !== null && (
                <>
                  <div>
                    <span className="text-neutral-500">Target </span>
                    <span className="font-mono font-semibold text-white">{state.target_runs}</span>
                  </div>
                  <div>
                    <span className="text-neutral-500">RRR </span>
                    <span className="font-mono font-semibold text-white">
                      {state.required_run_rate.toFixed(2)}
                    </span>
                  </div>
                </>
              )}

              <div>
                <span className="text-neutral-500">Extras </span>
                <span className="font-mono font-medium text-neutral-200">{state.extras_total}</span>
                <span className="ml-1 text-[11px] text-neutral-600">
                  (wd {state.wides}, nb {state.no_balls}, b {state.byes}, lb {state.leg_byes})
                </span>
              </div>
            </div>

            {runsNeeded !== null && (
              <p className="mt-2 font-mono text-[11px] text-neutral-300 tabular-nums">
                Need {runsNeeded} run{runsNeeded === 1 ? '' : 's'} from {ballsRemaining} ball
                {ballsRemaining === 1 ? '' : 's'}
              </p>
            )}
            {state.last_result_text && (
              <p className="mt-2 text-[11px] text-neutral-400">
                Prev: <span className="text-neutral-200">{state.last_result_text}</span>
              </p>
            )}
          </div>

          {/* Active Crease Info */}
          <div className="grid gap-3 sm:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
            <div className="rounded-md border border-neutral-800/90 bg-black p-3">
              <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                <span>Batting</span>
                <span>R (B) · 4s/6s · SR</span>
              </div>
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-white">
                    {state.striker}
                    <span className="ml-0.5 text-neutral-400" aria-label="On strike">
                      *
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-neutral-300">
                    <strong className="text-white">{strikerStats?.runs ?? 0}</strong> (
                    {strikerStats?.balls ?? 0}) · {strikerStats?.fours ?? 0}/
                    {strikerStats?.sixes ?? 0} · {(strikerStats?.strikeRate ?? 0).toFixed(1)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-neutral-400">
                  <span className="truncate">{state.non_striker}</span>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-neutral-500">
                    <strong className="text-neutral-300">{nonStrikerStats?.runs ?? 0}</strong> (
                    {nonStrikerStats?.balls ?? 0}) · {nonStrikerStats?.fours ?? 0}/
                    {nonStrikerStats?.sixes ?? 0} · {(nonStrikerStats?.strikeRate ?? 0).toFixed(1)}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-md border border-neutral-800/90 bg-black p-3">
              <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                <span>Bowling</span>
                <span>W-R (O) · ECON</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-semibold text-white">{state.bowler}</span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-neutral-300">
                  <strong className="text-white">
                    {bowlerStats?.wickets ?? 0}-{bowlerStats?.runs ?? 0}
                  </strong>{' '}
                  ({bowlerStats?.overs ?? '0.0'}) · {(bowlerStats?.economy ?? 0).toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Recent Deliveries Strip */}
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-neutral-800/90 pt-4">
          <span className="mr-1.5 font-mono text-[10px] uppercase tracking-widest text-neutral-500">
            Recent
          </span>
          {lastTwelve.length === 0 ? (
            <span className="text-xs text-neutral-600">Waiting for first delivery…</span>
          ) : (
            lastTwelve.map((ball) => (
              <span
                key={ball.seq}
                title={`Over ${ball.over - 1}.${ball.ball}: ${ball.batter} vs ${ball.bowler} (${ball.badge})`}
                className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full border px-2 font-mono text-[11px] tabular-nums ${ballBadgeClasses(
                  ball
                )}`}
              >
                {ball.badge}
              </span>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
