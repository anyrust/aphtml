/**
 * aphtml – Header Parser
 *
 * Parses AP-PAGE-HEADER and AP-MODULE-HEADER comment blocks embedded in HTML/CSS/JS files.
 *
 * AP-PAGE-HEADER format (inside an HTML comment block):
 *   Starts with: <!-- AP-PAGE-HEADER START
 *   Ends with:   AP-PAGE-HEADER END -->
 *   Sections: Page, App, Title, Purpose, Modules, Changelog
 *
 * AP-MODULE-HEADER format (inside a block comment, CSS or JS):
 *   Starts with: (slash-star) AP-MODULE-HEADER START
 *   Ends with:   AP-MODULE-HEADER END (star-slash)
 *   Sections: Module, Type, Purpose, Exports, Tags
 */

import type { PageMeta, ModuleMeta, ModuleType } from "./types";

const PAGE_HEADER_START = "AP-PAGE-HEADER START";
const PAGE_HEADER_END = "AP-PAGE-HEADER END";
const MODULE_HEADER_START = "AP-MODULE-HEADER START";
const MODULE_HEADER_END = "AP-MODULE-HEADER END";

// ---------------------------------------------------------------------------
// Page header
// ---------------------------------------------------------------------------

export interface ParsedPageHeader {
  name: string;
  title?: string;
  appName?: string;
  summary?: string;
  modules: string[];
  changelog: string[];
  rawMarkdown: string;
  startLine: number;
  endLine: number;
}

/** Extract and parse an AP-PAGE-HEADER from HTML content */
export function parsePageHeader(content: string): ParsedPageHeader | null {
  const lines = content.split("\n");
  let startLine = -1;
  let endLine = -1;

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(PAGE_HEADER_START)) startLine = i;
    if (startLine >= 0 && lines[i].includes(PAGE_HEADER_END)) {
      endLine = i;
      break;
    }
  }
  if (startLine < 0 || endLine < 0) return null;

  // Collect inner lines (between marker lines)
  const inner = lines.slice(startLine + 1, endLine);
  const markdown = inner.join("\n");

  return parsePageMarkdown(markdown, startLine + 1, endLine + 1);
}

function parsePageMarkdown(
  markdown: string,
  startLine: number,
  endLine: number
): ParsedPageHeader {
  const lines = markdown.split("\n");
  let name = "";
  let title: string | undefined;
  let appName: string | undefined;
  let summary: string | undefined;
  const modules: string[] = [];
  const changelog: string[] = [];
  let currentSection = "";

  for (const line of lines) {
    const trimmed = line.trim();

    // # Page: dashboard (title-style name)
    const titleMatch = trimmed.match(/^#\s+Page:\s*(.+)/i);
    if (titleMatch) {
      name = titleMatch[1].trim();
      continue;
    }
    // ## App: MyApp
    const appMatch = trimmed.match(/^##\s+App:\s*(.+)/i);
    if (appMatch) {
      appName = appMatch[1].trim();
      continue;
    }
    // ## Title: Human Readable Title
    const titMatch = trimmed.match(/^##\s+Title:\s*(.+)/i);
    if (titMatch) {
      title = titMatch[1].trim();
      continue;
    }
    // ## SectionName
    const sectionMatch = trimmed.match(/^##\s+(.+)/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim().toLowerCase();
      continue;
    }
    // List items
    const listMatch = trimmed.match(/^-\s+(.+)/);
    if (listMatch) {
      const value = listMatch[1].trim();
      if (currentSection === "modules") {
        modules.push(value);
      } else if (currentSection === "changelog") {
        changelog.push(value);
      }
      continue;
    }
    // Freeform text under a section
    if (trimmed && currentSection === "purpose") {
      summary = summary ? `${summary} ${trimmed}` : trimmed;
    }
  }

  return { name, title, appName, summary, modules, changelog, rawMarkdown: markdown, startLine, endLine };
}

// ---------------------------------------------------------------------------
// Module header
// ---------------------------------------------------------------------------

export interface ParsedModuleHeader {
  name: string;
  type: ModuleType;
  purpose?: string;
  exports: string[];
  tags: string[];
  rawMarkdown: string;
  startLine: number;
  endLine: number;
}

/** Extract and parse an AP-MODULE-HEADER from CSS or JS content */
export function parseModuleHeader(content: string): ParsedModuleHeader | null {
  const lines = content.split("\n");
  let startLine = -1;
  let endLine = -1;

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(MODULE_HEADER_START)) startLine = i;
    if (startLine >= 0 && lines[i].includes(MODULE_HEADER_END)) {
      endLine = i;
      break;
    }
  }
  if (startLine < 0 || endLine < 0) return null;

  const inner = lines.slice(startLine + 1, endLine);
  const markdown = inner.join("\n");

  return parseModuleMarkdown(markdown, startLine + 1, endLine + 1);
}

function parseModuleMarkdown(
  markdown: string,
  startLine: number,
  endLine: number
): ParsedModuleHeader {
  const lines = markdown.split("\n");
  let name = "";
  let type: ModuleType = "js";
  let purpose: string | undefined;
  const exports: string[] = [];
  const tags: string[] = [];
  let currentSection = "";

  for (const line of lines) {
    const trimmed = line.trim();

    // # Module: theme
    const modMatch = trimmed.match(/^#\s+Module:\s*(.+)/i);
    if (modMatch) {
      name = modMatch[1].trim();
      continue;
    }
    // ## Type: css
    const typeMatch = trimmed.match(/^##\s+Type:\s*(css|js)/i);
    if (typeMatch) {
      type = typeMatch[1].toLowerCase() as ModuleType;
      continue;
    }
    // ## SectionName
    const sectionMatch = trimmed.match(/^##\s+(.+)/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim().toLowerCase();
      continue;
    }
    // List items
    const listMatch = trimmed.match(/^-\s+(.+)/);
    if (listMatch) {
      const value = listMatch[1].trim();
      if (currentSection === "exports") {
        exports.push(value);
      } else if (currentSection === "tags") {
        tags.push(value);
      }
      continue;
    }
    // Inline tags (comma separated)
    if (trimmed && currentSection === "tags" && !trimmed.startsWith("-")) {
      tags.push(...trimmed.split(",").map((t) => t.trim()).filter(Boolean));
      continue;
    }
    if (trimmed && currentSection === "purpose") {
      purpose = purpose ? `${purpose} ${trimmed}` : trimmed;
    }
  }

  return { name, type, purpose, exports, tags, rawMarkdown: markdown, startLine, endLine };
}

// ---------------------------------------------------------------------------
// Header generators – used by createPage / createModule
// ---------------------------------------------------------------------------

/** Generate an AP-PAGE-HEADER block to inject at the top of an HTML file */
export function generatePageHeader(meta: Omit<PageMeta, "createdAt" | "updatedAt" | "version" | "parentVersion" | "versions">): string {
  const moduleLines = meta.modules.map((m) => `- ${m}`).join("\n");
  const today = new Date().toISOString().slice(0, 10);
  return [
    "<!-- AP-PAGE-HEADER START",
    `# Page: ${meta.name}`,
    meta.appName ? `## App: ${meta.appName}` : null,
    meta.title ? `## Title: ${meta.title}` : null,
    "## Purpose",
    meta.summary ?? "(no summary)",
    "## Modules",
    moduleLines || "- (none)",
    "## Changelog",
    `- ${today}: initial`,
    "AP-PAGE-HEADER END -->",
  ]
    .filter((l) => l !== null)
    .join("\n");
}

/** Generate an AP-MODULE-HEADER block to inject at the top of a CSS/JS file */
export function generateModuleHeader(
  meta: Omit<ModuleMeta, "createdAt" | "updatedAt">
): string {
  const exportLines = (meta.exports ?? []).map((e) => `- ${e}`).join("\n");
  const tagLine = (meta.tags ?? []).join(", ");
  const open = meta.type === "css" ? "/*" : "/*";
  const close = "*/";
  return [
    `${open} AP-MODULE-HEADER START`,
    `# Module: ${meta.name}`,
    `## Type: ${meta.type}`,
    "## Purpose",
    meta.purpose ?? "(no description)",
    "## Exports",
    exportLines || "- (none)",
    "## Tags",
    tagLine || "(none)",
    `AP-MODULE-HEADER END ${close}`,
  ].join("\n");
}

/** Check if content contains a page header */
export function hasPageHeader(content: string): boolean {
  return content.includes(PAGE_HEADER_START);
}

/** Check if content contains a module header */
export function hasModuleHeader(content: string): boolean {
  return content.includes(MODULE_HEADER_START);
}

/** Strip existing page header from content (returns clean content) */
export function stripPageHeader(content: string): string {
  const startIdx = content.indexOf("<!-- AP-PAGE-HEADER START");
  if (startIdx < 0) return content;
  const endMarker = "AP-PAGE-HEADER END -->";
  const endIdx = content.indexOf(endMarker, startIdx);
  if (endIdx < 0) return content;
  return content.slice(0, startIdx) + content.slice(endIdx + endMarker.length).replace(/^\n/, "");
}

/** Strip existing module header from content */
export function stripModuleHeader(content: string): string {
  const startMarker = "/* AP-MODULE-HEADER START";
  const endMarker = "AP-MODULE-HEADER END */";
  const startIdx = content.indexOf(startMarker);
  if (startIdx < 0) return content;
  const endIdx = content.indexOf(endMarker, startIdx);
  if (endIdx < 0) return content;
  return content.slice(0, startIdx) + content.slice(endIdx + endMarker.length).replace(/^\n/, "");
}
