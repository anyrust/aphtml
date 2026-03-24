/**
 * BridgeRpcProxy – Page ↔ Instance bidirectional RPC channel
 *
 * Bridges the gap between Page WebView (client) and Instance daemon (server)
 * by proxying RPC calls through the aphtml SDK layer.
 *
 * Page → SDK (via bridge.onMessage) → Transport → Daemon → response
 * SDK → Page (via bridge.evalScript with __aphtml._rpcResolve/Reject)
 *
 * Security: Page never sees the WebSocket URL or token.
 * Access control: host app provides a `filter` function to whitelist methods.
 */

import type { BridgeAdapter, BridgeMessage, TransportAdapter } from "../types";

export interface BridgeRpcProxyOptions {
  bridge: BridgeAdapter;
  transport: TransportAdapter;
  /**
   * Method whitelist filter. Return false to reject the call.
   * If not set, all calls are rejected (secure by default).
   */
  filter?: (pageId: string, method: string, params: unknown) => boolean;
  /** RPC timeout in ms. Default: 30000 */
  timeout?: number;
}

export class BridgeRpcProxy {
  private unsub: (() => void) | null = null;
  private timeout: number;

  constructor(private opts: BridgeRpcProxyOptions) {
    this.timeout = opts.timeout ?? 30000;
  }

  /** Start listening for RPC messages from pages */
  start(): void {
    if (this.unsub) return;

    this.unsub = this.opts.bridge.onMessage((msg: BridgeMessage) => {
      if (msg.type !== "rpc") return;

      const pageId = msg.pageId ?? "unknown";
      const data = msg.data as { id?: string; method?: string; params?: unknown } | undefined;
      if (!data?.id || !data?.method) return;

      this.handleRpc(pageId, data.id, data.method, data.params);
    });
  }

  /** Stop listening */
  stop(): void {
    if (this.unsub) {
      this.unsub();
      this.unsub = null;
    }
  }

  private async handleRpc(
    pageId: string,
    id: string,
    method: string,
    params: unknown,
  ): Promise<void> {
    // Check whitelist filter
    if (!this.opts.filter || !this.opts.filter(pageId, method, params)) {
      await this.reject(pageId, id, `Method "${method}" not allowed`);
      return;
    }

    try {
      const result = await Promise.race([
        this.opts.transport.call(method, params),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("RPC proxy timeout")), this.timeout)
        ),
      ]);
      await this.resolve(pageId, id, result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.reject(pageId, id, message);
    }
  }

  private async resolve(pageId: string, id: string, result: unknown): Promise<void> {
    const payload = JSON.stringify({ id, result });
    await this.opts.bridge.evalScript(
      pageId,
      `window.__aphtml._rpcResolve(${payload})`,
    );
  }

  private async reject(pageId: string, id: string, error: string): Promise<void> {
    const payload = JSON.stringify({ id, error });
    await this.opts.bridge.evalScript(
      pageId,
      `window.__aphtml._rpcReject(${payload})`,
    );
  }
}
