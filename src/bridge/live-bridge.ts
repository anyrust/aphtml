/**
 * aphtml – LiveBridge
 *
 * A built-in BridgeAdapter that uses a local WebSocket server to talk to
 * live WebViews in real time, with zero native code required.
 *
 * ┌─────────────────────────────┐       WebSocket        ┌──────────────────────┐
 * │  aphtml SDK  (Node / MCP)   │ ◄────────────────────► │ WebView in mobile app│
 * │  LiveBridge :port           │                        │  aphtml-live.js      │
 * └─────────────────────────────┘                        └──────────────────────┘
 *
 * How it works:
 *   1. Call `new LiveBridge(4321)` → starts a WebSocket server
 *   2. Any page created via aphtml has the live-client script auto-injected
 *      (via `injectLiveScript(html, pageId, port)`)
 *   3. When the WebView loads the page, the live-client JS connects back to
 *      ws://localhost:PORT and registers itself with { type: "bridge:ready", pageId }
 *   4. aphtml can now push commands to that live WebView:
 *        - { type: "full",  html }              → replace entire page
 *        - { type: "patch", selector, html }    → replace one element
 *        - { type: "eval",  script }            → execute arbitrary JS
 *        - { type: "close" }                    → tell client to unload
 *   5. WebView can send messages back:
 *        window.__aphtml.post("user:click", { id: "buy-btn" })
 *      → received by onMessage() handlers
 *
 * Simulator / emulator: use  ws://localhost:PORT  (default)
 * Physical device:       use  ws://YOUR_LAN_IP:PORT
 *   → pass `host` option:  new LiveBridge(4321, { host: "192.168.1.42" })
 */

import { WebSocketServer, WebSocket } from "ws";
import type { BridgeAdapter, BridgeMessage } from "../types";

// ---------------------------------------------------------------------------
// Protocol messages (server → client)
// ---------------------------------------------------------------------------

interface CmdFull       { type: "full";        html: string }
interface CmdPatch      { type: "patch";       selector: string; html: string }
interface CmdEval       { type: "eval";        script: string;   evalId?: string }
interface CmdClose      { type: "close" }
interface CmdScreenshot { type: "screenshot";  screenshotId: string }
interface CmdRecordStart{ type: "record:start"; recordId: string }
interface CmdRecordStop { type: "record:stop";  recordId: string }

type ServerCmd = CmdFull | CmdPatch | CmdEval | CmdClose |
                 CmdScreenshot | CmdRecordStart | CmdRecordStop;

// Protocol messages (client → server)
interface ClientReady        { type: "bridge:ready";       pageId: string }
interface ClientEvalResult   { type: "eval:result";        evalId: string; result?: string; error?: string }
interface ClientScreenshot   { type: "screenshot:result";  screenshotId: string; data?: string; error?: string }
interface ClientRecordStarted{ type: "record:started";     recordId: string }
interface ClientRecordResult { type: "record:result";      recordId: string; data?: string }
interface ClientRecordError  { type: "record:error";       recordId: string; error: string }
interface ClientMessage      { type: string; pageId?: string; data?: unknown }

type ClientMsg =
  | ClientReady | ClientEvalResult | ClientScreenshot
  | ClientRecordStarted | ClientRecordResult | ClientRecordError
  | ClientMessage;

// ---------------------------------------------------------------------------
// LiveBridgeOptions
// ---------------------------------------------------------------------------

export interface LiveBridgeOptions {
  /** LAN IP to embed in the injected client script (for physical device). Default: "localhost" */
  host?: string;
  /** Maximum milliseconds to wait for a WebView to connect before timing out.
   *  Used in showPage() when the WebView isn't connected yet. Default: 5000 */
  connectTimeoutMs?: number;
  /** Timeout for eval round-trip (ms). Default: 3000 */
  evalTimeoutMs?: number;
  /** Timeout for screenshot capture (ms). Default: 5000 */
  screenshotTimeoutMs?: number;
}

// ---------------------------------------------------------------------------
// Client-side JS template — injected at the bottom of every managed page
// ---------------------------------------------------------------------------

/**
 * Build the live-client <script> block to embed in an HTML page.
 *
 * What it does:
 *   - Connects to the aphtml WebSocket server
 *   - Registers bridge:ready so the server knows the page is loaded
 *   - Captures console.log/info/warn/error/debug and forwards to server
 *   - Handles server commands: full / patch / eval / close
 *   - eval:  runs arbitrary JS and sends the return value back (eval:result)
 *   - screenshot: captures the page (canvas or html2canvas) and sends back
 *   - record:start / record:stop: MediaRecorder on canvas captureStream
 *
 * @param pageId  Unique page identifier
 * @param port    WebSocket server port
 * @param host    Hostname the WebView should connect to (default: localhost)
 */
export function buildLiveClientScript(pageId: string, port: number, host = "localhost"): string {
  return `<script data-aphtml-live>
(function(){
  var PAGE_ID = ${JSON.stringify(pageId)};
  var WS_URL  = "ws://${host}:${port}/__aphtml";
  var ws;
  var _recorder = null, _recordChunks = [];

  function send(obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  // ── Console capture ────────────────────────────────────────────────────
  var _origConsole = {};
  ["log","info","warn","error","debug"].forEach(function(level) {
    _origConsole[level] = console[level].bind(console);
    console[level] = function() {
      _origConsole[level].apply(console, arguments);
      var parts = Array.prototype.slice.call(arguments).map(function(a) {
        try { return typeof a === "object" ? JSON.stringify(a) : String(a); }
        catch(e) { return String(a); }
      });
      send({ type: "log", pageId: PAGE_ID,
             data: { level: level, message: parts.join(" "), ts: new Date().toISOString() } });
    };
  });

  // ── Command handler ─────────────────────────────────────────────────────
  function handleCmd(msg) {
    // ---- full page replace ----
    if (msg.type === "full") {
      document.open(); document.write(msg.html); document.close();

    // ---- selector patch ----
    } else if (msg.type === "patch") {
      var el = document.querySelector(msg.selector);
      if (el) { el.outerHTML = msg.html; } else { location.reload(); }

    // ---- eval with round-trip result ----
    } else if (msg.type === "eval") {
      var evalId = msg.evalId;
      try {
        var r = (0, eval)(msg.script); // eslint-disable-line no-eval
        if (evalId) {
          Promise.resolve(r).then(function(result) {
            var s;
            try { s = JSON.stringify(result); } catch(e) { s = String(result); }
            send({ type: "eval:result", evalId: evalId, result: s });
          }).catch(function(err) {
            send({ type: "eval:result", evalId: evalId, error: String(err) });
          });
        }
      } catch(err) {
        _origConsole.error("[aphtml eval]", err);
        if (evalId) send({ type: "eval:result", evalId: evalId, error: err.message || String(err) });
      }

    // ---- close ----
    } else if (msg.type === "close") {
      if (window.history.length > 1) { window.history.back(); }
      else { window.close(); }

    // ---- screenshot ----
    } else if (msg.type === "screenshot") {
      var sid = msg.screenshotId;
      var canvas = document.querySelector("canvas");
      if (canvas && canvas.toDataURL) {
        try {
          send({ type: "screenshot:result", screenshotId: sid, data: canvas.toDataURL("image/png") });
        } catch(e) { send({ type: "screenshot:result", screenshotId: sid, error: String(e) }); }
      } else if (window.html2canvas) {
        window.html2canvas(document.body).then(function(c) {
          send({ type: "screenshot:result", screenshotId: sid, data: c.toDataURL("image/png") });
        }).catch(function(e) {
          send({ type: "screenshot:result", screenshotId: sid, error: String(e) });
        });
      } else {
        send({ type: "screenshot:result", screenshotId: sid,
               error: "No canvas found and html2canvas not loaded. Add <script src=\\"https://html2canvas.hertzen.com/dist/html2canvas.min.js\\"></script> to your page." });
      }

    // ---- start recording ----
    } else if (msg.type === "record:start") {
      var rid = msg.recordId;
      var c = document.querySelector("canvas");
      if (c && c.captureStream) {
        try {
          var stream = c.captureStream(30);
          _recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
          _recordChunks = [];
          _recorder.ondataavailable = function(ev) { if (ev.data.size > 0) _recordChunks.push(ev.data); };
          _recorder.start();
          send({ type: "record:started", recordId: rid });
        } catch(e) { send({ type: "record:error", recordId: rid, error: String(e) }); }
      } else {
        send({ type: "record:error", recordId: rid, error: "No canvas with captureStream() found." });
      }

    // ---- stop recording ----
    } else if (msg.type === "record:stop") {
      var rid2 = msg.recordId;
      if (_recorder && _recorder.state !== "inactive") {
        _recorder.onstop = function() {
          var blob = new Blob(_recordChunks, { type: "video/webm" });
          var reader = new FileReader();
          reader.onload = function() {
            send({ type: "record:result", recordId: rid2, data: reader.result });
          };
          reader.readAsDataURL(blob);
        };
        _recorder.stop();
      } else {
        send({ type: "record:error", recordId: rid2, error: "No active recording." });
      }
    }
  }

  function connect() {
    ws = new WebSocket(WS_URL);
    ws.onopen = function() {
      send({ type: "bridge:ready", pageId: PAGE_ID });
    };
    ws.onmessage = function(e) {
      try { handleCmd(JSON.parse(e.data)); }
      catch(err) { _origConsole.error("[aphtml ws]", err); }
    };
    ws.onclose = function() { setTimeout(connect, 1500); };
    ws.onerror  = function() { ws.close(); };
  }

  // Outbound bridge API (for use inside the WebView page)
  window.__aphtml = window.__aphtml || {};
  window.__aphtml.post = function(type, data) {
    send({ type: type, pageId: PAGE_ID, data: data });
  };


  connect();
})();
</script>`;
}

// ---------------------------------------------------------------------------
// LiveBridge implementation
// ---------------------------------------------------------------------------

export class LiveBridge implements BridgeAdapter {
  private wss: WebSocketServer;
  /** pageId → active WebSocket client */
  private clients = new Map<string, WebSocket>();
  /** pageId → pending connect resolvers (waiting for bridge:ready) */
  private pendingConnect = new Map<string, Array<() => void>>();
  private messageHandlers: Array<(msg: BridgeMessage) => void> = [];

  // Pending round-trip promises
  private pendingEvals      = new Map<string, { resolve: (v: unknown) => void; timer: ReturnType<typeof setTimeout> }>();
  private pendingScreenshots= new Map<string, { resolve: (v: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private pendingRecordings = new Map<string, { resolve: (v: string) => void; reject: (e: Error) => void }>();

  readonly port: number;
  readonly host: string;
  private connectTimeoutMs: number;
  private evalTimeoutMs: number;
  private screenshotTimeoutMs: number;

  constructor(port = 4321, opts: LiveBridgeOptions = {}) {
    this.port = port;
    this.host = opts.host ?? "localhost";
    this.connectTimeoutMs    = opts.connectTimeoutMs    ?? 5_000;
    this.evalTimeoutMs       = opts.evalTimeoutMs       ?? 3_000;
    this.screenshotTimeoutMs = opts.screenshotTimeoutMs ?? 5_000;

    this.wss = new WebSocketServer({ port, path: "/__aphtml" });

    this.wss.on("connection", (ws) => {
      ws.on("message", (raw) => {
        let msg: ClientMsg;
        try { msg = JSON.parse(raw.toString()); }
        catch { return; }

        // ── bridge:ready ────────────────────────────────────────────────────
        if (msg.type === "bridge:ready" && "pageId" in msg && msg.pageId) {
          const pageId = msg.pageId as string;
          this.clients.set(pageId, ws);
          const waiting = this.pendingConnect.get(pageId) ?? [];
          for (const resolve of waiting) resolve();
          this.pendingConnect.delete(pageId);
        }

        // ── eval:result ─────────────────────────────────────────────────────
        if (msg.type === "eval:result" && "evalId" in msg) {
          const { evalId, result, error } = msg as ClientEvalResult;
          const pending = this.pendingEvals.get(evalId);
          if (pending) {
            clearTimeout(pending.timer);
            this.pendingEvals.delete(evalId);
            if (error) {
              pending.resolve({ error });
            } else {
              try { pending.resolve(result !== undefined ? JSON.parse(result) : undefined); }
              catch { pending.resolve(result); }
            }
          }
        }

        // ── screenshot:result ────────────────────────────────────────────────
        if (msg.type === "screenshot:result" && "screenshotId" in msg) {
          const { screenshotId, data, error } = msg as ClientScreenshot;
          const pending = this.pendingScreenshots.get(screenshotId);
          if (pending) {
            clearTimeout(pending.timer);
            this.pendingScreenshots.delete(screenshotId);
            if (error || !data) pending.reject(new Error(error ?? "No screenshot data"));
            else pending.resolve(data);
          }
        }

        // ── record results ───────────────────────────────────────────────────
        if (msg.type === "record:result" && "recordId" in msg) {
          const { recordId, data } = msg as ClientRecordResult;
          const pending = this.pendingRecordings.get(recordId);
          if (pending) {
            this.pendingRecordings.delete(recordId);
            pending.resolve(data ?? "");
          }
        }
        if (msg.type === "record:error" && "recordId" in msg) {
          const { recordId, error } = msg as ClientRecordError;
          const pending = this.pendingRecordings.get(recordId);
          if (pending) {
            this.pendingRecordings.delete(recordId);
            pending.reject(new Error(error));
          }
        }

        // Forward all messages to registered handlers
        for (const handler of this.messageHandlers) {
          handler(msg as BridgeMessage);
        }
      });

      ws.on("close", () => {
        for (const [id, client] of this.clients) {
          if (client === ws) { this.clients.delete(id); break; }
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // BridgeAdapter interface
  // -------------------------------------------------------------------------

  async showPage(pageId: string, html: string): Promise<void> {
    const ws = this.clients.get(pageId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      this.send(ws, { type: "full", html });
      return;
    }
    await this.waitForClient(pageId);
    const client = this.clients.get(pageId);
    if (client && client.readyState === WebSocket.OPEN) {
      this.send(client, { type: "full", html });
    }
  }

  async patchPage(pageId: string, selector: string, html: string): Promise<boolean> {
    const ws = this.clients.get(pageId);
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    this.send(ws, { type: "patch", selector, html });
    return true;
  }

  /**
   * Evaluate JS in the live WebView and return the result.
   * If the evalId round-trip times out, returns undefined (no throw).
   */
  async evalScript(pageId: string, script: string): Promise<unknown> {
    const ws = this.clients.get(pageId);
    if (!ws || ws.readyState !== WebSocket.OPEN) return undefined;

    const evalId = `ev_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    return new Promise<unknown>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingEvals.delete(evalId);
        resolve(undefined);
      }, this.evalTimeoutMs);
      this.pendingEvals.set(evalId, { resolve, timer });
      this.send(ws, { type: "eval", script, evalId });
    });
  }

  async closePage(pageId: string): Promise<void> {
    const ws = this.clients.get(pageId);
    if (ws && ws.readyState === WebSocket.OPEN) {
      this.send(ws, { type: "close" });
      ws.close();
    }
    this.clients.delete(pageId);
  }

  onMessage(handler: (msg: BridgeMessage) => void): () => void {
    this.messageHandlers.push(handler);
    return () => {
      this.messageHandlers = this.messageHandlers.filter((h) => h !== handler);
    };
  }

  // -------------------------------------------------------------------------
  // Optional observability (implements BridgeAdapter optional methods)
  // -------------------------------------------------------------------------

  /**
   * Capture a screenshot of the live WebView.
   * For canvas pages: uses canvas.toDataURL().
   * For DOM pages: requires html2canvas CDN to be loaded in the page.
   * Returns a base64 data URL (image/png).
   */
  async screenshotPage(pageId: string): Promise<string> {
    const ws = this.clients.get(pageId);
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Page "${pageId}" is not connected.`);
    }
    const screenshotId = `sc_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingScreenshots.delete(screenshotId);
        reject(new Error("Screenshot timed out."));
      }, this.screenshotTimeoutMs);
      this.pendingScreenshots.set(screenshotId, { resolve, reject, timer });
      this.send(ws, { type: "screenshot", screenshotId });
    });
  }

  /** Start video recording (canvas pages only via captureStream). */
  async startRecording(pageId: string): Promise<void> {
    const ws = this.clients.get(pageId);
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Page "${pageId}" is not connected.`);
    }
    const recordId = `rec_${pageId}`;
    // Fire and wait for record:started or record:error
    return new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("record:start timed out")), 3_000);
      const unsub = this.onMessage((msg) => {
        if (msg.type === "record:started" && (msg as { recordId?: string }).recordId === recordId) {
          clearTimeout(timeout);
          unsub();
          resolve();
        }
        if (msg.type === "record:error" && (msg as { recordId?: string }).recordId === recordId) {
          clearTimeout(timeout);
          unsub();
          reject(new Error((msg as { error?: string }).error ?? "record error"));
        }
      });
      this.send(ws, { type: "record:start", recordId });
    });
  }

  /**
   * Stop video recording and return base64 video/webm data URL.
   * Only works for canvas pages.
   */
  async stopRecording(pageId: string): Promise<string> {
    const ws = this.clients.get(pageId);
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error(`Page "${pageId}" is not connected.`);
    }
    const recordId = `rec_${pageId}`;
    return new Promise<string>((resolve, reject) => {
      this.pendingRecordings.set(recordId, { resolve, reject });
      this.send(ws, { type: "record:stop", recordId });
    });
  }

  // -------------------------------------------------------------------------
  // Extra helpers
  // -------------------------------------------------------------------------

  isConnected(pageId: string): boolean {
    const ws = this.clients.get(pageId);
    return !!ws && ws.readyState === WebSocket.OPEN;
  }

  get connectedPages(): string[] {
    return Array.from(this.clients.entries())
      .filter(([, ws]) => ws.readyState === WebSocket.OPEN)
      .map(([id]) => id);
  }

  buildClientScript(pageId: string): string {
    return buildLiveClientScript(pageId, this.port, this.host);
  }

  close(): Promise<void> {
    for (const ws of this.clients.values()) {
      try { ws.terminate(); } catch { /* ignore */ }
    }
    this.clients.clear();
    return new Promise((resolve) => {
      this.wss.close(() => resolve());
    });
  }

  // -------------------------------------------------------------------------
  // Private
  // -------------------------------------------------------------------------

  private send(ws: WebSocket, cmd: ServerCmd): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(cmd));
    }
  }

  private waitForClient(pageId: string): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.connectTimeoutMs);
      const resolvers = this.pendingConnect.get(pageId) ?? [];
      resolvers.push(() => { clearTimeout(timer); resolve(); });
      this.pendingConnect.set(pageId, resolvers);
    });
  }
}
