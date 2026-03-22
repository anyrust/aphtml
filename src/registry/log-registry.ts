/**
 * aphtml – LogRegistry
 *
 * Collects console logs emitted by live WebView pages (captured by the
 * aphtml-live.js client script and forwarded through the bridge) and
 * provides structured query + trigger capabilities for the AI.
 *
 * ── Log flow ──────────────────────────────────────────────────────────────
 *
 *   WebView console.log("hello")
 *     → aphtml-live.js intercepts
 *     → sends WS message: { type:"log", pageId, data:{ level, message, ts } }
 *     → LiveBridge forwards to onMessage handlers
 *     → ApHtml constructor calls logRegistry.push(entry)
 *
 * ── Query API ─────────────────────────────────────────────────────────────
 *
 *   logs.head(50)                  first 50 entries
 *   logs.tail(50)                  last  50 entries (most recent)
 *   logs.filter("error|warn")      regex / substring match
 *   logs.filter("error", "game")   match message + filter by pageId
 *   logs.since("2026-01-01T00:00") entries after a timestamp
 *   logs.all()                     every buffered entry
 *
 * ── Trigger API ───────────────────────────────────────────────────────────
 *
 *   logs.addTrigger("t1", "NaN|undefined")  → stores matches under "t1"
 *   logs.getTriggerHits("t1")               → returns matched entries
 *   logs.removeTrigger("t1")
 */

import type { LogEntry, LogLevel, LogTrigger } from "../types";

// ---------------------------------------------------------------------------
// Internal trigger state (not part of the public LogTrigger interface)
// ---------------------------------------------------------------------------

interface InternalTrigger {
  id: string;
  re: RegExp;
  once: boolean;
  createdAt: string;
  hits: LogEntry[];
  removed: boolean;
}

// ---------------------------------------------------------------------------
// LogRegistry
// ---------------------------------------------------------------------------

export class LogRegistry {
  private entries: LogEntry[] = [];
  private counter = 0;
  private triggers: InternalTrigger[] = [];
  private readonly maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  // -------------------------------------------------------------------------
  // Ingestion
  // -------------------------------------------------------------------------

  push(entry: Omit<LogEntry, "id">): LogEntry {
    const e: LogEntry = { ...entry, id: ++this.counter };
    this.entries.push(e);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    // Check triggers
    for (const t of this.triggers) {
      if (t.removed) continue;
      if (t.re.test(e.message) || t.re.test(e.level)) {
        t.hits.push(e);
        if (t.once) t.removed = true;  // stop future matches; keep in array for getTriggerHits
      }
    }
    return e;
  }

  // -------------------------------------------------------------------------
  // Query: head / tail / all / filter / since
  // -------------------------------------------------------------------------

  /** First N entries (oldest first), optionally filtered to a page. */
  head(n: number, pageId?: string): LogEntry[] {
    const src = pageId ? this.entries.filter(e => e.pageId === pageId) : this.entries;
    return src.slice(0, Math.max(0, n));
  }

  /** Last N entries (most recent last), optionally filtered to a page. */
  tail(n: number, pageId?: string): LogEntry[] {
    const src = pageId ? this.entries.filter(e => e.pageId === pageId) : this.entries;
    return src.slice(-Math.max(0, n));
  }

  /** All buffered entries, optionally filtered to a page. */
  all(pageId?: string): LogEntry[] {
    return pageId ? this.entries.filter(e => e.pageId === pageId) : [...this.entries];
  }

  /**
   * Filter entries by message or level.
   * `pattern` is treated as a case-insensitive regex; falls back to substring.
   * Optional `pageId` restricts results to a specific page.
   * Optional `level` restricts to a specific log level.
   */
  filter(pattern: string, pageId?: string, level?: LogLevel): LogEntry[] {
    let re: RegExp;
    try {
      re = new RegExp(pattern, "i");
    } catch {
      // Not a valid regex → treat as literal substring
      re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }
    return this.entries.filter(e => {
      if (pageId && e.pageId !== pageId) return false;
      if (level  && e.level !== level)  return false;
      return re.test(e.message) || re.test(e.level);
    });
  }

  /** Entries after (exclusive) the given ISO-8601 timestamp, optionally filtered to a page. */
  since(isoTs: string, pageId?: string): LogEntry[] {
    return this.entries.filter(e => e.ts > isoTs && (!pageId || e.pageId === pageId));
  }

  /** Number of entries currently buffered. */
  size(): number {
    return this.entries.length;
  }

  /** Clear all buffered entries. Does NOT remove triggers. */
  clear(pageId?: string): void {
    if (pageId) {
      this.entries = this.entries.filter(e => e.pageId !== pageId);
    } else {
      this.entries = [];
    }
  }

  // -------------------------------------------------------------------------
  // Triggers
  // -------------------------------------------------------------------------

  /**
   * Register a named trigger that stores every future log entry whose
   * message or level matches `pattern`.
   *
   * @param id      Unique trigger identifier (developer-defined)
   * @param pattern RegExp string (case-insensitive)
   * @param once    If true, auto-removes after the first match
   * @returns       Removal function
   */
  addTrigger(id: string, pattern: string, once = false): () => void {
    // Remove existing trigger with same id
    this.triggers = this.triggers.filter(t => t.id !== id);
    let re: RegExp;
    try {
      re = new RegExp(pattern, "i");
    } catch {
      re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }
    const t: InternalTrigger = {
      id,
      re,
      once,
      createdAt: new Date().toISOString(),
      hits: [],
      removed: false,
    };
    this.triggers.push(t);
    return () => { t.removed = true; };
  }

  /** Entries that matched the trigger since it was registered. */
  getTriggerHits(id: string): LogEntry[] {
    const t = this.triggers.find(t => t.id === id);
    return t ? [...t.hits] : [];
  }

  /** Remove a trigger by id (including fired once-triggers). Returns true if it existed. */
  removeTrigger(id: string): boolean {
    const before = this.triggers.length;
    this.triggers = this.triggers.filter(t => t.id !== id);
    return this.triggers.length < before;
  }

  /** Metadata of all active (non-fired) triggers. */
  listTriggers(): LogTrigger[] {
    return this.triggers
      .filter(t => !t.removed)
      .map(t => ({
        id: t.id,
        pattern: t.re.source,
        once: t.once,
        createdAt: t.createdAt,
      }));
  }

  // -------------------------------------------------------------------------
  // Summary (for AI context injection)
  // -------------------------------------------------------------------------

  /** Compact text summary suitable for injecting into the AI system prompt. */
  summarize(): string {
    const total = this.entries.length;
    if (total === 0) return "(no logs captured yet)";
    const levels: LogLevel[] = ["log", "info", "warn", "error", "debug"];
    const breakdown = levels
      .map(l => {
        const n = this.entries.filter(e => e.level === l).length;
        return n > 0 ? `${l}:${n}` : null;
      })
      .filter(Boolean)
      .join(", ");
    const recent = this.tail(3)
      .map(e => `  [${e.level}] ${e.message.slice(0, 80)}`)
      .join("\n");
    const triggerInfo =
      this.triggers.length > 0
        ? `\nActive triggers: ${this.triggers.map(t => t.id).join(", ")}`
        : "";
    return `${total} entries (${breakdown})\nRecent:\n${recent}${triggerInfo}`;
  }
}
