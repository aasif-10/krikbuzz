import { useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { ApiError, api } from '../services/api';

const QUICK_QUESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'Who has the most wickets?',
  'Last 5 deliveries?',
  'How many extras?',
];

interface AskTurn {
  id: string;
  question: string;
  answer: string;
  refused?: boolean;
  provider?: string;
}

interface AskMatchPanelProps {
  matchId: string;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [error, setError] = useState<string | null>(null);

  const ask = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError(null);

    try {
      const res = await api.askMatch(matchId, trimmed);
      const refused = res.answer.startsWith("I can't answer that");
      setTurns((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random()}`,
          question: trimmed,
          answer: res.answer,
          refused,
          provider: res.provider,
        },
      ]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to query match assistant.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  return (
    <div className="flex h-[460px] flex-col">
      <div className="flex items-center justify-between border-b border-neutral-800 px-4 py-2.5 text-[11px]">
        <span className="font-semibold uppercase tracking-wider text-white">Ask</span>
        <span className="font-mono text-[10px] text-neutral-500">db-grounded</span>
      </div>

      {/* Conversation */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {turns.length === 0 ? (
          <div className="space-y-4 py-4">
            <div className="text-xs leading-relaxed text-neutral-400">
              <p className="font-medium text-white">Query live match records</p>
              <p className="mt-1 text-[11px] text-neutral-500">
                Answers come strictly from PostgreSQL. Out-of-scope trivia is refused.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void ask(q)}
                  className="rounded-md border border-neutral-800 bg-black px-2.5 py-1.5 text-[11px] text-neutral-300 transition hover:border-white hover:text-white"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div key={turn.id} className="space-y-1.5 text-xs">
              <div className="ml-6 rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-white">
                {turn.question}
              </div>
              <div
                className={`mr-4 rounded-md border px-3 py-2 ${
                  turn.refused
                    ? 'border-neutral-700 border-dashed bg-black text-neutral-400'
                    : 'border-neutral-800 bg-black text-neutral-200'
                }`}
              >
                <p className="leading-relaxed">{turn.answer}</p>
                {turn.provider && (
                  <p className="mt-1.5 font-mono text-[9px] uppercase tracking-wider text-neutral-600">
                    {turn.provider}
                  </p>
                )}
              </div>
            </div>
          ))
        )}
        {loading && <div className="mr-8 h-10 animate-pulse rounded bg-neutral-950" />}
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3 mb-2 rounded-md border border-neutral-600 bg-neutral-950 px-2.5 py-1.5 text-[11px] text-white"
        >
          {error}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-neutral-800 p-3"
      >
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={300}
          placeholder="Who is the top scorer?"
          className="flex-1 rounded-md border border-neutral-800 bg-black px-3 py-2 text-xs text-white placeholder-neutral-600 focus:border-white focus:outline-none"
        />
        <button
          type="submit"
          disabled={!question.trim() || loading}
          aria-label="Ask the Match"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-white text-black transition hover:bg-neutral-200 disabled:opacity-30"
        >
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
