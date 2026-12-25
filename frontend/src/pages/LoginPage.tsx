import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../services/api';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to log in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-black px-4 py-10 text-white">
      <Link to="/" className="mb-8 flex items-center gap-2.5 text-white hover:opacity-80">
        <span
          aria-hidden="true"
          className="flex h-7 w-7 items-center justify-center rounded bg-white font-mono text-xs font-bold text-black"
        >
          K
        </span>
        <span className="text-sm font-semibold tracking-tight">
          Krikbuzz <span className="font-normal text-neutral-400">Live</span>
        </span>
      </Link>

      <div className="w-full max-w-sm rounded-lg border border-neutral-800 bg-[#0a0a0a] p-6 sm:p-7">
        <h1 className="text-lg font-semibold tracking-tight text-white">Log in</h1>
        <p className="mt-1 text-xs text-neutral-500">
          Predict overs, join chat, and track your rank.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-email" className="mb-1.5 block text-xs text-neutral-400">
              Email
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
              className="w-full rounded-md border border-neutral-800 bg-black px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1.5 block text-xs text-neutral-400">
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-md border border-neutral-800 bg-black px-3 py-2 text-sm text-white placeholder-neutral-600 focus:border-white focus:outline-none"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-md border border-neutral-600 bg-black p-2.5 text-xs text-white"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-white py-2 text-sm font-semibold text-black transition hover:bg-neutral-200 disabled:opacity-40"
          >
            {submitting ? 'Signing in…' : 'Continue'}
          </button>
        </form>

        <p className="mt-5 text-center text-xs text-neutral-500">
          No account?{' '}
          <Link to="/signup" className="font-medium text-white underline underline-offset-4">
            Sign up
          </Link>
        </p>
      </div>
    </div>
  );
}
