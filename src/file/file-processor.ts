/**
 * FileProcessor – Multi-provider extraction chain
 *
 * Tries providers in priority order (lower number = higher priority).
 * First provider that returns a non-null FileChunk wins.
 */

import type { FileProcessorAdapter, FileProvider, FileChunk } from "../types";

interface RankedProvider {
  provider: FileProvider;
  priority: number;
}

export class FileProcessor implements FileProcessorAdapter {
  private providers: RankedProvider[] = [];

  addProvider(provider: FileProvider, priority = 100): void {
    this.providers.push({ provider, priority });
    this.providers.sort((a, b) => a.priority - b.priority);
  }

  async extract(source: string, mimeType?: string): Promise<FileChunk> {
    const effectiveMime = mimeType ?? guessMimeType(source);

    for (const { provider } of this.providers) {
      // Check if provider supports this type
      const supports = provider.supports.some(
        (s) =>
          s === "*" ||
          s === effectiveMime ||
          (s.startsWith(".") && source.toLowerCase().endsWith(s)),
      );
      if (!supports) continue;

      const result = await provider.extract(source, effectiveMime);
      if (result) return result;
    }

    throw new Error(
      `No provider could extract: ${source} (mime: ${effectiveMime ?? "unknown"})`,
    );
  }
}

/** Simple file extension → MIME type mapping */
function guessMimeType(path: string): string | undefined {
  const ext = path.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = {
    txt: "text/plain",
    html: "text/html",
    htm: "text/html",
    css: "text/css",
    js: "application/javascript",
    json: "application/json",
    md: "text/markdown",
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    svg: "image/svg+xml",
    csv: "text/csv",
    xml: "application/xml",
    zip: "application/zip",
    doc: "application/msword",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xls: "application/vnd.ms-excel",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ppt: "application/vnd.ms-powerpoint",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  };
  return ext ? map[ext] : undefined;
}

// ---------------------------------------------------------------------------
// Built-in provider: local text files (always available as fallback)
// ---------------------------------------------------------------------------

/**
 * LocalTextProvider – reads plain text files via fs.readFile (Node.js)
 * or via fetch (browser/RN). Works as the lowest-priority fallback.
 */
export class LocalTextProvider implements FileProvider {
  name = "local-text";
  supports = [
    ".txt", ".html", ".htm", ".css", ".js", ".json", ".md",
    ".csv", ".xml", ".svg", ".ts", ".tsx", ".jsx",
    "text/plain", "text/html", "text/css", "text/markdown",
    "application/javascript", "application/json", "application/xml",
    "text/csv", "image/svg+xml",
  ];

  async extract(source: string, mimeType?: string): Promise<FileChunk | null> {
    try {
      let text: string;
      if (source.startsWith("http://") || source.startsWith("https://")) {
        const res = await fetch(source);
        if (!res.ok) return null;
        text = await res.text();
      } else {
        // Node.js file read
        const fs = await import("fs/promises");
        text = await fs.readFile(source, "utf-8");
      }
      return {
        source,
        text,
        mimeType: mimeType ?? "text/plain",
        provider: this.name,
      };
    } catch {
      return null;
    }
  }
}
