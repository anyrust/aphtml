/**
 * aphtml – Mock Bridge
 *
 * An in-process bridge implementation that records all calls.
 * Used for unit testing tools without a real WebView.
 *
 * Example:
 *   const bridge = new MockBridge();
 *   const ap = new ApHtml({ storage: new MemoryStorage(), bridge });
 *   await ap.exec("show_page", { name: "home" });
 *   expect(bridge.calls).toContainEqual(expect.objectContaining({ method: "showPage" }));
 */

import type { BridgeAdapter, BridgeMessage } from "../types";

export interface BridgeCall {
  method: string;
  args: unknown[];
  at: string; // ISO timestamp
}

export class MockBridge implements BridgeAdapter {
  /** Recorded calls for assertion in tests */
  readonly calls: BridgeCall[] = [];

  /** Simulate pages currently "displayed" */
  private shownPages = new Map<string, string>();

  private messageHandlers: Array<(msg: BridgeMessage) => void> = [];

  private record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args, at: new Date().toISOString() });
  }

  async showPage(pageId: string, html: string): Promise<void> {
    this.record("showPage", pageId, html.slice(0, 100));
    this.shownPages.set(pageId, html);
  }

  async patchPage(pageId: string, selector: string, html: string): Promise<boolean> {
    this.record("patchPage", pageId, selector, html.slice(0, 100));
    const current = this.shownPages.get(pageId);
    if (!current) return false;
    // Naive replacement for testing: just record it
    this.shownPages.set(pageId, `${current}<!-- patched: ${selector} -->`);
    return true;
  }

  async evalScript(pageId: string, script: string): Promise<unknown> {
    this.record("evalScript", pageId, script.slice(0, 80));
    // Return configured mock result if set
    return this._evalResult;
  }

  async closePage(pageId: string): Promise<void> {
    this.record("closePage", pageId);
    this.shownPages.delete(pageId);
  }

  onMessage(handler: (msg: BridgeMessage) => void): () => void {
    this.messageHandlers.push(handler);
    return () => {
      this.messageHandlers = this.messageHandlers.filter((h) => h !== handler);
    };
  }

  // ---- Optional observability stubs (satisfies BridgeAdapter interface) ----

  async screenshotPage(pageId: string): Promise<string> {
    this.record("screenshotPage", pageId);
    return this._screenshotData ?? "data:image/png;base64,MOCK";
  }

  async startRecording(pageId: string): Promise<void> {
    this.record("startRecording", pageId);
    this._recording = pageId;
  }

  async stopRecording(pageId: string): Promise<string> {
    this.record("stopRecording", pageId);
    this._recording = undefined;
    return this._recordingData ?? "data:video/webm;base64,MOCK";
  }

  // ---- Test helpers --------------------------------------------------------

  /** Configure the value returned by evalScript */
  setEvalResult(value: unknown): void { this._evalResult = value; }
  /** Configure the base64 screenshot returned by screenshotPage */
  setScreenshotData(data: string): void { this._screenshotData = data; }
  /** Configure the base64 video returned by stopRecording */
  setRecordingData(data: string): void { this._recordingData = data; }

  /** Simulate an inbound message from a WebView (test helper) */
  simulateMessage(msg: BridgeMessage): void {
    for (const handler of this.messageHandlers) handler(msg);
  }

  /** Get currently shown HTML for a page (test helper) */
  getShownHtml(pageId: string): string | undefined {
    return this.shownPages.get(pageId);
  }

  clearCalls(): void {
    this.calls.length = 0;
  }

  // ---- Private mock state -------------------------------------------------
  private _evalResult: unknown = undefined;
  private _screenshotData: string | undefined;
  private _recordingData: string | undefined;
  private _recording: string | undefined;

  get isRecording(): boolean { return this._recording !== undefined; }
}
