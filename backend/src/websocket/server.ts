import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { prisma } from '../config/db';
import { logger } from '../config/logger';
import { eventBus } from '../services/eventBus';
import { serializeBall } from '../utils/serialize';
import type { WsBallEvent, WsServerEvent } from './types';

interface ClientSession {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  mode: 'replaying' | 'live';
  lastBallSeq: number;
  buffer: WsServerEvent[];
  gapFillRunning: boolean;
}

function ballRowToWsEvent(ball: Parameters<typeof serializeBall>[0]): WsBallEvent {
  return {
    type: 'ball',
    ...serializeBall(ball),
  };
}

export class MatchWebSocketServer {
  private wss: WebSocketServer;
  private clientsByMatch = new Map<string, Set<ClientSession>>();
  private busUnsubs = new Map<string, () => void>();
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private upgradeHandler: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  private httpServer: HttpServer;

  constructor(httpServer: HttpServer) {
    this.httpServer = httpServer;
    this.wss = new WebSocketServer({ noServer: true });

    this.upgradeHandler = (req, socket, head) => {
      this.handleUpgrade(req, socket, head).catch((err) => {
        logger.error('WebSocket upgrade error', {
          error: err instanceof Error ? err.message : String(err),
        });
        socket.destroy();
      });
    };

    this.httpServer.on('upgrade', this.upgradeHandler);
    this.wss.on('connection', (ws, req) => {
      this.handleConnection(ws, req).catch((err) => {
        logger.error('WebSocket connection initialization failed', {
          error: err instanceof Error ? err.message : String(err),
        });
        try {
          ws.close(1011, 'Internal server error');
        } catch {
          ws.terminate();
        }
      });
    });

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, 25000);
    this.heartbeatTimer.unref?.();
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const matchId = url.searchParams.get('matchId')?.trim() || '';
    if (!matchId) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\nMissing matchId query parameter');
      socket.destroy();
      return;
    }

    const sinceRaw = url.searchParams.get('since');
    if (sinceRaw !== null && sinceRaw !== '') {
      const parsed = Number(sinceRaw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\nInvalid since query parameter');
        socket.destroy();
        return;
      }
    }

    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\nMatch not found');
      socket.destroy();
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
  }

  private ensureMatchBusSubscription(matchId: string): void {
    if (this.busUnsubs.has(matchId)) return;
    const unsub = eventBus.subscribe(matchId, (event) => {
      this.fanOutEvent(matchId, event);
    });
    this.busUnsubs.set(matchId, unsub);
  }

  private cleanupMatchBusIfEmpty(matchId: string): void {
    const set = this.clientsByMatch.get(matchId);
    if (!set || set.size === 0) {
      this.clientsByMatch.delete(matchId);
      const unsub = this.busUnsubs.get(matchId);
      if (unsub) {
        unsub();
        this.busUnsubs.delete(matchId);
      }
    }
  }

  private registerClient(session: ClientSession): void {
    let set = this.clientsByMatch.get(session.matchId);
    if (!set) {
      set = new Set();
      this.clientsByMatch.set(session.matchId, set);
    }
    set.add(session);
    this.ensureMatchBusSubscription(session.matchId);
  }

  private unregisterClient(session: ClientSession): void {
    const set = this.clientsByMatch.get(session.matchId);
    if (set) {
      set.delete(session);
    }
    this.cleanupMatchBusIfEmpty(session.matchId);
  }

  private sendJson(ws: WebSocket, payload: WsServerEvent): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch (err) {
      logger.warn('WebSocket send failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  private sendRaw(ws: WebSocket, serialized: string): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(serialized);
      return true;
    } catch (err) {
      logger.warn('WebSocket send failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  /**
   * Race-condition-free reconnect replay protocol:
   * 1. Register client immediately in 'replaying' mode so live events buffer.
   * 2. Fetch all persisted deliveries with seq > startSince ordered ASC.
   * 3. Send historical deliveries in strict ascending sequence order.
   * 4. Drain buffered live events in sequence order, deduplicating seq <= lastBallSeq.
   * 5. Switch client to 'live' mode.
   */
  private async handleConnection(ws: WebSocket, req: IncomingMessage): Promise<void> {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const matchId = url.searchParams.get('matchId')!.trim();
    const sinceParam = url.searchParams.get('since');

    let startSince: number;
    if (sinceParam !== null && sinceParam !== '') {
      startSince = Number.parseInt(sinceParam, 10);
    } else {
      const state = await prisma.matchState.findUnique({
        where: { matchId },
        select: { lastSeq: true },
      });
      startSince = state?.lastSeq ?? 0;
    }

    const session: ClientSession = {
      ws,
      matchId,
      isAlive: true,
      mode: 'replaying',
      lastBallSeq: startSince,
      buffer: [],
      gapFillRunning: false,
    };

    // Step 1: Subscribe and buffer live events BEFORE querying history.
    this.registerClient(session);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('close', () => {
      this.unregisterClient(session);
    });

    ws.on('error', (err) => {
      logger.warn('WebSocket client error', { matchId, error: err.message });
      this.unregisterClient(session);
    });

    this.sendJson(ws, {
      type: 'connected',
      matchId,
      replayFrom: startSince,
      serverTime: new Date().toISOString(),
    });

    // Step 2: Query PostgreSQL as the single source of truth for missed balls.
    const missedBalls = await prisma.ball.findMany({
      where: {
        matchId,
        seq: { gt: startSince },
      },
      orderBy: { seq: 'asc' },
    });

    if (ws.readyState !== WebSocket.OPEN) {
      this.unregisterClient(session);
      return;
    }

    // Step 3: Send historical deliveries in strict ascending sequence order.
    for (const ball of missedBalls) {
      if (ws.readyState !== WebSocket.OPEN) {
        this.unregisterClient(session);
        return;
      }
      if (ball.seq <= session.lastBallSeq) continue;
      if (this.sendJson(ws, ballRowToWsEvent(ball))) {
        session.lastBallSeq = ball.seq;
      }
    }

    // Step 4: Drain buffered live events, ordering ball events by seq and deduplicating.
    this.drainBuffer(session);

    // Step 5: Switch to live mode.
    session.mode = 'live';
  }

  private drainBuffer(session: ClientSession): void {
    while (session.buffer.length > 0) {
      if (session.ws.readyState !== WebSocket.OPEN) {
        session.buffer = [];
        return;
      }

      const batch = session.buffer;
      session.buffer = [];

      const ballEvents: WsBallEvent[] = [];
      const otherEvents: WsServerEvent[] = [];

      for (const ev of batch) {
        if (ev.type === 'ball') {
          ballEvents.push(ev);
        } else {
          otherEvents.push(ev);
        }
      }

      ballEvents.sort((a, b) => a.seq - b.seq);

      for (const ballEvent of ballEvents) {
        if (ballEvent.seq <= session.lastBallSeq) {
          continue; // Deduplicate event already sent in historical replay
        }
        if (this.sendJson(session.ws, ballEvent)) {
          session.lastBallSeq = ballEvent.seq;
        }
      }

      for (const other of otherEvents) {
        this.sendJson(session.ws, other);
      }
    }
  }

  private async fillGapAndFlush(session: ClientSession): Promise<void> {
    if (session.gapFillRunning) return;
    session.gapFillRunning = true;
    session.mode = 'replaying';
    try {
      const missing = await prisma.ball.findMany({
        where: {
          matchId: session.matchId,
          seq: { gt: session.lastBallSeq },
        },
        orderBy: { seq: 'asc' },
      });
      for (const ball of missing) {
        if (session.ws.readyState !== WebSocket.OPEN) return;
        if (ball.seq <= session.lastBallSeq) continue;
        if (this.sendJson(session.ws, ballRowToWsEvent(ball))) {
          session.lastBallSeq = ball.seq;
        }
      }
      this.drainBuffer(session);
    } catch (err) {
      logger.error('WebSocket gap fill failed', {
        matchId: session.matchId,
        lastBallSeq: session.lastBallSeq,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      session.mode = 'live';
      session.gapFillRunning = false;
    }
  }

  private fanOutEvent(matchId: string, event: WsServerEvent): void {
    const clients = this.clientsByMatch.get(matchId);
    if (!clients || clients.size === 0) return;

    // Serialize once per match event instead of once per connected client.
    const serialized = JSON.stringify(event);

    for (const session of clients) {
      if (session.ws.readyState !== WebSocket.OPEN) {
        this.unregisterClient(session);
        continue;
      }

      if (session.mode === 'replaying') {
        session.buffer.push(event);
        continue;
      }

      if (event.type === 'ball') {
        // Deduplicate already-delivered sequence numbers.
        if (event.seq <= session.lastBallSeq) {
          continue;
        }
        // If a sequence gap occurred (e.g., transient Redis Pub/Sub jitter/reorder),
        // buffer and fill the gap from PostgreSQL so no delivery is ever skipped.
        if (event.seq > session.lastBallSeq + 1) {
          session.buffer.push(event);
          void this.fillGapAndFlush(session);
          continue;
        }
        if (this.sendRaw(session.ws, serialized)) {
          session.lastBallSeq = event.seq;
        }
      } else {
        this.sendRaw(session.ws, serialized);
      }
    }
  }

  private runHeartbeat(): void {
    for (const clients of this.clientsByMatch.values()) {
      for (const session of clients) {
        if (!session.isAlive) {
          this.unregisterClient(session);
          session.ws.terminate();
          continue;
        }
        session.isAlive = false;
        try {
          session.ws.ping();
        } catch {
          this.unregisterClient(session);
          session.ws.terminate();
        }
      }
    }
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) {
      return this.clientsByMatch.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.clientsByMatch.values()) {
      total += set.size;
    }
    return total;
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.httpServer.off('upgrade', this.upgradeHandler);
    for (const unsub of this.busUnsubs.values()) {
      unsub();
    }
    this.busUnsubs.clear();
    for (const clients of this.clientsByMatch.values()) {
      for (const session of clients) {
        try {
          session.ws.close(1001, 'Server shutting down');
        } catch {
          session.ws.terminate();
        }
      }
    }
    this.clientsByMatch.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
