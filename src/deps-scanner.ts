/**
 * aphtml – Dependency Scanner
 *
 * Scans an HTML page's source for referenced CSS/JS assets and
 * cross-references them against the module registry.
 *
 * Direct port of the key logic from sfhtml's module_deps.rs, adapted
 * for pure TypeScript / in-memory operation (no filesystem).
 *
 * Detected patterns:
 *   ES module       import ... from './utils.js'
 *   Dynamic import  import('./chart.js')
 *   Script src      <script src="./app.js">
 *   CSS link        <link rel="stylesheet" href="./theme.css">
 *   CSS @import     @import url('./base.css') or @import './base.css'
 *   HTML ref        <iframe src="..."> <object data="...">
 */

import type { Dep, DepType, DepScanResult } from "./types";
import type { ModuleRegistry } from "./registry/module-registry";

// ---------------------------------------------------------------------------
// Regex patterns (mirrors sfhtml scanner logic)
// ---------------------------------------------------------------------------

const ES_IMPORT_RE = /\bimport\s+(?:.*?\s+from\s+)?['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const SCRIPT_SRC_RE = /<script\b[^>]+\bsrc\s*=\s*['"]([^'"]+)['"]/gi;
const LINK_HREF_RE = /<link\b[^>]+\brel\s*=\s*['"]stylesheet['"][^>]+\bhref\s*=\s*['"]([^'"]+)['"]/gi;
const LINK_HREF_ALT_RE = /<link\b[^>]+\bhref\s*=\s*['"]([^'"]+)['"'][^>]+\brel\s*=\s*['"]stylesheet['"]/gi;
const CSS_IMPORT_RE = /@import\s+(?:url\s*\(\s*)?['"]([^'"]+)['"]/g;
const IFRAME_SRC_RE = /<(?:iframe|object)\b[^>]+\b(?:src|data)\s*=\s*['"]([^'"]+)['"]/gi;

function isRemote(src: string): boolean {
  return /^https?:\/\//.test(src) || src.startsWith("//") || src.startsWith("data:");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Scan an HTML string for all dependency references.
 *
 * @param pageName  Used in the result object
 * @param html      Raw HTML content
 * @param registry  Optional – if provided, each dep is matched against
 *                  the module registry so AI knows which ones are managed
 */
export async function scanDeps(
  pageName: string,
  html: string,
  registry?: ModuleRegistry
): Promise<DepScanResult> {
  const deps: Dep[] = [];
  const lines = html.split("\n");

  // We scan line-by-line to capture line numbers, mirroring sfhtml
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = lines[i];

    collectMatches(line, ES_IMPORT_RE, "js-module", lineNum, deps);
    collectMatches(line, DYNAMIC_IMPORT_RE, "js-module", lineNum, deps);
    collectMatches(line, SCRIPT_SRC_RE, "js-script", lineNum, deps);
    collectMatches(line, LINK_HREF_RE, "css-link", lineNum, deps);
    collectMatches(line, LINK_HREF_ALT_RE, "css-link", lineNum, deps);
    collectMatches(line, CSS_IMPORT_RE, "css-import", lineNum, deps);
    collectMatches(line, IFRAME_SRC_RE, "html-ref", lineNum, deps);
  }

  // Deduplicate (same source + type)
  const seen = new Set<string>();
  const unique = deps.filter((d) => {
    const key = `${d.type}:${d.source}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // Cross-reference registry
  let registryMatched = 0;
  if (registry) {
    for (const dep of unique) {
      const mod = await registry.matchSource(dep.source);
      if (mod) {
        dep.registryModule = mod.name;
        dep.preview = mod.purpose
          ? `[${mod.type}] ${mod.name} – ${mod.purpose}`
          : `[${mod.type}] ${mod.name}`;
        registryMatched++;
      }
    }
  }

  const local = unique.filter((d) => !d.isRemote).length;
  const remote = unique.filter((d) => d.isRemote).length;

  return {
    pageName,
    total: unique.length,
    local,
    remote,
    registryMatched,
    deps: unique,
  };
}

function collectMatches(
  line: string,
  re: RegExp,
  type: DepType,
  lineNum: number,
  out: Dep[]
): void {
  re.lastIndex = 0; // reset stateful regex
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    const source = match[1];
    if (source) {
      out.push({
        source,
        type,
        line: lineNum,
        isRemote: isRemote(source),
      });
    }
  }
}
