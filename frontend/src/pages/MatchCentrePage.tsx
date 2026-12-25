import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  ClipboardList,
  MessageSquare,
  RefreshCw,
  Target,
  Trophy,
  AlertCircle,
} from 'lucide-react';
import { AskMatchPanel } from '../components/AskMatchPanel';
import { BallFeed } from '../components/BallFeed';
import { ChatPanel } from '../components/ChatPanel';
import { Header } from '../components/Header';
import { LeaderboardPanel } from '../components/LeaderboardPanel';
import { PredictionPanel } from '../components/PredictionPanel';
import { ScoreboardHero } from '../components/ScoreboardHero';
import { ScorecardPanel } from '../components/ScorecardPanel';
import { useAuth } from '../context/AuthContext';
import { useMatchSocket } from '../hooks/useMatchSocket';
import { api } from '../services/api';
import type {
  BallRecord,
  ChatMessageItem,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchStateSnapshot,
  OverLockRecord,
  WsBallMessage,
  WsChatMessage,
  WsCommentaryMessage,
  WsInningsSummaryMessage,
  WsLeaderboardMessage,
  WsMatchStatusMessage,
} from '../types';

type FeedTab = 'commentary' | 'scorecard';
type SideTab = 'predict' | 'leaderboard' | 'chat' | 'ask';

export function MatchCentrePage() {
  const { user, logout } = useAuth();
  const queryClient = useQueryClient();

  const [matchId, setMatchId] = useState('demo');
  const [feedTab, setFeedTab] = useState<FeedTab>('commentary');
  const [sideTab, setSideTab] = useState<SideTab>('predict');

  // Live reactive state hydrated from PostgreSQL REST API and updated in real time via WS
  const [liveState, setLiveState] = useState<MatchStateSnapshot | null>(null);
  const [matchStatus, setMatchStatus] = useState<'live' | 'paused' | 'completed'>('live');
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [overLocks, setOverLocks] = useState<OverLockRecord[]>([]);
  const [inningsSummaries, setInningsSummaries] = useState<InningsSummaryRecord[]>([]);
  const [hydratedSeq, setHydratedSeq] = useState<number>(0);

  const matchDetailRefetchTimer = useRef<number | null>(null);

  const matchesQuery = useQuery({
    queryKey: ['matches'],
    queryFn: () => api.listMatches(),
    staleTime: 15_000,
  });

  const detailQuery = useQuery({
    queryKey: ['match-detail', matchId],
    queryFn: () => api.getMatch(matchId),
    staleTime: 2_000,
  });

  const leaderboardQuery = useQuery({
    queryKey: ['leaderboard', matchId],
    queryFn: () => api.getLeaderboard(matchId),
    staleTime: 10_000,
  });

  const chatQuery = useQuery({
    queryKey: ['chat', matchId],
    queryFn: () => api.getChat(matchId, 60),
    staleTime: 10_000,
  });

  const myPredictionsQuery = useQuery({
    queryKey: ['my-predictions', matchId, user?.id],
    queryFn: () => api.getMyPredictions(matchId),
    enabled: Boolean(user),
    staleTime: 5_000,
  });

  // Reset local buffers when switching matches
  useEffect(() => {
    setLiveState(null);
    setBalls([]);
    setChatMessages([]);
    setLeaderboard([]);
    setOverLocks([]);
    setInningsSummaries([]);
    setHydratedSeq(0);
  }, [matchId]);

  // Hydrate state from match detail REST snapshot
  useEffect(() => {
    const data = detailQuery.data;
    if (!data) return;
    setMatchStatus(data.status);
    setInningsSummaries(data.innings_summaries);
    setOverLocks(data.over_locks);

    if (data.state) {
      setLiveState((prev) => {
        if (!prev || data.state!.last_seq >= prev.last_seq) {
          return data.state;
        }
        return prev;
      });
      setHydratedSeq((prev) => Math.max(prev, data.state!.last_seq));
    }

    if (data.recent_balls.length > 0) {
      setBalls((prev) => {
        const bySeq = new Map<number, BallRecord>();
        for (const b of prev) bySeq.set(b.seq, b);
        for (const b of data.recent_balls) {
          const existing = bySeq.get(b.seq);
          // Prefer whichever record already has commentary generated
          if (!existing || (existing.commentary_status === 'pending' && b.commentary_status !== 'pending')) {
            bySeq.set(b.seq, b);
          }
        }
        return Array.from(bySeq.values())
          .sort((a, b) => a.seq - b.seq)
          .slice(-150);
      });
    }
  }, [detailQuery.data]);

  useEffect(() => {
    if (leaderboardQuery.data) {
      setLeaderboard(leaderboardQuery.data.leaderboard);
    }
  }, [leaderboardQuery.data]);

  useEffect(() => {
    if (chatQuery.data) {
      setChatMessages(chatQuery.data.messages);
    }
  }, [chatQuery.data]);

  const scheduleScorecardRefresh = useCallback(() => {
    if (matchDetailRefetchTimer.current !== null) return;
    matchDetailRefetchTimer.current = window.setTimeout(() => {
      matchDetailRefetchTimer.current = null;
      void queryClient.invalidateQueries({ queryKey: ['match-detail', matchId] });
    }, 350);
  }, [matchId, queryClient]);

  useEffect(() => {
    return () => {
      if (matchDetailRefetchTimer.current !== null) {
        window.clearTimeout(matchDetailRefetchTimer.current);
      }
    };
  }, []);

  const handleBall = useCallback(
    (ball: WsBallMessage) => {
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [...prev, ball].sort((a, b) => a.seq - b.seq).slice(-150);
      });

      // Immediately update scoreboard from WebSocket payload (zero REST delay)
      setLiveState((prev) => {
        const nextLegal = ball.score_legal_balls;
        return {
          cycle: ball.cycle,
          last_seq: ball.seq,
          innings: ball.innings,
          batting_team: ball.batting_team ?? prev?.batting_team ?? 'Batting Team',
          bowling_team: ball.bowling_team ?? prev?.bowling_team ?? 'Bowling Team',
          total_runs: ball.score_total,
          wickets: ball.score_wickets,
          legal_balls: nextLegal,
          overs: ball.overs,
          current_over: Math.floor(nextLegal / 6) + 1,
          run_rate: ball.run_rate,
          required_run_rate:
            ball.required_run_rate !== undefined
              ? ball.required_run_rate
              : prev?.required_run_rate ?? null,
          target_runs: ball.target_runs !== undefined ? ball.target_runs : prev?.target_runs ?? null,
          extras_total: ball.extras_total ?? prev?.extras_total ?? 0,
          wides: ball.wides ?? prev?.wides ?? 0,
          no_balls: ball.no_balls ?? prev?.no_balls ?? 0,
          byes: ball.byes ?? prev?.byes ?? 0,
          leg_byes: ball.leg_byes ?? prev?.leg_byes ?? 0,
          striker: ball.striker ?? prev?.striker ?? ball.batter,
          non_striker: ball.non_striker ?? prev?.non_striker ?? '',
          bowler: ball.current_bowler ?? prev?.bowler ?? ball.bowler,
          last_result_text:
            ball.last_result_text !== undefined
              ? ball.last_result_text
              : prev?.last_result_text ?? null,
          updated_at: ball.created_at,
        };
      });

      // Immediately lock this over locally so PredictionPanel updates instantaneously
      setOverLocks((prev) => {
        const exists = prev.some(
          (l) => l.cycle === ball.cycle && l.innings === ball.innings && l.over === ball.over
        );
        if (exists) return prev;
        return [
          ...prev,
          {
            cycle: ball.cycle,
            innings: ball.innings,
            over: ball.over,
            locked_at: ball.created_at,
            completed_at: null,
            actual_runs: null,
            actual_bucket: null,
          },
        ];
      });

      // Quietly refresh backend-authoritative batting/bowling scorecard
      scheduleScorecardRefresh();
    },
    [scheduleScorecardRefresh]
  );

  const handleCommentary = useCallback((event: WsCommentaryMessage) => {
    setBalls((prev) =>
      prev.map((b) =>
        b.seq === event.seq
          ? {
              ...b,
              commentary: event.commentary,
              commentary_status: event.commentary_status,
            }
          : b
      )
    );
  }, []);

  const handleChat = useCallback((event: WsChatMessage) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === event.message.id)) return prev;
      return [...prev, event.message].slice(-200);
    });
  }, []);

  const handleLeaderboard = useCallback(
    (event: WsLeaderboardMessage) => {
      setLeaderboard(event.leaderboard);
      void queryClient.invalidateQueries({ queryKey: ['my-predictions', matchId, user?.id] });
    },
    [matchId, queryClient, user?.id]
  );

  const handleInningsSummary = useCallback((event: WsInningsSummaryMessage) => {
    setInningsSummaries((prev) => {
      const nextItem: InningsSummaryRecord = {
        id: `${event.cycle}-${event.innings}`,
        cycle: event.cycle,
        innings: event.innings,
        batting_team: event.battingTeam,
        bowling_team: event.bowlingTeam,
        total_runs: event.totalRuns,
        wickets: event.wickets,
        overs: event.overs,
        extras_total: 0,
        result_text: event.resultText,
        highlights: event.highlights,
        completed_at: new Date().toISOString(),
      };
      const filtered = prev.filter(
        (s) => !(s.cycle === event.cycle && s.innings === event.innings)
      );
      return [nextItem, ...filtered].slice(0, 6);
    });
  }, []);

  const handleMatchStatus = useCallback((event: WsMatchStatusMessage) => {
    setMatchStatus(event.status);
  }, []);

  const socketHandlers = useMemo(
    () => ({
      onBall: handleBall,
      onCommentary: handleCommentary,
      onChat: handleChat,
      onLeaderboard: handleLeaderboard,
      onInningsSummary: handleInningsSummary,
      onMatchStatus: handleMatchStatus,
    }),
    [
      handleBall,
      handleCommentary,
      handleChat,
      handleLeaderboard,
      handleInningsSummary,
      handleMatchStatus,
    ]
  );

  // Start WebSocket only after initial match hydration completes so we pass accurate `since`
  const ws = useMatchSocket(
    matchId,
    Boolean(detailQuery.data),
    hydratedSeq,
    socketHandlers
  );

  const simMutation = useMutation({
    mutationFn: (action: 'start' | 'pause') => api.simulate(matchId, action),
    onSuccess: (res) => {
      if (res.status === 'live' || res.status === 'paused') {
        setMatchStatus(res.status);
      }
      void queryClient.invalidateQueries({ queryKey: ['match-detail', matchId] });
    },
  });

  const matchDetail = detailQuery.data;
  const activeState = liveState ?? matchDetail?.state ?? null;
  const recentForInnings = useMemo(() => {
    if (!activeState) return balls;
    return balls.filter(
      (b) => b.cycle === activeState.cycle && b.innings === activeState.innings
    );
  }, [activeState, balls]);

  const sideTabs: Array<{ id: SideTab; label: string; icon: typeof Target }> = [
    { id: 'predict', label: 'Predict', icon: Target },
    { id: 'leaderboard', label: 'Ranks', icon: Trophy },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'ask', label: 'Ask AI', icon: Bot },
  ];

  return (
    <div className="min-h-screen flex flex-col">
      <Header
        matches={matchesQuery.data?.matches ?? []}
        activeMatchId={matchId}
        onSelectMatch={setMatchId}
        matchStatus={matchStatus}
        connectionStatus={ws.status}
        reconnectAttempt={ws.reconnectAttempt}
        lastSeq={ws.lastSeq}
        onManualReconnect={ws.manualReconnect}
        user={user}
        onLogout={logout}
        onToggleSimulation={
          user?.role === 'admin' ? (action) => simMutation.mutate(action) : undefined
        }
        isSimPending={simMutation.isPending}
      />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-4 sm:px-6 sm:py-6">
        {/* Error state if backend is unreachable */}
        {detailQuery.isError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200"
          >
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-5 w-5 shrink-0 text-rose-400" aria-hidden="true" />
              <span>
                Unable to load live match data from the backend API. Ensure PostgreSQL and the
                backend server are running.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void detailQuery.refetch()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        )}

        {/* Loading skeleton for hero scoreboard */}
        {detailQuery.isLoading && !activeState ? (
          <div className="mb-6 h-56 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60" />
        ) : matchDetail && activeState ? (
          <div className="mb-6">
            <ScoreboardHero
              title={matchDetail.title}
              venue={matchDetail.venue}
              format={matchDetail.format}
              oversPerInnings={matchDetail.overs_per_innings}
              status={matchStatus}
              state={activeState}
              batters={matchDetail.scorecard.batters}
              bowlers={matchDetail.scorecard.bowlers}
              recentBalls={recentForInnings}
            />
          </div>
        ) : null}

        {/* Main Responsive Grid */}
        <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
          {/* Left / Primary: Ball-by-Ball Commentary & Scorecard */}
          <section className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0e141f]/90 shadow-xl lg:col-span-7 xl:col-span-8">
            <div
              role="tablist"
              aria-label="Match centre primary views"
              className="flex items-center justify-between border-b border-slate-800/80 bg-slate-950/50 px-2 pt-2"
            >
              <div className="flex gap-1">
                <button
                  type="button"
                  role="tab"
                  aria-selected={feedTab === 'commentary'}
                  onClick={() => setFeedTab('commentary')}
                  className={`flex items-center gap-1.5 rounded-t-xl border-b-2 px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
                    feedTab === 'commentary'
                      ? 'border-emerald-400 bg-slate-900/80 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  Live Commentary
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={feedTab === 'scorecard'}
                  onClick={() => setFeedTab('scorecard')}
                  className={`flex items-center gap-1.5 rounded-t-xl border-b-2 px-4 py-2.5 text-xs font-semibold transition sm:text-sm ${
                    feedTab === 'scorecard'
                      ? 'border-emerald-400 bg-slate-900/80 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ClipboardList className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                  Scorecard
                </button>
              </div>
              <span className="hidden pr-3 text-[11px] font-mono text-slate-500 tabular-nums sm:inline">
                {balls.length} ball{balls.length === 1 ? '' : 's'} loaded
              </span>
            </div>

            {feedTab === 'commentary' ? (
              <div className="max-h-[620px] overflow-y-auto">
                <BallFeed balls={balls} isLoading={detailQuery.isLoading && balls.length === 0} />
              </div>
            ) : matchDetail && activeState ? (
              <ScorecardPanel
                battingTeam={activeState.batting_team}
                bowlingTeam={activeState.bowling_team}
                batters={matchDetail.scorecard.batters}
                bowlers={matchDetail.scorecard.bowlers}
                extras={matchDetail.scorecard.extras}
                inningsSummaries={inningsSummaries}
              />
            ) : (
              <div className="p-8 text-center text-xs text-slate-500">
                Scorecard unavailable until match loads.
              </div>
            )}
          </section>

          {/* Right / Interactive Companion Panel: Predict, Leaderboard, Chat, Ask AI */}
          <aside className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0e141f]/90 shadow-xl lg:sticky lg:top-20 lg:col-span-5 xl:col-span-4">
            <div
              role="tablist"
              aria-label="Interactive match tools"
              className="grid grid-cols-4 border-b border-slate-800/80 bg-slate-950/60"
            >
              {sideTabs.map(({ id, label, icon: Icon }) => {
                const active = sideTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSideTab(id)}
                    className={`flex flex-col items-center justify-center gap-1 border-b-2 py-2.5 text-[11px] font-semibold transition sm:flex-row sm:gap-1.5 ${
                      active
                        ? 'border-emerald-400 bg-slate-900/80 text-white'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {sideTab === 'predict' &&
              (matchDetail && activeState ? (
                <PredictionPanel
                  matchId={matchId}
                  oversPerInnings={matchDetail.overs_per_innings}
                  state={activeState}
                  overLocks={overLocks}
                  user={user}
                  predictions={myPredictionsQuery.data?.predictions ?? []}
                  onSubmitted={() =>
                    void queryClient.invalidateQueries({
                      queryKey: ['my-predictions', matchId, user?.id],
                    })
                  }
                />
              ) : (
                <div className="p-6 text-center text-xs text-slate-500">
                  Loading prediction window…
                </div>
              ))}

            {sideTab === 'leaderboard' && (
              <LeaderboardPanel
                entries={leaderboard}
                currentUserId={user?.id}
                isLoading={leaderboardQuery.isLoading && leaderboard.length === 0}
              />
            )}

            {sideTab === 'chat' && (
              <ChatPanel
                matchId={matchId}
                messages={chatMessages}
                user={user}
                isLoading={chatQuery.isLoading && chatMessages.length === 0}
              />
            )}

            {sideTab === 'ask' && <AskMatchPanel matchId={matchId} />}
          </aside>
        </div>
      </main>

      <footer className="mt-8 border-t border-slate-900 py-4 text-center text-[11px] text-slate-500">
        Krikbuzz Live · PostgreSQL source of truth · Native WebSocket replay at{' '}
        <code className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-400">/ws</code>
      </footer>
    </div>
  );
}
