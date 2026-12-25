import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock } from 'lucide-react';
import { ApiError, api } from '../services/api';
import type {
  MatchStateSnapshot,
  OverLockRecord,
  PredictionBucket,
  PredictionItem,
  User,
} from '../types';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5', hint: 'Tight' },
  { value: '6-10', label: '6–10', hint: 'Steady' },
  { value: '11+', label: '11+', hint: 'Big' },
];

interface PredictionPanelProps {
  matchId: string;
  oversPerInnings: number;
  state: MatchStateSnapshot;
  overLocks: OverLockRecord[];
  user: User | null;
  predictions: PredictionItem[];
  onSubmitted: () => void;
}

export function PredictionPanel({
  matchId,
  oversPerInnings,
  state,
  overLocks,
  user,
  predictions,
  onSubmitted,
}: PredictionPanelProps) {
  const lockedSet = new Set(
    overLocks
      .filter((l) => l.cycle === state.cycle && l.innings === state.innings)
      .map((l) => l.over)
  );

  let defaultTargetOver = state.current_over;
  if (lockedSet.has(defaultTargetOver) || state.legal_balls % 6 > 0) {
    defaultTargetOver = state.current_over + 1;
  }
  const targetOver = Math.min(oversPerInnings, defaultTargetOver);

  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const noMoreOversInInnings = defaultTargetOver > oversPerInnings;
  const existingForTarget = predictions.find(
    (p) => p.cycle === state.cycle && p.innings === state.innings && p.over === targetOver
  );
  const isTargetLocked = lockedSet.has(targetOver) || noMoreOversInInnings;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBucket || !user) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      await api.submitPrediction(matchId, {
        innings: state.innings,
        over: targetOver,
        bucket: selectedBucket,
      });
      setSuccess(`Saved ${selectedBucket} runs for Inn ${state.innings}, Over ${targetOver}.`);
      setSelectedBucket(null);
      onSubmitted();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not submit prediction.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="rounded-md border border-neutral-800 bg-black p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
            Next Over
          </h3>
          <span className="font-mono text-[10px] tabular-nums text-neutral-400">
            Inn {state.innings} · Over {targetOver}
          </span>
        </div>
        <p className="mt-1.5 text-[11px] text-neutral-500">
          10 pts exact · 3 pts adjacent · locks on first ball.
        </p>

        {!user ? (
          <div className="mt-3.5 border-t border-neutral-900 pt-3.5 text-center text-xs text-neutral-400">
            <p className="mb-2.5">Sign in to submit predictions.</p>
            <Link
              to="/login"
              className="inline-block rounded-md bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-neutral-200"
            >
              Log in
            </Link>
          </div>
        ) : existingForTarget ? (
          <div className="mt-3 rounded-md border border-neutral-700 bg-neutral-950 p-3 text-xs text-neutral-200">
            Picked <strong className="font-mono text-white">{existingForTarget.bucket}</strong> for
            Over {existingForTarget.over}. Scores when the over completes.
          </div>
        ) : isTargetLocked ? (
          <div className="mt-3 flex items-center gap-2 rounded-md border border-neutral-800 bg-neutral-950 p-3 text-xs text-neutral-400">
            <Lock className="h-3.5 w-3.5 shrink-0 text-neutral-500" aria-hidden="true" />
            <span>
              {noMoreOversInInnings
                ? 'Final over underway. Next innings opens shortly.'
                : `Over ${targetOver} has started and is locked.`}
            </span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-3.5 space-y-3">
            <fieldset>
              <legend className="sr-only">
                Predicted runs for innings {state.innings} over {targetOver}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {BUCKETS.map((b) => {
                  const active = selectedBucket === b.value;
                  return (
                    <button
                      key={b.value}
                      type="button"
                      onClick={() => {
                        setSelectedBucket(b.value);
                        setError(null);
                      }}
                      aria-pressed={active}
                      className={`rounded-md border px-2 py-2.5 text-center transition ${
                        active
                          ? 'border-white bg-white text-black'
                          : 'border-neutral-800 bg-neutral-950 text-neutral-300 hover:border-neutral-500 hover:text-white'
                      }`}
                    >
                      <div className="font-mono text-sm font-bold tabular-nums">{b.label}</div>
                      <div
                        className={`mt-0.5 text-[10px] ${
                          active ? 'text-neutral-700' : 'text-neutral-500'
                        }`}
                      >
                        {b.hint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-neutral-600 bg-neutral-950 px-2.5 py-2 text-xs text-white"
              >
                {error}
              </div>
            )}
            {success && (
              <div
                role="status"
                className="rounded-md border border-neutral-700 bg-neutral-950 px-2.5 py-2 text-xs text-neutral-200"
              >
                {success}
              </div>
            )}

            <button
              type="submit"
              disabled={!selectedBucket || submitting}
              className="w-full rounded-md bg-white py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-30"
            >
              {submitting ? 'Submitting…' : `Lock Over ${targetOver}`}
            </button>
          </form>
        )}
      </div>

      {/* History */}
      {user && (
        <div>
          <h4 className="mb-2 font-mono text-[10px] uppercase tracking-widest text-neutral-500">
            History
          </h4>
          {predictions.length === 0 ? (
            <p className="rounded-md border border-neutral-900 bg-black p-3 text-center text-xs text-neutral-600">
              No predictions yet.
            </p>
          ) : (
            <ul className="max-h-60 divide-y divide-neutral-900 overflow-y-auto rounded-md border border-neutral-800 bg-black text-xs">
              {predictions.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 tabular-nums"
                >
                  <div>
                    <span className="text-neutral-200">
                      Inn {p.innings} · O{p.over}
                    </span>
                    <span className="ml-2 font-mono text-[10px] text-neutral-500">
                      [{p.bucket}]
                    </span>
                  </div>
                  {p.score ? (
                    <span
                      className={`font-mono text-[11px] ${
                        p.score.points === 10
                          ? 'font-bold text-white'
                          : p.score.points === 3
                            ? 'text-neutral-300'
                            : 'text-neutral-600'
                      }`}
                    >
                      +{p.score.points} ({p.score.actual_runs}r)
                    </span>
                  ) : (
                    <span className="font-mono text-[10px] text-neutral-600">pending</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
