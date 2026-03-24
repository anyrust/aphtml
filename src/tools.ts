/**
 * aphtml – LLM Tool Definitions
 *
 * This module provides:
 *   1. MCP / OpenAI-compatible tool schemas  (`AP_TOOLS`)
 *   2. A tool executor function               (built into ApHtml.exec())
 *
 * All 23 tools are designed to be called directly by an AI agent.
 * Each tool returns a structured JSON-serialisable result.
 *
 * Tool list:
 *   Page tools       create_page, update_page, show_page, get_page,
 *                    list_pages, search_pages, delete_page
 *   Module tools     create_module, update_module, get_module,
 *                    list_modules, delete_module
 *   Diagnostic tools deps_scan
 *   Nav tools        list_page_templates, search_page_templates
 *   Observe tools    eval_script, get_logs, clear_logs,
 *                    set_log_trigger, remove_log_trigger,
 *                    take_screenshot, start_recording, stop_recording
 */

import type { ApTool, ToolResult, NavSlot } from "./types";
import type { PageRegistry } from "./registry/page-registry";
import type { ModuleRegistry } from "./registry/module-registry";
import type { NavRegistry } from "./registry/nav-registry";
import type { LogRegistry } from "./registry/log-registry";

// ---------------------------------------------------------------------------
// Schema definitions (MCP-compatible)
// ---------------------------------------------------------------------------

export const AP_TOOLS: ApTool[] = [
  // ---- Page tools ----------------------------------------------------------
  {
    name: "create_page",
    description:
      "Create a new HTML page in the WebView registry. " +
      "The page is stored with an AP-PAGE-HEADER so the AI can later discover it. " +
      "Call list_modules first to reuse existing CSS/JS modules.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Unique page identifier (slug), e.g. 'dashboard' or 'login'.",
        },
        html: {
          type: "string",
          description: "Full HTML content of the page.",
        },
        title: {
          type: "string",
          description: "Human-readable page title.",
        },
        app_name: {
          type: "string",
          description: "Parent application name.",
        },
        summary: {
          type: "string",
          description: "One sentence description of what this page does.",
        },
        modules: {
          type: "array",
          items: { type: "string" },
          description: "List of module names from the registry that this page uses.",
        },
        slot: {
          type: "string",
          description:
            "NavSlot id where this page should appear, e.g. 'home-tab'. " +
            "Call list_nav_slots first to see available slots.",
        },
        template: {
          type: "string",
          description:
            "PageTemplate id used to scaffold the HTML, e.g. 'weather-card'. " +
            "Call list_page_templates first to pick the right layout.",
        },
        show: {
          type: "boolean",
          description: "If true, immediately display the page in a WebView after creating it.",
        },
      },
      required: ["name", "html"],
    },
  },
  {
    name: "update_page",
    description:
      "Update an existing page. Use 'full_html' to replace the entire content, " +
      "or 'selector' + 'html' for a targeted partial update (recommended for small changes). " +
      "Partial updates are applied live in the WebView via the bridge. " +
      "Creates a new version automatically. Use 'from_version' to branch from a specific version.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Page identifier to update.",
        },
        full_html: {
          type: "string",
          description: "New full HTML. Replaces the entire page content.",
        },
        selector: {
          type: "string",
          description: "CSS selector of the element to replace (e.g. '#main-chart', '.header').",
        },
        html: {
          type: "string",
          description: "Replacement outerHTML for the matched element.",
        },
        eval_script: {
          type: "string",
          description: "JavaScript to evaluate inside the live page (e.g. update state).",
        },
        from_version: {
          type: "string",
          description:
            "Branch from this version instead of HEAD. Creates a branch version like '1.0'. " +
            "Omit to auto-increment linearly from HEAD.",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "show_page",
    description:
      "Display a page in the WebView. The bridge must be configured. " +
      "The page must exist in the registry (call create_page first).",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Page identifier to display." },
      },
      required: ["name"],
    },
  },
  {
    name: "get_page",
    description:
      "Retrieve the full HTML source of a page. " +
      "Call this before editing to understand current content. " +
      "Returns version info and version history tree.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Page identifier." },
        version: {
          type: "string",
          description:
            "Optional version to retrieve (e.g. '0', '1', '1.0'). " +
            "Omit to get the latest HEAD version.",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "list_pages",
    description:
      "List all managed pages with their metadata (name, title, summary, modules, timestamps). " +
      "Use this to discover what pages already exist before creating new ones.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "search_pages",
    description: "Search pages by keyword (matches name, title, summary, app name).",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword." },
      },
      required: ["query"],
    },
  },
  {
    name: "delete_page",
    description: "Delete a page from the registry.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Page identifier to delete." },
      },
      required: ["name"],
    },
  },

  // ---- Module tools --------------------------------------------------------
  {
    name: "create_module",
    description:
      "Add a reusable CSS or JS module to the registry. " +
      "Include an AP-MODULE-HEADER comment in the code so other pages can discover it. " +
      "Modules are shared across pages – ideal for themes, utility functions, chart helpers, etc.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Unique module name/id, e.g. 'theme' or 'chart-utils'.",
        },
        type: {
          type: "string",
          enum: ["css", "js"],
          description: "Module type: 'css' for stylesheets, 'js' for scripts.",
        },
        code: {
          type: "string",
          description: "Full CSS or JavaScript source code.",
        },
        purpose: {
          type: "string",
          description: "One sentence describing what this module provides.",
        },
        exports: {
          type: "array",
          items: { type: "string" },
          description: "List of CSS classes / JS functions / variables exported.",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Keywords for discoverability (e.g. ['button', 'action']).",
        },
      },
      required: ["name", "type", "code"],
    },
  },
  {
    name: "update_module",
    description: "Replace the code of an existing module. The AP-MODULE-HEADER is preserved.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Module identifier to update." },
        code: { type: "string", description: "New full source code." },
      },
      required: ["name", "code"],
    },
  },
  {
    name: "get_module",
    description: "Retrieve the full source code of a module. Read this before reusing or editing.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Module identifier." },
      },
      required: ["name"],
    },
  },
  {
    name: "list_modules",
    description:
      "List all registered CSS/JS modules with metadata (name, type, purpose, exports, tags). " +
      "Call this first to understand what reusable assets are available.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "delete_module",
    description: "Delete a module from the registry.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Module identifier to delete." },
      },
      required: ["name"],
    },
  },

  // ---- Diagnostic tools ---------------------------------------------------
  {
    name: "deps_scan",
    description:
      "Reverse dependency lookup: given a module name, find all pages and modules that reference it. " +
      "Essential for refactoring, cleanup, and impact assessment before modifying a shared module.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Module name to look up reverse dependencies for.",
        },
      },
      required: ["name"],
    },
  },

  // ---- Nav tools -----------------------------------------------------------
  {
    name: "list_page_templates",
    description:
      "List all available page template layouts (weather-card, list-detail, dashboard-grid, " +
      "form, chart-canvas, 3d-canvas, media-player, blank, …). " +
      "Call this BEFORE create_page so you can pick the most appropriate scaffold " +
      "instead of writing the full HTML from scratch.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional keyword to filter templates (e.g. 'chart', 'game', 'form').",
        },
      },
    },
  },
  {
    name: "search_page_templates",
    description:
      "Search page templates by keyword (matches id, description, tags). " +
      "Returns matching templates with their scaffold HTML.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword, e.g. '3d', 'list', 'form'." },
      },
      required: ["query"],
    },
  },

  // ---- Observe tools -------------------------------------------------------
  {
    name: "eval_script",
    description:
      "Evaluate JavaScript in a live WebView page and get the return value. " +
      "Use this to read DOM state, trigger UI actions, or extract data from the running page. " +
      "Returns the serialised result of the last expression.",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "string", description: "Page name to evaluate in." },
        script: { type: "string", description: "JavaScript to evaluate. The return value of the last expression is returned." },
      },
      required: ["page", "script"],
    },
  },
  {
    name: "get_logs",
    description:
      "Read the in-process console-log buffer captured from all live pages. " +
      "Supports head/tail/all/filter modes. Use 'filter' with a pattern to search for errors, events, etc.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["all", "head", "tail", "filter", "since"],
          description: "Retrieval mode. Default: 'tail'.",
        },
        n: { type: "number", description: "Number of entries for head/tail mode. Default: 50." },
        pattern: { type: "string", description: "Regex or substring pattern for 'filter' mode." },
        page_id: { type: "string", description: "Optional – restrict to a single page." },
        level: {
          type: "string",
          enum: ["log", "info", "warn", "error", "debug"],
          description: "Optional – restrict to a log level.",
        },
        since: { type: "string", description: "ISO timestamp. Return only entries after this time (mode: since)." },
      },
      required: [],
    },
  },
  {
    name: "clear_logs",
    description: "Clear the console-log buffer, optionally scoped to a single page.",
    inputSchema: {
      type: "object",
      properties: {
        page_id: { type: "string", description: "Optional page id. Omit to clear all logs." },
      },
      required: [],
    },
  },
  {
    name: "set_log_trigger",
    description:
      "Register a named trigger that watches incoming log entries for a pattern. " +
      "When the pattern matches, the entry is captured and can be retrieved later. " +
      "Useful for waiting for a specific event or error without polling.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Unique trigger identifier." },
        pattern: { type: "string", description: "Regex or substring to match against log messages." },
        once: { type: "boolean", description: "If true, trigger fires only on the first match. Default: false." },
      },
      required: ["id", "pattern"],
    },
  },
  {
    name: "remove_log_trigger",
    description: "Remove a named log trigger and return the entries it captured.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Trigger id to remove." },
      },
      required: ["id"],
    },
  },
  {
    name: "take_screenshot",
    description:
      "Capture a screenshot of a live WebView page. " +
      "Returns a base64-encoded PNG image. " +
      "Works on canvas-based pages; requires html2canvas to be loaded for DOM pages.",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "string", description: "Page name to screenshot." },
      },
      required: ["page"],
    },
  },
  {
    name: "start_recording",
    description:
      "Start a video recording of a live canvas-based WebView page using MediaRecorder. " +
      "Call stop_recording to retrieve the base64-encoded webm video.",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "string", description: "Page name to record." },
      },
      required: ["page"],
    },
  },
  {
    name: "stop_recording",
    description:
      "Stop an active recording and return the base64-encoded webm video data. " +
      "Must be preceded by start_recording on the same page.",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "string", description: "Page name whose recording should stop." },
      },
      required: ["page"],
    },
  },
];

// ---------------------------------------------------------------------------
// Tool executor
// ---------------------------------------------------------------------------

export type RawArgs = Record<string, unknown>;

export async function executeToolCall(
  name: string,
  args: RawArgs,
  pages: PageRegistry,
  modules: ModuleRegistry,
  nav?: NavRegistry,
  logs?: LogRegistry,
): Promise<ToolResult> {
  try {
    switch (name) {
      // ---- Page tools ------------------------------------------------------
      case "create_page": {
        const page = await pages.create(String(args.name), {
          html: String(args.html),
          title: args.title ? String(args.title) : undefined,
          appName: args.app_name ? String(args.app_name) : undefined,
          summary: args.summary ? String(args.summary) : undefined,
          modules: Array.isArray(args.modules) ? (args.modules as string[]) : [],
          slot: args.slot ? String(args.slot) : undefined,
          template: args.template ? String(args.template) : undefined,
        });
        if (args.show === true) {
          try { await pages.show(page.name); } catch { /* bridge may not be configured */ }
        }
        return { ok: true, data: { ...page.meta, version: page.version } };
      }

      case "update_page": {
        const page = await pages.update(String(args.name), {
          fullHtml: args.full_html ? String(args.full_html) : undefined,
          selector: args.selector ? String(args.selector) : undefined,
          html: args.html !== undefined ? String(args.html) : undefined,
          evalScript: args.eval_script ? String(args.eval_script) : undefined,
          fromVersion: args.from_version ? String(args.from_version) : undefined,
        });
        return { ok: true, data: page.meta };
      }

      case "show_page": {
        await pages.show(String(args.name));
        return { ok: true, data: { shown: args.name } };
      }

      case "get_page": {
        const version = args.version ? String(args.version) : undefined;
        const page = await pages.get(String(args.name), version);
        if (!page) throw new Error(`Page "${args.name}" not found.`);
        return { ok: true, data: { name: page.name, html: page.html, meta: page.meta } };
      }

      case "list_pages": {
        const list = await pages.list();
        return { ok: true, data: list };
      }

      case "search_pages": {
        const results = await pages.search(String(args.query));
        return { ok: true, data: results };
      }

      case "delete_page": {
        const deleted = await pages.delete(String(args.name));
        return { ok: true, data: { deleted, name: args.name } };
      }

      // ---- Module tools ----------------------------------------------------
      case "create_module": {
        const mod = await modules.create(
          String(args.name),
          String(args.code),
          (args.type === "css" ? "css" : "js"),
          {
            purpose: args.purpose ? String(args.purpose) : undefined,
            exports: Array.isArray(args.exports) ? (args.exports as string[]) : [],
            tags: Array.isArray(args.tags) ? (args.tags as string[]) : [],
          }
        );
        return { ok: true, data: mod.meta };
      }

      case "update_module": {
        const mod = await modules.update(String(args.name), String(args.code));
        return { ok: true, data: mod.meta };
      }

      case "get_module": {
        const mod = await modules.get(String(args.name));
        if (!mod) throw new Error(`Module "${args.name}" not found.`);
        return { ok: true, data: { name: mod.name, code: mod.code, meta: mod.meta } };
      }

      case "list_modules": {
        const list = await modules.list();
        return { ok: true, data: list };
      }

      case "delete_module": {
        const deleted = await modules.delete(String(args.name));
        return { ok: true, data: { deleted, name: args.name } };
      }

      // ---- Diagnostic tools -------------------------------------------------
      case "deps_scan": {
        const moduleName = String(args.name);
        const mod = await modules.get(moduleName);
        if (!mod) throw new Error(`Module "${moduleName}" not found.`);

        // Scan all pages for references to this module
        const allPages = await pages.list();
        const referencedByPages: Array<{
          name: string;
          version: string;
          title: string | undefined;
          running: boolean;
          runningVersion: string | null;
        }> = [];

        for (const pm of allPages) {
          const page = await pages.get(pm.name);
          if (!page) continue;
          if (pageReferencesModule(page.html, moduleName)) {
            let running = false;
            let runningVersion: string | null = null;
            // Check running state via bridge if available
            if ((pages as any).bridge?.getRunningPages) {
              const runningPages = (pages as any).bridge.getRunningPages();
              const rp = runningPages?.[pm.name];
              if (rp) {
                running = rp.running;
                runningVersion = rp.version;
              }
            }
            referencedByPages.push({
              name: pm.name,
              version: pm.version ?? "0",
              title: pm.title,
              running,
              runningVersion,
            });
          }
        }

        // Scan all modules for references to this module
        const allModules = await modules.list();
        const referencedByModules: Array<{
          name: string;
          importedAs: string;
        }> = [];

        for (const mm of allModules) {
          if (mm.name === moduleName) continue;
          const otherMod = await modules.get(mm.name);
          if (!otherMod) continue;
          if (moduleReferencesModule(otherMod.code, moduleName)) {
            referencedByModules.push({
              name: mm.name,
              importedAs: moduleName,
            });
          }
        }

        return {
          ok: true,
          data: {
            module: moduleName,
            referencedByPages,
            referencedByModules,
          },
        };
      }

      // ---- Nav tools -------------------------------------------------------
      case "list_page_templates": {
        if (!nav) return { ok: true, data: { templates: [] } };
        const query = args.query ? String(args.query) : "";
        const templates = query ? nav.searchTemplates(query) : nav.listTemplates();
        return {
          ok: true,
          data: {
            templates: templates.map(t => ({
              id: t.id,
              description: t.description,
              tags: t.tags,
            })),
            summary: nav.summarizeTemplates(),
          },
        };
      }

      case "search_page_templates": {
        if (!nav) return { ok: true, data: { templates: [] } };
        const results = nav.searchTemplates(String(args.query));
        return { ok: true, data: { templates: results } };
      }

      // ---- Observe tools ---------------------------------------------------
      case "eval_script": {
        const result = await pages.evalScript(String(args.page), String(args.script));
        return { ok: true, data: { result } };
      }

      case "get_logs": {
        if (!logs) return { ok: true, data: { entries: [], total: 0 } };
        const mode = args.mode ? String(args.mode) : "tail";
        const n = args.n !== undefined ? Number(args.n) : 50;
        const pageId = args.page_id ? String(args.page_id) : undefined;
        const level = args.level as import("./types").LogLevel | undefined;
        let entries;
        if (mode === "head") {
          entries = logs.head(n, pageId);
        } else if (mode === "all") {
          entries = logs.all(pageId);
        } else if (mode === "filter") {
          const pattern = args.pattern ? String(args.pattern) : "";
          entries = logs.filter(pattern, pageId, level);
        } else if (mode === "since") {
          const since = args.since ? String(args.since) : new Date(0).toISOString();
          entries = logs.since(since, pageId);
        } else {
          // default: tail
          entries = logs.tail(n, pageId);
        }
        return { ok: true, data: { entries, total: entries.length, summary: logs.summarize() } };
      }

      case "clear_logs": {
        if (!logs) return { ok: true, data: { cleared: true } };
        logs.clear(args.page_id ? String(args.page_id) : undefined);
        return { ok: true, data: { cleared: true } };
      }

      case "set_log_trigger": {
        if (!logs) throw new Error("LogRegistry not configured.");
        logs.addTrigger(
          String(args.id),
          String(args.pattern),
          args.once === true,
        );
        return { ok: true, data: { id: args.id, registered: true } };
      }

      case "remove_log_trigger": {
        if (!logs) throw new Error("LogRegistry not configured.");
        const hits = logs.getTriggerHits(String(args.id));
        logs.removeTrigger(String(args.id));
        return { ok: true, data: { id: args.id, hits } };
      }

      case "take_screenshot": {
        const image = await pages.screenshotPage(String(args.page));
        return { ok: true, data: { image, encoding: "base64", format: "png" } };
      }

      case "start_recording": {
        await pages.startRecording(String(args.page));
        return { ok: true, data: { recording: true, page: args.page } };
      }

      case "stop_recording": {
        const video = await pages.stopRecording(String(args.page));
        return { ok: true, data: { video, encoding: "base64", format: "webm" } };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

// ---------------------------------------------------------------------------
// deps_scan helpers (reverse dependency detection)
// ---------------------------------------------------------------------------

/** Check if an HTML page references a module by name */
function pageReferencesModule(html: string, moduleName: string): boolean {
  // Check for <script type="aphtml/module" name="...">
  const apModuleRe = new RegExp(
    `<script[^>]+type\\s*=\\s*["']aphtml/module["'][^>]+name\\s*=\\s*["']${escapeRegex(moduleName)}["']`,
    "i"
  );
  if (apModuleRe.test(html)) return true;
  // Check alt attr order
  const apModuleAltRe = new RegExp(
    `<script[^>]+name\\s*=\\s*["']${escapeRegex(moduleName)}["'][^>]+type\\s*=\\s*["']aphtml/module["']`,
    "i"
  );
  if (apModuleAltRe.test(html)) return true;
  // Check import/require statements
  const importRe = new RegExp(
    `(?:import\\s+.*?from\\s+|import\\s*\\(\\s*|require\\s*\\(\\s*)['"](?:.*?\\/)?${escapeRegex(moduleName)}(?:\\.(?:js|css))?['"]`,
    "i"
  );
  if (importRe.test(html)) return true;
  // Check src/href attributes
  const srcRe = new RegExp(
    `(?:src|href)\\s*=\\s*["'](?:.*?\\/)?${escapeRegex(moduleName)}(?:\\.(?:js|css))?["']`,
    "i"
  );
  return srcRe.test(html);
}

/** Check if a module's code references another module by name */
function moduleReferencesModule(code: string, moduleName: string): boolean {
  const importRe = new RegExp(
    `(?:import\\s+.*?from\\s+|import\\s*\\(\\s*|require\\s*\\(\\s*)['"](?:.*?\\/)?${escapeRegex(moduleName)}(?:\\.(?:js|css))?['"]`,
    "i"
  );
  return importRe.test(code);
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
