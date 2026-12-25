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
    <div className="space-y-6 p-4 sm:p-5">
      {/* Batting Table */}
      <div>
        <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
            {battingTeam} — Batting
          </h3>
          <span className="font-mono text-[11px] tabular-nums text-neutral-500">
            Extras {extras.total} (wd {extras.wides}, nb {extras.noBalls}, b {extras.byes}, lb{' '}
            {extras.legByes})
          </span>
        </div>
        <div className="overflow-x-auto rounded-md border border-neutral-800 bg-black">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-800 bg-neutral-950 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
              <tr>
                <th className="px-3 py-2 font-medium">Batter</th>
                <th className="px-2 py-2 text-right font-medium">R</th>
                <th className="px-2 py-2 text-right font-medium">B</th>
                <th className="hidden px-2 py-2 text-right font-medium sm:table-cell">4s</th>
                <th className="hidden px-2 py-2 text-right font-medium sm:table-cell">6s</th>
                <th className="px-3 py-2 text-right font-medium">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-900 tabular-nums">
              {batters.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-neutral-600">
                    No batting stats recorded yet.
                  </td>
                </tr>
              ) : (
                batters.map((b) => (
                  <tr key={b.name} className="hover:bg-neutral-950">
                    <td className="px-3 py-2">
                      <div className="font-medium text-white">
                        {b.name}
                        {!b.isOut && <span className="ml-0.5 text-neutral-400">*</span>}
                      </div>
                      <div className="text-[10px] text-neutral-500">
                        {b.isOut ? b.dismissal : 'not out'}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-semibold text-white">
                      {b.runs}
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-neutral-400">{b.balls}</td>
                    <td className="hidden px-2 py-2 text-right font-mono text-neutral-400 sm:table-cell">
                      {b.fours}
                    </td>
                    <td className="hidden px-2 py-2 text-right font-mono text-neutral-400 sm:table-cell">
                      {b.sixes}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-neutral-300">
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
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-white">
          {bowlingTeam} — Bowling
        </h3>
        <div className="overflow-x-auto rounded-md border border-neutral-800 bg-black">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-800 bg-neutral-950 font-mono text-[10px] uppercase tracking-wider text-neutral-500">
              <tr>
                <th className="px-3 py-2 font-medium">Bowler</th>
                <th className="px-2 py-2 text-right font-medium">O</th>
                <th className="hidden px-2 py-2 text-right font-medium sm:table-cell">M</th>
                <th className="px-2 py-2 text-right font-medium">R</th>
                <th className="px-2 py-2 text-right font-medium">W</th>
                <th className="px-3 py-2 text-right font-medium">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-900 tabular-nums">
              {bowlers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-neutral-600">
                    No bowling figures recorded yet.
                  </td>
                </tr>
              ) : (
                bowlers.map((bw) => (
                  <tr key={bw.name} className="hover:bg-neutral-950">
                    <td className="px-3 py-2 font-medium text-white">{bw.name}</td>
                    <td className="px-2 py-2 text-right font-mono text-neutral-300">{bw.overs}</td>
                    <td className="hidden px-2 py-2 text-right font-mono text-neutral-500 sm:table-cell">
                      {bw.maidens}
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-neutral-300">{bw.runs}</td>
                    <td className="px-2 py-2 text-right font-mono font-semibold text-white">
                      {bw.wickets}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-neutral-300">
                      {bw.economy.toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Completed Innings Summaries */}
      {inningsSummaries.length > 0 && (
        <div>
          <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-white">
            Completed Innings
          </h3>
          <div className="space-y-2.5">
            {inningsSummaries.map((s) => (
              <div
                key={s.id}
                className="rounded-md border border-neutral-800 bg-black p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-white">
                    Cycle #{s.cycle} · Inn {s.innings} — {s.batting_team}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-white">
                    {s.total_runs}/{s.wickets} ({s.overs} ov)
                  </span>
                </div>
                {s.result_text && (
                  <p className="mt-1 text-neutral-300">{s.result_text}</p>
                )}
                {s.highlights && s.highlights.length > 0 && (
                  <ul className="mt-2.5 space-y-1 border-t border-neutral-900 pt-2 text-neutral-400">
                    {s.highlights.map((h, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="font-mono text-neutral-600">—</span>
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
