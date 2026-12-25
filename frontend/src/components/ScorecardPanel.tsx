import { Sparkles, Trophy } from 'lucide-react';
import type { BatterStats, BowlerStats, InningsSummaryRecord } from '../types';

interface ScorecardPanelProps {
  battingTeam: string;
  bowlingTeam: string;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  inningsSummaries: InningsSummaryRecord[];
}

export function ScorecardPanel({
  battingTeam,
  bowlingTeam,
  batters,
  bowlers,
  extras,
  inningsSummaries,
}: ScorecardPanelProps) {
  return (
    <div className="space-y-5 p-4">
      {/* Batting Table */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-white">{battingTeam} — Batting</h3>
          <span className="text-[11px] text-slate-400 tabular-nums">
            Extras {extras.total} (wd {extras.wides}, nb {extras.noBalls}, b {extras.byes}, lb{' '}
            {extras.legByes})
          </span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/50">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-3 py-2">Batter</th>
                <th className="px-2 py-2 text-right">R</th>
                <th className="px-2 py-2 text-right">B</th>
                <th className="hidden px-2 py-2 text-right sm:table-cell">4s</th>
                <th className="hidden px-2 py-2 text-right sm:table-cell">6s</th>
                <th className="px-3 py-2 text-right">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 tabular-nums">
              {batters.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-5 text-center text-slate-500">
                    No batting stats recorded in this innings yet.
                  </td>
                </tr>
              ) : (
                batters.map((b) => (
                  <tr key={b.name} className="hover:bg-slate-900/40">
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-100">
                        {b.name}
                        {!b.isOut && <span className="ml-1 text-emerald-400">*</span>}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {b.isOut ? b.dismissal : 'not out'}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-bold text-white">{b.runs}</td>
                    <td className="px-2 py-2 text-right text-slate-400">{b.balls}</td>
                    <td className="hidden px-2 py-2 text-right text-slate-400 sm:table-cell">
                      {b.fours}
                    </td>
                    <td className="hidden px-2 py-2 text-right text-slate-400 sm:table-cell">
                      {b.sixes}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-300">
                      {b.strikeRate.toFixed(1)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bowling Table */}
      <div>
        <h3 className="mb-2 font-display text-sm font-bold text-white">{bowlingTeam} — Bowling</h3>
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/50">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-3 py-2">Bowler</th>
                <th className="px-2 py-2 text-right">O</th>
                <th className="hidden px-2 py-2 text-right sm:table-cell">M</th>
                <th className="px-2 py-2 text-right">R</th>
                <th className="px-2 py-2 text-right">W</th>
                <th className="px-3 py-2 text-right">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 tabular-nums">
              {bowlers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-5 text-center text-slate-500">
                    No bowling figures recorded in this innings yet.
                  </td>
                </tr>
              ) : (
                bowlers.map((bw) => (
                  <tr key={bw.name} className="hover:bg-slate-900/40">
                    <td className="px-3 py-2 font-medium text-cyan-200">{bw.name}</td>
                    <td className="px-2 py-2 text-right text-slate-300">{bw.overs}</td>
                    <td className="hidden px-2 py-2 text-right text-slate-400 sm:table-cell">
                      {bw.maidens}
                    </td>
                    <td className="px-2 py-2 text-right text-slate-300">{bw.runs}</td>
                    <td className="px-2 py-2 text-right font-bold text-emerald-300">{bw.wickets}</td>
                    <td className="px-3 py-2 text-right text-slate-300">
                      {bw.economy.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Completed Innings Summaries + 3 AI Highlights */}
      {inningsSummaries.length > 0 && (
        <div>
          <h3 className="mb-2 flex items-center gap-1.5 font-display text-sm font-bold text-white">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
            Completed Innings Highlights
          </h3>
          <div className="space-y-2.5">
            {inningsSummaries.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">
                    Cycle #{s.cycle} · Inn {s.innings}: {s.batting_team}
                  </span>
                  <span className="font-mono font-bold text-emerald-300 tabular-nums">
                    {s.total_runs}/{s.wickets} ({s.overs} ov)
                  </span>
                </div>
                {s.result_text && (
                  <p className="mt-1 font-medium text-amber-300">{s.result_text}</p>
                )}
                {s.highlights && s.highlights.length > 0 && (
                  <ul className="mt-2 space-y-1 border-t border-slate-800/80 pt-2 text-slate-300">
                    {s.highlights.map((h, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Sparkles
                          className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400"
                          aria-hidden="true"
                        />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
