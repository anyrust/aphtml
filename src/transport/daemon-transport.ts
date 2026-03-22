/**
 * DaemonTransport – JSON-RPC 2.0 client over WebSocket
 *
 * Features:
 *   - Auto-reconnect with exponential back-off
 *   - Call queuing when disconnected
 *   - Per-call timeout
 *   - Heartbeat / keep-alive pings
 *   - Server-initiated notifications
 *   - Auth token injection via getToken()
 */

import type {
  ConnectionState,
  TransportAdapter,
  TransportOptions,
  QueuedCall,
} from "../types";

// JSON-RPC 2.0 structures (internal)
interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

type PendingCall = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class DaemonTransport implements TransportAdapter {
  private ws: import("ws").WebSocket | WebSocket | null = null;
  private _state: ConnectionState = "closed";
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private queue: QueuedCall[] = [];
  private stateHandlers = new Set<(s: ConnectionState) => void>();
  private notifHandlers = new Set<(method: string, params: unknown) => void>();
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;

  private readonly url: string;
  private readonly autoReconnect: boolean;
  private readonly maxReconnectAttempts: number;
  private readonly reconnectBaseDelay: number;
  private readonly reconnectMaxDelay: number;
  private readonly callTimeout: number;
  private readonly heartbeatInterval: number;
  private readonly getToken?: () => Promise<string>;

  constructor(opts: TransportOptions) {
    this.url = opts.url;
    this.autoReconnect = opts.autoReconnect ?? true;
    this.maxReconnectAttempts = opts.maxReconnectAttempts ?? Infinity;
    this.reconnectBaseDelay = opts.reconnectBaseDelay ?? 1000;
    this.reconnectMaxDelay = opts.reconnectMaxDelay ?? 30_000;
    this.callTimeout = opts.callTimeout ?? 30_000;
    this.heartbeatInterval = opts.heartbeatInterval ?? 25_000;
    this.getToken = opts.getToken;
  }

  get state(): ConnectionState {
    return this._state;
  }

  // ---- Connection lifecycle ------------------------------------------------

  async connect(): Promise<void> {
    if (this._state === "open") return;
    this.disposed = false;
    await this.doConnect();
  }

  async disconnect(): Promise<void> {
    this.disposed = true;
    this.clearReconnectTimer();
    this.clearHeartbeat();
    if (this.ws) {
      this.setState("closing");
      this.ws.close();
      this.ws = null;
    }
    this.rejectAll("Transport disconnected");
    this.setState("closed");
  }

  // ---- RPC -----------------------------------------------------------------

  async call<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (this._state === "open" && this.ws) {
      return this.sendCall<T>(method, params);
    }
    // Queue for when connection is available
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`RPC timeout (queued): ${method}`)),
        this.callTimeout,
      );
      this.queue.push({
        method,
        params,
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
    });
  }

  // ---- Event subscriptions -------------------------------------------------

  onStateChange(handler: (state: ConnectionState) => void): () => void {
    this.stateHandlers.add(handler);
    return () => { this.stateHandlers.delete(handler); };
  }

  onNotification(handler: (method: string, params: unknown) => void): () => void {
    this.notifHandlers.add(handler);
    return () => { this.notifHandlers.delete(handler); };
  }

  // ---- Internal ------------------------------------------------------------

  private async doConnect(): Promise<void> {
    this.setState("connecting");

    let url = this.url;
    if (this.getToken) {
      const token = await this.getToken();
      const sep = url.includes("?") ? "&" : "?";
      url = `${url}${sep}token=${encodeURIComponent(token)}`;
    }

    return new Promise<void>((resolve, reject) => {
      try {
        // Works in Node.js (ws package), browser, and React Native (native WebSocket)
        // Dynamic require avoids Metro bundler from resolving "ws" at build time
        let WS: typeof WebSocket;
        if (typeof WebSocket !== "undefined") {
          WS = WebSocket;
        } else {
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          const id = "ws";
          WS = require(id);
        }
        this.ws = new WS(url) as WebSocket;
      } catch (err) {
        this.setState("closed");
        reject(err);
        return;
      }

      const ws = this.ws!;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.setState("open");
        this.startHeartbeat();
        this.flushQueue();
        resolve();
      };

      ws.onclose = () => {
        this.clearHeartbeat();
        this.setState("closed");
        if (!this.disposed && this.autoReconnect) {
          this.scheduleReconnect();
        }
      };

      ws.onerror = (evt: Event | { message?: string }) => {
        // On initial connect, reject the promise
        if (this._state === "connecting") {
          this.setState("closed");
          reject(new Error("msg" in evt ? String((evt as any).message) : "WebSocket error"));
        }
      };

      ws.onmessage = (evt: MessageEvent | { data: unknown }) => {
        this.handleMessage(typeof evt === "object" && "data" in evt ? String(evt.data) : String(evt));
      };
    });
  }

  private handleMessage(raw: string): void {
    let msg: JsonRpcResponse | JsonRpcNotification;
    try {
      msg = JSON.parse(raw);
    } catch {
      return; // ignore non-JSON
    }

    // Server-initiated notification (no id field)
    if (!("id" in msg) || msg.id === undefined) {
      const notif = msg as JsonRpcNotification;
      for (const h of this.notifHandlers) h(notif.method, notif.params);
      return;
    }

    // Response to a pending call
    const resp = msg as JsonRpcResponse;
    if (resp.id == null) return;
    const entry = this.pending.get(resp.id);
    if (!entry) return;
    this.pending.delete(resp.id);
    clearTimeout(entry.timer);

    if (resp.error) {
      entry.reject(new Error(`RPC error ${resp.error.code}: ${resp.error.message}`));
    } else {
      entry.resolve(resp.result);
    }
  }

  private sendCall<T>(method: string, params?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC timeout: ${method}`));
      }, this.callTimeout);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      const req: JsonRpcRequest = { jsonrpc: "2.0", id, method, params };
      this.ws!.send(JSON.stringify(req));
    });
  }

  private flushQueue(): void {
    const q = this.queue.splice(0);
    for (const item of q) {
      if (item.timer) clearTimeout(item.timer);
      this.sendCall(item.method, item.params).then(item.resolve, item.reject);
    }
  }

  private rejectAll(reason: string): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
    }
    this.pending.clear();
    for (const item of this.queue) {
      if (item.timer) clearTimeout(item.timer);
      item.reject(new Error(reason));
    }
    this.queue.length = 0;
  }

  private setState(s: ConnectionState): void {
    if (this._state === s) return;
    this._state = s;
    for (const h of this.stateHandlers) h(s);
  }

  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) return;
    const delay = Math.min(
      this.reconnectBaseDelay * 2 ** this.reconnectAttempts,
      this.reconnectMaxDelay,
    );
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.doConnect().catch(() => {
        /* reconnect failures handled by onclose → scheduleReconnect */
      });
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startHeartbeat(): void {
    if (this.heartbeatInterval <= 0) return;
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this._state === "open") {
        // Use JSON-RPC 2.0 notification (no id = no response expected)
        this.ws.send(JSON.stringify({ jsonrpc: "2.0", method: "ping" }));
      }
    }, this.heartbeatInterval);
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
