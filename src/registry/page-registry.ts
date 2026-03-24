/**
 * aphtml – Page Registry
 *
 * Manages named HTML pages rendered in WebViews.
 *
 * Each page starts with an AP-PAGE-HEADER block that the AI can read
 * to understand what the page does and which modules it uses.
 *
 * Lifecycle:
 *   create  → store + inject AP-PAGE-HEADER
 *   update  → patch HTML (full or diff-based)
 *   show    → send to WebView via bridge
 *   get     → return full HTML (for AI to read before editing)
 *   list    → return metadata of all pages
 *   search  → text-based search across names/summaries
 *   delete  → remove from storage
 */

import type {
  StorageAdapter,
  BridgeAdapter,
  ApPage,
  PageMeta,
  VersionInfo,
} from "../types";
import {
  parsePageHeader,
  generatePageHeader,
  hasPageHeader,
  stripPageHeader,
} from "../header";
import { BRIDGE_CLIENT_JS } from "../bridge/adapter";
import type { LiveBridge } from "../bridge/live-bridge";

export interface CreatePageOptions {
  html: string;
  title?: string;
  appName?: string;
  summary?: string;
  /** Module names from the registry that this page references */
  modules?: string[];
  /** NavSlot id where this page should be displayed */
  slot?: string;
  /** PageTemplate id used to scaffold this page */
  template?: string;
  /** If true, skip injecting the AP-PAGE-HEADER (use when HTML already has one) */
  skipHeader?: boolean;
}

export interface UpdatePageOptions {
  /**
   * Fully replace the page HTML.
   * Mutually exclusive with `diff`.
   */
  fullHtml?: string;
  /**
   * Unified diff (git diff format) to apply to the current page HTML.
   * Only changed lines need to be specified — saves tokens on large pages.
   */
  diff?: string;
  /** Inline script to evaluate inside the live page */
  evalScript?: string;
  /** Branch from this version instead of HEAD (creates a branch version like "1.0") */
  fromVersion?: string;
}

export class PageRegistry {
  constructor(
    private storage: StorageAdapter,
    private bridge?: BridgeAdapter
  ) {}

  // -------------------------------------------------------------------------
  // Create
  // -------------------------------------------------------------------------

  async create(name: string, opts: CreatePageOptions): Promise<ApPage> {
    const now = new Date().toISOString();
    let html = opts.html;
    let meta: PageMeta;

    const parsed = parsePageHeader(html);
    if (parsed) {
      meta = {
        name: parsed.name || name,
        title: parsed.title ?? opts.title,
        appName: parsed.appName ?? opts.appName,
        summary: parsed.summary ?? opts.summary,
        modules: parsed.modules.length ? parsed.modules : (opts.modules ?? []),
        slot: opts.slot,
        template: opts.template,
        createdAt: now,
        updatedAt: now,
        version: "0",
        parentVersion: undefined,
      };
    } else {
      meta = {
        name,
        title: opts.title,
        appName: opts.appName,
        summary: opts.summary ?? "",
        modules: opts.modules ?? [],
        slot: opts.slot,
        template: opts.template,
        createdAt: now,
        updatedAt: now,
        version: "0",
        parentVersion: undefined,
      };
      if (!opts.skipHeader) {
        const header = generatePageHeader(meta);
        html = `${header}\n${html}`;
      }
    }

    const page: ApPage = { name: meta.name, html, meta, version: "0" };
    await this.storage.savePage(page);
    return page;
  }

  // -------------------------------------------------------------------------
  // Read
  // -------------------------------------------------------------------------

  async get(name: string, version?: string): Promise<ApPage | null> {
    if (version && this.storage.getPageVersion) {
      const page = await this.storage.getPageVersion(name, version);
      if (page) {
        await this.attachVersions(page);
      }
      return page;
    }
    const page = await this.storage.getPage(name);
    if (page) {
      await this.attachVersions(page);
    }
    return page;
  }

  async list(): Promise<PageMeta[]> {
    return this.storage.listPages();
  }

  /** Attach versions[] to a page's meta if storage supports it */
  private async attachVersions(page: ApPage): Promise<void> {
    if (this.storage.listPageVersions) {
      page.meta.versions = await this.storage.listPageVersions(page.name);
    }
  }

  /** Search pages by keyword in name / summary / appName */
  async search(query: string): Promise<PageMeta[]> {
    const all = await this.storage.listPages();
    const q = query.toLowerCase();
    return all.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.summary?.toLowerCase().includes(q) ?? false) ||
        (p.appName?.toLowerCase().includes(q) ?? false) ||
        (p.title?.toLowerCase().includes(q) ?? false)
    );
  }

  // -------------------------------------------------------------------------
  // Update
  // -------------------------------------------------------------------------

  async update(name: string, opts: UpdatePageOptions): Promise<ApPage> {
    const existing = await this.storage.getPage(name);
    if (!existing) throw new Error(`Page "${name}" not found. Use create first.`);

    const now = new Date().toISOString();

    if (opts.fullHtml !== undefined) {
      // Compute next version
      const nextVersion = await this.nextVersion(name, opts.fromVersion);
      const parentVersion = opts.fromVersion ?? existing.version;

      // Full replacement – re-parse or re-inject header
      const newMeta: PageMeta = {
        ...existing.meta,
        updatedAt: now,
        version: nextVersion,
        parentVersion,
      };
      let html = opts.fullHtml;

      if (!hasPageHeader(html)) {
        const header = generatePageHeader(newMeta);
        html = `${header}\n${html}`;
      } else {
        const parsed = parsePageHeader(html);
        if (parsed) {
          newMeta.modules = parsed.modules.length ? parsed.modules : newMeta.modules;
          newMeta.summary = parsed.summary ?? newMeta.summary;
        }
      }

      const updated: ApPage = { name, html, meta: newMeta, version: nextVersion };
      await this.storage.savePage(updated);

      if (this.bridge) {
        await this.bridge.showPage(name, this.injectBridgeJs(html, name));
      }
      await this.attachVersions(updated);
      return updated;
    }

    // Partial update via unified diff
    if (opts.diff) {
      const nextVersion = await this.nextVersion(name, opts.fromVersion);
      const parentVersion = opts.fromVersion ?? existing.version;
      const patchedHtml = applyUnifiedDiff(existing.html, opts.diff);

      const newMeta: PageMeta = {
        ...existing.meta,
        updatedAt: now,
        version: nextVersion,
        parentVersion,
      };

      const updated: ApPage = {
        name,
        html: patchedHtml,
        meta: newMeta,
        version: nextVersion,
      };
      await this.storage.savePage(updated);

      if (this.bridge) {
        await this.bridge.showPage(name, this.injectBridgeJs(patchedHtml, name));
      }
      await this.attachVersions(updated);
      return updated;
    }

    // Eval-only update (no version change)
    if (opts.evalScript && this.bridge) {
      await this.bridge.evalScript(name, opts.evalScript);
    }

    return existing;
  }

  /** Compute the next version string.
   *  - Linear: HEAD integer + 1
   *  - Branch from specific version: "{fromVersion}.{branchIndex}"
   */
  private async nextVersion(name: string, fromVersion?: string): Promise<string> {
    if (!this.storage.listPageVersions) {
      // Fallback: simple increment from existing page
      const existing = await this.storage.getPage(name);
      const cur = existing?.version ?? "0";
      if (fromVersion && fromVersion !== cur) {
        return `${fromVersion}.0`;
      }
      return String(parseInt(cur, 10) + 1);
    }

    const versions = await this.storage.listPageVersions(name);
    const versionSet = new Set(versions.map(v => v.version));

    if (fromVersion) {
      // Branch: find next available "{fromVersion}.{n}"
      let idx = 0;
      while (versionSet.has(`${fromVersion}.${idx}`)) idx++;
      return `${fromVersion}.${idx}`;
    }

    // Linear: find highest integer version and increment
    let maxLinear = 0;
    for (const v of versions) {
      if (!v.version.includes(".")) {
        const n = parseInt(v.version, 10);
        if (n > maxLinear) maxLinear = n;
      }
    }
    return String(maxLinear + 1);
  }

  // -------------------------------------------------------------------------
  // Show (display in WebView via bridge)
  // -------------------------------------------------------------------------

  async show(name: string): Promise<void> {
    if (!this.bridge) throw new Error("No bridge configured. Provide a BridgeAdapter.");
    const page = await this.storage.getPage(name);
    if (!page) throw new Error(`Page "${name}" not found.`);
    await this.bridge.showPage(name, this.injectBridgeJs(page.html, name));
  }

  async close(name: string): Promise<void> {
    if (!this.bridge) throw new Error("No bridge configured.");
    await this.bridge.closePage(name);
  }

  /**
   * Evaluate JavaScript in the live WebView and return the result.
   * Requires LiveBridge (or a bridge that implements evalScript with return value).
   */
  async evalScript(name: string, script: string): Promise<unknown> {
    if (!this.bridge) throw new Error("No bridge configured.");
    return this.bridge.evalScript(name, script);
  }

  /**
   * Capture a screenshot of the live WebView.
   * Requires LiveBridge or a bridge that implements screenshotPage().
   * Returns a base64 data URL (image/png).
   */
  async screenshotPage(name: string): Promise<string> {
    if (!this.bridge) throw new Error("No bridge configured.");
    if (!this.bridge.screenshotPage) {
      throw new Error("Current bridge does not support screenshotPage(). Use LiveBridge.");
    }
    return this.bridge.screenshotPage(name);
  }

  /**
   * Start video recording of the live WebView (canvas pages only).
   */
  async startRecording(name: string): Promise<void> {
    if (!this.bridge) throw new Error("No bridge configured.");
    if (!this.bridge.startRecording) {
      throw new Error("Current bridge does not support startRecording(). Use LiveBridge.");
    }
    return this.bridge.startRecording(name);
  }

  /**
   * Stop video recording and return base64 video/webm data URL.
   */
  async stopRecording(name: string): Promise<string> {
    if (!this.bridge) throw new Error("No bridge configured.");
    if (!this.bridge.stopRecording) {
      throw new Error("Current bridge does not support stopRecording(). Use LiveBridge.");
    }
    return this.bridge.stopRecording(name);
  }

  // -------------------------------------------------------------------------
  // Delete
  // -------------------------------------------------------------------------

  async delete(name: string): Promise<boolean> {
    return this.storage.deletePage(name);
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private injectBridgeJs(html: string, pageId?: string): string {
    // If bridge is a LiveBridge, inject a per-page live-client script (with pageId)
    // Otherwise fall back to the generic BRIDGE_CLIENT_JS
    const bridge = this.bridge as LiveBridge | undefined;
    const tag = (bridge && typeof bridge.buildClientScript === "function")
      ? bridge.buildClientScript(pageId ?? "unknown")
      : BRIDGE_CLIENT_JS;
    const idx = html.lastIndexOf("</body>");
    if (idx >= 0) {
      return html.slice(0, idx) + "\n" + tag + "\n" + html.slice(idx);
    }
    return html + "\n" + tag;
  }
}

// ---------------------------------------------------------------------------
// Unified Diff Applier
// ---------------------------------------------------------------------------

interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
}

/**
 * Apply a unified diff (git diff format) to the original text.
 *
 * Accepts full unified diffs (with --- / +++ headers) or bare hunks
 * (just @@ lines and context/add/remove lines). This is intentionally
 * lenient to handle the slight variations LLMs may produce.
 */
export function applyUnifiedDiff(original: string, diff: string): string {
  const hunks = parseHunks(diff);
  if (hunks.length === 0) {
    throw new Error("No valid diff hunks found. Expected unified diff format with @@ headers.");
  }

  const origLines = original.split("\n");
  // Apply hunks in reverse order so line numbers stay valid
  const sorted = [...hunks].sort((a, b) => b.oldStart - a.oldStart);

  for (const hunk of sorted) {
    const start = hunk.oldStart - 1; // 0-indexed
    // Collect the expected removals/context to verify alignment
    const removeLines: string[] = [];
    const addLines: string[] = [];
    for (const line of hunk.lines) {
      const code = line.slice(1);
      if (line.startsWith("-")) {
        removeLines.push(code);
      } else if (line.startsWith("+")) {
        addLines.push(code);
      } else {
        // Context line — part of both old and new
        removeLines.push(code);
        addLines.push(code);
      }
    }

    // Try exact position first, fall back to fuzzy search
    let matchIndex = tryMatch(origLines, removeLines, start);
    if (matchIndex < 0) {
      matchIndex = fuzzyFind(origLines, removeLines, start);
    }
    if (matchIndex < 0) {
      throw new Error(
        `Diff hunk @@ -${hunk.oldStart},${hunk.oldCount} could not be located in the page. ` +
        `Context lines do not match.`
      );
    }

    origLines.splice(matchIndex, removeLines.length, ...addLines);
  }

  return origLines.join("\n");
}

function parseHunks(diff: string): DiffHunk[] {
  const lines = diff.split("\n");
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;

  for (const line of lines) {
    // Match @@ -oldStart[,oldCount] +newStart[,newCount] @@
    const hunkHeader = line.match(/^@@\s+-(?:(\d+))(?:,(\d+))?\s+\+(?:(\d+))(?:,(\d+))?\s+@@/);
    if (hunkHeader) {
      if (current) hunks.push(current);
      current = {
        oldStart: parseInt(hunkHeader[1], 10),
        oldCount: hunkHeader[2] !== undefined ? parseInt(hunkHeader[2], 10) : 1,
        newStart: parseInt(hunkHeader[3], 10),
        newCount: hunkHeader[4] !== undefined ? parseInt(hunkHeader[4], 10) : 1,
        lines: [],
      };
      continue;
    }
    // Skip --- / +++ file headers
    if (line.startsWith("--- ") || line.startsWith("+++ ")) continue;
    // Diff body lines
    if (current && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" "))) {
      current.lines.push(line);
    }
  }
  if (current) hunks.push(current);
  return hunks;
}

/** Check if removeLines match origLines starting at `pos` */
function tryMatch(origLines: string[], removeLines: string[], pos: number): number {
  if (pos < 0 || pos + removeLines.length > origLines.length) return -1;
  for (let i = 0; i < removeLines.length; i++) {
    if (origLines[pos + i] !== removeLines[i]) return -1;
  }
  return pos;
}

/** Fuzzy search: scan ±50 lines around the expected position */
function fuzzyFind(origLines: string[], removeLines: string[], hint: number): number {
  const maxDrift = 50;
  for (let d = 1; d <= maxDrift; d++) {
    if (tryMatch(origLines, removeLines, hint - d) >= 0) return hint - d;
    if (tryMatch(origLines, removeLines, hint + d) >= 0) return hint + d;
  }
  return -1;
}
