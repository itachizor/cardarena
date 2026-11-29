/**
 * Realtime client. Authenticates with the session token as the first message
 * (never in the URL), validates nothing it does not need to, and reconnects with
 * bounded exponential backoff. The server re-sends authoritative state after a
 * reconnect; the client never patches game state locally.
 */
import type { ClientEventType, RoomState, ServerMessage } from '@cardarena/protocol';
import { onSessionChange } from './session.js';

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface RealtimeHandlers {
  onHello?: (payload: { userId: string; displayName: string }) => void;
  onRoomState?: (payload: { room: RoomState; view: any }) => void;
  onServerError?: (payload: { code: string; message: string; requestId?: string }) => void;
  onConnectionState?: (state: ConnectionState, attempt: number) => void;
  onFatal?: (reason: string) => void;
}

const MAX_RECONNECT_ATTEMPTS = 8;

const activeClients = new Set<RealtimeClient>();

export function getActiveRealtimeClientCountForTest(): number {
  return activeClients.size;
}

export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function wsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export class RealtimeClient {
  private socket: WebSocket | null = null;
  private token: string | null = null;
  private attempts = 0;
  private reconnectTimer: number | null = null;
  private closedByUser = false;
  private state: ConnectionState = 'idle';
  private authenticated = false;
  private unsubscribeSession: (() => void) | null = null;

  constructor(private readonly handlers: RealtimeHandlers = {}) {}

  getState(): ConnectionState {
    return this.state;
  }

  hasPendingReconnectTimer(): boolean {
    return this.reconnectTimer !== null;
  }

  connect(token: string): void {
    this.clearReconnectTimer();
    this.disposeSocket('reconnecting');
    this.token = token;
    this.attempts = 0;
    this.closedByUser = false;
    activeClients.add(this);
    this.unsubscribeSession?.();
    this.unsubscribeSession = onSessionChange((session) => {
      if (!session || session.token !== this.token) {
        this.close();
      }
    });
    this.open();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private disposeSocket(reason: string): void {
    if (!this.socket) return;
    const prev = this.socket;
    this.socket = null;
    this.authenticated = false;
    try {
      prev.close(1000, reason);
    } catch {
      // Ignore close errors on already-closing sockets.
    }
  }

  private setState(state: ConnectionState): void {
    this.state = state;
    this.handlers.onConnectionState?.(state, this.attempts);
  }

  private open(): void {
    if (this.closedByUser || !this.token) return;
    this.clearReconnectTimer();
    this.disposeSocket('replaced');
    this.setState(this.attempts === 0 ? 'connecting' : 'reconnecting');
    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl());
    } catch (error) {
      this.scheduleReconnect(`Failed to open socket: ${(error as Error).message}`);
      return;
    }
    this.socket = socket;
    this.authenticated = false;

    socket.addEventListener('open', () => {
      if (this.socket !== socket || this.closedByUser) return;
      this.setState('open');
      // Auth must be the first frame on every connection, including the first.
      this.authenticate();
    });

    socket.addEventListener('message', (event) => {
      if (this.socket !== socket || this.closedByUser) return;
      if (typeof event.data !== 'string') return;
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data) as ServerMessage;
      } catch {
        return;
      }
      this.handleMessage(message);
    });

    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.authenticated = false;
      if (this.closedByUser) {
        this.setState('closed');
        return;
      }
      if (event.code === 4001) {
        activeClients.delete(this);
        this.setState('closed');
        this.handlers.onFatal?.('Session expired. Sign in again.');
        return;
      }
      if (event.code === 4009) {
        activeClients.delete(this);
        this.setState('closed');
        this.handlers.onFatal?.('Session opened in another tab or device.');
        return;
      }
      this.scheduleReconnect(`Socket closed (${event.code})`);
    });

    socket.addEventListener('error', () => {
      // The close event that follows drives the reconnect logic.
    });
  }

  private handleMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'hello':
        this.authenticated = true;
        this.attempts = 0;
        this.handlers.onHello?.(message.payload);
        break;
      case 'room.state':
        this.handlers.onRoomState?.(message.payload);
        break;
      case 'error':
        this.handlers.onServerError?.(message.payload);
        break;
      case 'pong':
        break;
      default:
        break;
    }
  }

  private scheduleReconnect(reason: string): void {
    if (this.closedByUser) return;
    this.clearReconnectTimer();
    if (this.attempts >= MAX_RECONNECT_ATTEMPTS) {
      activeClients.delete(this);
      this.setState('closed');
      this.handlers.onFatal?.(`Connection lost: ${reason}`);
      return;
    }
    this.attempts += 1;
    const delay = Math.min(8_000, 500 * 2 ** (this.attempts - 1)) + Math.random() * 250;
    this.setState('reconnecting');
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closedByUser) return;
      this.open();
    }, delay);
  }

  private authenticate(): void {
    if (!this.token || !this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ type: 'auth', requestId: newRequestId(), payload: { token: this.token } }));
  }

  /** Send a typed event. Returns the requestId used for idempotency. */
  send(type: ClientEventType, payload: Record<string, unknown> = {}): string {
    return this.sendRaw(type, payload);
  }

  private sendRaw(type: ClientEventType, payload: Record<string, unknown>, requestId = newRequestId()): string {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || !this.authenticated) {
      // Surface as a server-shaped error so screens handle one path.
      this.handlers.onServerError?.({
        code: 'NETWORK',
        message: 'Not connected to the game server',
        requestId,
      });
      return requestId;
    }
    socket.send(JSON.stringify({ type, requestId, payload }));
    return requestId;
  }

  close(): void {
    const wasAlreadyClosed =
      this.closedByUser &&
      !this.socket &&
      this.reconnectTimer === null &&
      !this.unsubscribeSession &&
      this.state === 'closed';
    this.closedByUser = true;
    activeClients.delete(this);
    if (this.unsubscribeSession) {
      const unsub = this.unsubscribeSession;
      this.unsubscribeSession = null;
      unsub();
    }
    this.clearReconnectTimer();
    this.disposeSocket('client closed');
    if (!wasAlreadyClosed) {
      this.setState('closed');
    }
  }
}
