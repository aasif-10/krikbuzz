import { Activity, Target, Zap } from 'lucide-react';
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
    return 'bg-rose-500/20 text-rose-300 border-rose-500/50 shadow-rose-500/10';
  }
  if (ball.runs === 6) {
    return 'bg-violet-500/20 text-violet-200 border-violet-500/50 shadow-violet-500/10';
  }
  if (ball.runs === 4) {
    return 'bg-amber-500/20 text-amber-200 border-amber-500/50 shadow-amber-500/10';
  }
  if (ball.extra_type === 'wide' || ball.extra_type === 'noball') {
    return 'bg-sky-500/20 text-sky-200 border-sky-500/40';
  }
  if (ball.extra_type === 'bye' || ball.extra_type === 'legbye') {
    return 'bg-cyan-500/15 text-cyan-200 border-cyan-500/35';
  }
  if (ball.runs === 0) {
    return 'bg-slate-800/90 text-slate-400 border-slate-700/80';
  }
  return 'bg-emerald-500/15 text-emerald-200 border-emerald-500/35';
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
      className="relative overflow-hidden rounded-2xl border border-slate-800/90 bg-gradient-to-br from-[#0f1726] via-[#101b2e] to-[#0c1420] shadow-2xl shadow-black/40"
    >
      {/* Top accent strip */}
      <div className="h-1 w-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-violet-500" />

      <div className="p-4 sm:p-6">
        {/* Meta Row */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                status === 'live'
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                }`}
              />
              {status === 'live' ? 'LIVE' : status.toUpperCase()}
            </span>
            <span className="rounded-md bg-slate-800/90 px-2 py-0.5 font-medium text-slate-300">
              {format} · {oversPerInnings} ov
            </span>
            <span className="rounded-md bg-slate-800/70 px-2 py-0.5 text-slate-400 tabular-nums">
              Innings {state.innings} · Cycle #{state.cycle}
            </span>
          </div>
          <span className="text-slate-400">{venue}</span>
        </div>

        {/* Main Score Row */}
        <div className="grid gap-6 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7">
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-slate-400">
              {title}
            </p>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                {state.batting_team}
              </h1>
              <span className="text-sm font-medium text-slate-400">
                vs <span className="text-slate-200">{state.bowling_team}</span>
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-2" aria-live="polite">
              <span className="font-display text-5xl font-bold tracking-tight text-white tabular-nums sm:text-6xl">
                {state.total_runs}/{state.wickets}
              </span>
              <span className="text-xl font-semibold text-emerald-300 tabular-nums sm:text-2xl">
                ({state.overs} ov)
              </span>
            </div>

            {/* Key Rates Strip */}
            <div className="mt-3 flex flex-wrap items-center gap-3 text-xs sm:text-sm">
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-slate-900/70 px-2.5 py-1">
                <Activity className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span className="text-slate-400">CRR</span>
                <span className="font-bold text-white tabular-nums">
                  {state.run_rate.toFixed(2)}
                </span>
              </div>

              {state.required_run_rate !== null && state.target_runs !== null && (
                <div className="flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1">
                  <Target className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
                  <span className="text-cyan-200">Target</span>
                  <span className="font-bold text-white tabular-nums">{state.target_runs}</span>
                  <span className="text-cyan-300/80">· RRR</span>
                  <span className="font-bold text-cyan-100 tabular-nums">
                    {state.required_run_rate.toFixed(2)}
                  </span>
                </div>
              )}

              <div className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/50 px-2.5 py-1 text-slate-300 tabular-nums">
                <span className="text-slate-400">Extras</span>
                <span className="font-semibold text-white">{state.extras_total}</span>
                <span className="text-[11px] text-slate-500">
                  (wd {state.wides}, nb {state.no_balls}, b {state.byes}, lb {state.leg_byes})
                </span>
              </div>
            </div>

            {runsNeeded !== null && (
              <p className="mt-2.5 text-xs font-medium text-cyan-300 tabular-nums">
                Need {runsNeeded} run{runsNeeded === 1 ? '' : 's'} from {ballsRemaining} ball
                {ballsRemaining === 1 ? '' : 's'}
              </p>
            )}
            {state.last_result_text && (
              <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-amber-300">
                <Zap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Previous: {state.last_result_text}</span>
              </p>
            )}
          </div>

          {/* Active Batters & Bowler Cards */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
            {/* Batters */}
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <span>Batting</span>
                <span>R (B) · 4s/6s · SR</span>
              </div>
              <div className="space-y-1.5 text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-semibold text-white">
                    {state.striker}
                    <span className="ml-1 text-emerald-400" aria-label="On strike">
                      *
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-slate-200">
                    <strong className="text-white">{strikerStats?.runs ?? 0}</strong> (
                    {strikerStats?.balls ?? 0}) · {strikerStats?.fours ?? 0}/
                    {strikerStats?.sixes ?? 0} · {(strikerStats?.strikeRate ?? 0).toFixed(1)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-slate-300">
                  <span className="truncate">{state.non_striker}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-slate-400">
                    <strong className="text-slate-200">{nonStrikerStats?.runs ?? 0}</strong> (
                    {nonStrikerStats?.balls ?? 0}) · {nonStrikerStats?.fours ?? 0}/
                    {nonStrikerStats?.sixes ?? 0} · {(nonStrikerStats?.strikeRate ?? 0).toFixed(1)}
                  </span>
                </div>
              </div>
            </div>

            {/* Current Bowler */}
            <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <span>Bowling</span>
                <span>W-R (O) · ECON</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                <span className="truncate font-semibold text-cyan-200">{state.bowler}</span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-slate-200">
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
        <div className="mt-5 border-t border-slate-800/80 pt-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Recent Balls
            </span>
            {lastTwelve.length === 0 ? (
              <span className="text-xs text-slate-500">Waiting for first delivery...</span>
            ) : (
              lastTwelve.map((ball) => (
                <span
                  key={ball.seq}
                  title={`Over ${ball.over - 1}.${ball.ball}: ${ball.batter} vs ${ball.bowler} (${ball.badge})`}
                  className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-2 font-mono text-xs font-bold tabular-nums shadow-sm ${ballBadgeClasses(
                    ball
                  )}`}
                >
                  {ball.badge}
                </span>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
