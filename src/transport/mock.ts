/**
 * MockTransport – In-memory transport for testing
 *
 * Simulates a JSON-RPC 2.0 server with configurable method handlers.
 * No real WebSocket connection is made.
 */

import type {
  ConnectionState,
  TransportAdapter,
  ToolResult,
} from "../types";

type RpcHandler = (params: unknown) => unknown | Promise<unknown>;

export interface MockTransportCall {
  method: string;
  params: unknown;
  ts: string;
}

export class MockTransport implements TransportAdapter {
  private _state: ConnectionState = "closed";
  private stateHandlers = new Set<(s: ConnectionState) => void>();
  private notifHandlers = new Set<(method: string, params: unknown) => void>();
  private handlers = new Map<string, RpcHandler>();

  /** All calls that were made through this transport */
  readonly calls: MockTransportCall[] = [];

  get state(): ConnectionState {
    return this._state;
  }

  /** Register a handler for an RPC method */
  handle(method: string, handler: RpcHandler): void {
    this.handlers.set(method, handler);
  }

  async connect(): Promise<void> {
    this.setState("connecting");
    this.setState("open");
  }

  async disconnect(): Promise<void> {
    this.setState("closing");
    this.setState("closed");
  }

  async call<T = unknown>(method: string, params?: unknown): Promise<T> {
    this.calls.push({ method, params, ts: new Date().toISOString() });
    const handler = this.handlers.get(method);
    if (!handler) {
      throw new Error(`MockTransport: no handler for "${method}"`);
    }
    return (await handler(params)) as T;
  }

  onStateChange(handler: (state: ConnectionState) => void): () => void {
    this.stateHandlers.add(handler);
    return () => { this.stateHandlers.delete(handler); };
  }

  onNotification(handler: (method: string, params: unknown) => void): () => void {
    this.notifHandlers.add(handler);
    return () => { this.notifHandlers.delete(handler); };
  }

  /** Simulate a server-initiated notification */
  emitNotification(method: string, params: unknown): void {
    for (const h of this.notifHandlers) h(method, params);
  }

  /** Simulate a state change (for testing pool/bridge reactions) */
  emitStateChange(state: ConnectionState): void {
    this.setState(state);
  }

  private setState(s: ConnectionState): void {
    if (this._state === s) return;
    this._state = s;
    for (const h of this.stateHandlers) h(s);
  }
}
