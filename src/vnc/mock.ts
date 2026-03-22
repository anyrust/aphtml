/**
 * MockVnc – In-memory VNC bridge for testing
 */

import type { VncAdapter, VncOptions } from "../types";

export interface VncCall {
  method: string;
  args: unknown[];
  ts: string;
}

export class MockVnc implements VncAdapter {
  readonly calls: VncCall[] = [];
  private connected = false;
  private clipboard = "";
  private frameHandlers = new Set<
    (frame: { width: number; height: number; data: Uint8Array }) => void
  >();

  async connect(_opts: VncOptions): Promise<void> {
    this.calls.push({ method: "connect", args: [_opts], ts: new Date().toISOString() });
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.calls.push({ method: "disconnect", args: [], ts: new Date().toISOString() });
    this.connected = false;
  }

  async sendKey(key: string, down: boolean): Promise<void> {
    this.calls.push({ method: "sendKey", args: [key, down], ts: new Date().toISOString() });
  }

  async sendKeyCombination(keys: string[]): Promise<void> {
    this.calls.push({ method: "sendKeyCombination", args: [keys], ts: new Date().toISOString() });
  }

  async typeText(text: string): Promise<void> {
    this.calls.push({ method: "typeText", args: [text], ts: new Date().toISOString() });
  }

  async setClipboard(text: string): Promise<void> {
    this.calls.push({ method: "setClipboard", args: [text], ts: new Date().toISOString() });
    this.clipboard = text;
  }

  async getClipboard(): Promise<string> {
    this.calls.push({ method: "getClipboard", args: [], ts: new Date().toISOString() });
    return this.clipboard;
  }

  async sendFile(name: string, data: Uint8Array): Promise<void> {
    this.calls.push({ method: "sendFile", args: [name, data.length], ts: new Date().toISOString() });
  }

  onFrame(
    handler: (frame: { width: number; height: number; data: Uint8Array }) => void,
  ): () => void {
    this.frameHandlers.add(handler);
    return () => { this.frameHandlers.delete(handler); };
  }

  /** Simulate a frame update (for testing) */
  emitFrame(width: number, height: number, data: Uint8Array): void {
    for (const h of this.frameHandlers) h({ width, height, data });
  }
}
