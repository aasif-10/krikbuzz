import { useState } from 'react';
import { Bot, Send, Sparkles } from 'lucide-react';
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
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-2.5 text-[11px]">
        <span className="flex items-center gap-1.5 font-medium text-slate-200">
          <Bot className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          Ask the Match AI
        </span>
        <span className="text-slate-500">DB-grounded · Zero guesses</span>
      </div>

      {/* Conversation Area */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
        {turns.length === 0 ? (
          <div className="space-y-3 py-4">
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-slate-300">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Ask anything about live match stats
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400">
                Every answer is grounded strictly in PostgreSQL match records. Unsupported or
                external trivia questions are explicitly refused.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void ask(q)}
                  className="rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-200"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div key={turn.id} className="space-y-1.5 text-xs">
              <div className="ml-6 rounded-xl rounded-tr-sm border border-slate-700/70 bg-slate-800/80 px-3 py-2 text-slate-100">
                {turn.question}
              </div>
              <div
                className={`mr-4 rounded-xl rounded-tl-sm border px-3 py-2 ${
                  turn.refused
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'border-emerald-500/25 bg-emerald-500/10 text-slate-100'
                }`}
              >
                <p className="leading-relaxed">{turn.answer}</p>
                {turn.provider && (
                  <p className="mt-1 text-[9px] uppercase tracking-wider text-slate-500">
                    source: {turn.provider}
                  </p>
                )}
              </div>
            </div>
          ))
        )}
        {loading && (
          <div className="mr-8 h-10 animate-pulse rounded-xl bg-slate-900/70" />
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3 mb-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          {error}
        </div>
      )}

      {/* Input */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-slate-800/80 p-3">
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
          className="flex-1 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!question.trim() || loading}
          aria-label="Ask the Match"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
