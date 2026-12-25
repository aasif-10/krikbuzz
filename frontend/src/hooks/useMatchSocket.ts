import { useEffect, useRef, useState } from 'react';
import { buildWsUrl } from '../services/api';
import type {
  WsBallMessage,
  WsChatMessage,
  WsCommentaryMessage,
  WsConnectionStatus,
  WsEvent,
  WsInningsSummaryMessage,
  WsLeaderboardMessage,
  WsMatchStatusMessage,
} from '../types';

export interface MatchSocketHandlers {
  onBall: (ball: WsBallMessage) => void;
  onCommentary: (event: WsCommentaryMessage) => void;
  onChat: (event: WsChatMessage) => void;
  onLeaderboard: (event: WsLeaderboardMessage) => void;
  onInningsSummary: (event: WsInningsSummaryMessage) => void;
  onMatchStatus: (event: WsMatchStatusMessage) => void;
}

/**
 * Native WebSocket client with:
 * - Last-seen sequence tracking (`lastSeqRef`)
 * - Automatic reconnect with capped exponential backoff + jitter
 * - Seamless missed-ball replay via `/ws?matchId=...&since=<lastSeq>`
 * - Client-side dedup guard for `seq <= lastSeqRef.current`
 * - Honest three-state status: connected | reconnecting | disconnected
 */
export function useMatchSocket(
  matchId: string,
  enabled: boolean,
  initialSeq: number,
  handlers: MatchSocketHandlers
): {
  status: WsConnectionStatus;
  lastSeq: number;
  reconnectAttempt: number;
  manualReconnect: () => void;
} {
  const [status, setStatus] = useState<WsConnectionStatus>('disconnected');
  const [lastSeq, setLastSeq] = useState<number>(initialSeq);
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);

  const lastSeqRef = useRef<number>(initialSeq);
  const handlersRef = useRef<MatchSocketHandlers>(handlers);
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const attemptRef = useRef<number>(0);
  const unmountedRef = useRef<boolean>(false);
  const connectFnRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  useEffect(() => {
    if (initialSeq > lastSeqRef.current) {
      lastSeqRef.current = initialSeq;
      setLastSeq(initialSeq);
    }
  }, [initialSeq]);

  useEffect(() => {
    if (!enabled || !matchId) {
      setStatus('disconnected');
      return;
    }

    unmountedRef.current = false;

    const clearRetry = () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };

    const connect = () => {
      if (unmountedRef.current) return;
      clearRetry();

      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }

      if (attemptRef.current > 0) {
        setStatus('reconnecting');
      }

      const url = buildWsUrl(matchId, lastSeqRef.current);
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) return;
        attemptRef.current = 0;
        setReconnectAttempt(0);
        setStatus('connected');
      };

      ws.onmessage = (msgEvent) => {
        if (unmountedRef.current) return;
        try {
          const event = JSON.parse(String(msgEvent.data)) as WsEvent;
          switch (event.type) {
            case 'ball':
              if (event.seq <= lastSeqRef.current) return; // Deduplicate strictly
              lastSeqRef.current = event.seq;
              setLastSeq(event.seq);
              handlersRef.current.onBall(event);
              break;
            case 'commentary':
              handlersRef.current.onCommentary(event);
              break;
            case 'chat':
              handlersRef.current.onChat(event);
              break;
            case 'leaderboard':
              handlersRef.current.onLeaderboard(event);
              break;
            case 'innings_summary':
              handlersRef.current.onInningsSummary(event);
              break;
            case 'match_status':
              handlersRef.current.onMatchStatus(event);
              break;
            default:
              break;
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        // Error is followed by onclose which manages backoff reconnect
      };

      ws.onclose = () => {
        if (unmountedRef.current) return;
        attemptRef.current += 1;
        setReconnectAttempt(attemptRef.current);

        if (attemptRef.current > 12) {
          setStatus('disconnected');
        } else {
          setStatus('reconnecting');
        }

        const baseDelay = Math.min(8000, 500 * 2 ** Math.min(attemptRef.current - 1, 4));
        const jitter = Math.floor(Math.random() * 250);
        retryTimerRef.current = window.setTimeout(() => {
          connect();
        }, baseDelay + jitter);
      };
    };

    connectFnRef.current = connect;
    connect();

    const handleOnline = () => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) {
        attemptRef.current = 1;
        setReconnectAttempt(1);
        setStatus('reconnecting');
        connect();
      }
    };
    const handleOffline = () => {
      setStatus('disconnected');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      unmountedRef.current = true;
      clearRetry();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [matchId, enabled]);

  const manualReconnect = () => {
    attemptRef.current = 1;
    setReconnectAttempt(1);
    setStatus('reconnecting');
    connectFnRef.current?.();
  };

  return { status, lastSeq, reconnectAttempt, manualReconnect };
}
