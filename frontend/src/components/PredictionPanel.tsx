import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Lock, Target, AlertTriangle } from 'lucide-react';
import { ApiError, api } from '../services/api';
import type {
  MatchStateSnapshot,
  OverLockRecord,
  PredictionBucket,
  PredictionItem,
  User,
} from '../types';

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5', hint: 'Tight over' },
  { value: '6-10', label: '6–10', hint: 'Steady scoring' },
  { value: '11+', label: '11+', hint: 'Big over' },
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

  // Suggest the next unlocked over in the current innings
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
      setSuccess(`Locked in ${selectedBucket} runs for Innings ${state.innings}, Over ${targetOver}.`);
      setSelectedBucket(null);
      onSubmitted();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not submit prediction. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h3 className="font-display text-sm font-bold text-white">Predict Next Over</h3>
          </div>
          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-300 tabular-nums">
            Inn {state.innings} · Over {targetOver}
          </span>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-400">
          Pick runs scored before the first ball is bowled.{' '}
          <span className="font-semibold text-emerald-300">10 pts</span> exact ·{' '}
          <span className="font-semibold text-amber-300">3 pts</span> adjacent ·{' '}
          <span className="text-slate-500">0 pts</span> miss.
        </p>

        {!user ? (
          <div className="mt-3 rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-center text-xs text-slate-300">
            <p className="mb-2">Sign in to predict overs and climb the leaderboard.</p>
            <Link
              to="/login"
              className="inline-block rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Log in to predict
            </Link>
          </div>
        ) : existingForTarget ? (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>
              You predicted <strong>{existingForTarget.bucket} runs</strong> for Over{' '}
              {existingForTarget.over}. Points score automatically when the over ends.
            </span>
          </div>
        ) : isTargetLocked ? (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            <Lock className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              {noMoreOversInInnings
                ? 'Final over of this innings is underway. Next innings opens shortly.'
                : `Over ${targetOver} has already started and is locked.`}
            </span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-3 space-y-3">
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
                      className={`rounded-xl border px-2 py-2.5 text-center transition ${
                        active
                          ? 'border-emerald-400 bg-emerald-500/20 text-white shadow-sm shadow-emerald-500/20'
                          : 'border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-slate-600 hover:text-white'
                      }`}
                    >
                      <div className="font-display text-sm font-bold tabular-nums">{b.label}</div>
                      <div className="mt-0.5 text-[10px] text-slate-400">{b.hint}</div>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-xs text-rose-200"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
            {success && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-xs text-emerald-200"
              >
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{success}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={!selectedBucket || submitting}
              className="w-full rounded-xl bg-emerald-500 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting ? 'Submitting…' : `Submit Prediction for Over ${targetOver}`}
            </button>
          </form>
        )}
      </div>

      {/* User Prediction History */}
      {user && (
        <div>
          <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Your Predictions
          </h4>
          {predictions.length === 0 ? (
            <p className="rounded-xl border border-slate-800/80 bg-slate-950/40 p-3 text-center text-xs text-slate-500">
              No predictions submitted yet.
            </p>
          ) : (
            <ul className="max-h-60 space-y-1.5 overflow-y-auto pr-1 text-xs">
              {predictions.map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2 tabular-nums"
                >
                  <div>
                    <span className="font-semibold text-slate-200">
                      Inn {p.innings} · Over {p.over}
                    </span>
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {p.bucket}
                    </span>
                  </div>
                  {p.score ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        p.score.points === 10
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : p.score.points === 3
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      +{p.score.points} pts ({p.score.actual_runs} runs)
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-500">Pending</span>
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
