/**
 * RemotePageBridge – Lets a cloud instance push page mutations into aphtml
 *
 * Architecture:
 *
 *   ┌─────────────┐                        ┌─────────────────┐
 *   │ Frontend App │                        │  Cloud Instance  │
 *   │             │                        │  (OpenClaw)      │
 *   │  ┌─────────┐│   DaemonTransport      │                  │
 *   │  │ aphtml   ││◄══════════════════════►│  daemon process  │
 *   │  │          ││   JSON-RPC 2.0 WS     │                  │
 *   │  │ PageReg  ││                        │  LLM can call:   │
 *   │  │ Bridge   ││                        │  page.create     │
 *   │  │ Tools    ││                        │  page.update     │
 *   │  └─────────┘│                        │  page.show       │
 *   │  ┌─────────┐│                        │  page.delete     │
 *   │  │ WebView  ││                        └─────────────────┘
 *   │  └─────────┘│
 *   └─────────────┘
 *
 * The RemotePageBridge listens for server-initiated JSON-RPC notifications
 * from the DaemonTransport and routes them to the local PageRegistry.
 *
 * This is the key piece that answers: "Can the cloud instance AI modify
 * the frontend UI?" — YES, by pushing page operations as notifications.
 *
 * Write ordering:
 *   - Both local LLM and remote instance write to the same PageRegistry.
 *   - PageRegistry is single-threaded (JS event loop) so writes are
 *     serialised automatically — no race conditions.
 *   - Each write gets a fresh `updatedAt` timestamp, providing a natural
 *     last-writer-wins ordering.
 *   - Optional: `origin` field on each mutation for audit/log.
 *
 * Notification protocol (Instance → Frontend):
 *   { method: "page.create",  params: { name, html, title?, summary?, show? } }
 *   { method: "page.update",  params: { name, fullHtml? | selector+html? } }
 *   { method: "page.show",    params: { name } }
 *   { method: "page.close",   params: { name } }
 *   { method: "page.delete",  params: { name } }
 *   { method: "page.eval",    params: { name, script } }
 */

import type { TransportAdapter, ToolResult } from "../types";
import type { PageRegistry } from "../registry/page-registry";
import type { LogRegistry } from "../registry/log-registry";

export interface RemotePageBridgeOptions {
  /** The DaemonTransport connected to the cloud instance */
  transport: TransportAdapter;
  /** The local PageRegistry to apply mutations to */
  pages: PageRegistry;
  /** Optional: log remote mutations for observability */
  logs?: LogRegistry;
  /**
   * Optional mutation filter — return false to reject a remote mutation.
   * Use this for access control (e.g. instance can only modify pages it created).
   */
  filter?: (method: string, params: Record<string, unknown>) => boolean;
}

export type RemoteMutation = {
  method: string;
  params: Record<string, unknown>;
  origin: "remote";
  ts: string;
};

export class RemotePageBridge {
  private unsub: (() => void) | null = null;
  private mutationLog: RemoteMutation[] = [];
  private mutationHandlers = new Set<(m: RemoteMutation) => void>();

  constructor(private opts: RemotePageBridgeOptions) {}

  /**
   * Start listening for page mutations from the remote instance.
   * Call this after the DaemonTransport is connected.
   */
  start(): void {
    if (this.unsub) return; // already listening

    this.unsub = this.opts.transport.onNotification((method, rawParams) => {
      if (!method.startsWith("page.")) return;

      const params = (rawParams ?? {}) as Record<string, unknown>;

      // Optional security filter
      if (this.opts.filter && !this.opts.filter(method, params)) {
        this.log("warn", `Remote mutation rejected by filter: ${method}`);
        return;
      }

      // Record mutation
      const mutation: RemoteMutation = {
        method,
        params,
        origin: "remote",
        ts: new Date().toISOString(),
      };
      this.mutationLog.push(mutation);
      for (const h of this.mutationHandlers) h(mutation);

      // Apply to PageRegistry
      this.applyMutation(method, params).catch((err) => {
        this.log("error", `Remote mutation failed: ${method} — ${err}`);
      });
    });
  }

  /** Stop listening for remote mutations */
  stop(): void {
    if (this.unsub) {
      this.unsub();
      this.unsub = null;
    }
  }

  /** Get all remote mutations that have been applied */
  getMutationLog(): readonly RemoteMutation[] {
    return this.mutationLog;
  }

  /** Subscribe to remote mutations as they arrive */
  onMutation(handler: (m: RemoteMutation) => void): () => void {
    this.mutationHandlers.add(handler);
    return () => { this.mutationHandlers.delete(handler); };
  }

  // ---- Internal: apply a remote mutation -----------------------------------

  private async applyMutation(
    method: string,
    params: Record<string, unknown>,
  ): Promise<void> {
    const pages = this.opts.pages;
    const name = params.name as string;

    switch (method) {
      case "page.create": {
        await pages.create(name, {
          html: params.html as string,
          title: params.title as string | undefined,
          summary: params.summary as string | undefined,
          modules: params.modules as string[] | undefined,
          slot: params.slot as string | undefined,
        });
        this.log("info", `Remote created page: ${name}`);
        if (params.show) {
          await pages.show(name);
          this.log("info", `Remote showed page: ${name}`);
        }
        break;
      }

      case "page.update": {
        if (params.fullHtml !== undefined) {
          await pages.update(name, { fullHtml: params.fullHtml as string });
        } else if (params.selector && params.html !== undefined) {
          await pages.update(name, {
            selector: params.selector as string,
            html: params.html as string,
          });
        }
        this.log("info", `Remote updated page: ${name}`);
        break;
      }

      case "page.show": {
        await pages.show(name);
        this.log("info", `Remote showed page: ${name}`);
        break;
      }

      case "page.close": {
        await pages.close(name);
        this.log("info", `Remote closed page: ${name}`);
        break;
      }

      case "page.delete": {
        const storage = (pages as any).storage;
        if (storage?.deletePage) {
          await storage.deletePage(name);
        }
        this.log("info", `Remote deleted page: ${name}`);
        break;
      }

      case "page.eval": {
        await pages.evalScript(name, params.script as string);
        this.log("info", `Remote eval on page: ${name}`);
        break;
      }

      default:
        this.log("warn", `Unknown remote page method: ${method}`);
    }
  }

  private log(level: "info" | "warn" | "error", message: string): void {
    if (!this.opts.logs) return;
    this.opts.logs.push({
      level,
      message: `[RemotePageBridge] ${message}`,
      pageId: "__remote__",
      ts: new Date().toISOString(),
    });
  }
}
