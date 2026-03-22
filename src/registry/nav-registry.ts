/**
 * aphtml – NavRegistry
 *
 * Tracks two things:
 *   1. NavSlots  – named locations in the App's navigation (tabs, modals,
 *                  drawers…) where WebView pages can be rendered.
 *   2. PageTemplates – pre-defined HTML scaffold patterns the AI can pick
 *                  when building a new page (weather-card, list-detail, …).
 *
 * Both are held in memory. The host App seeds them via ApHtmlOptions at
 * startup; the AI can query them via the list_nav_slots / list_page_templates
 * tools to understand the layout before generating HTML.
 */

import type { NavSlot, PageTemplate } from "../types";

// ---------------------------------------------------------------------------
// Built-in page templates (sensible defaults; host app can add more)
// ---------------------------------------------------------------------------

export const DEFAULT_TEMPLATES: PageTemplate[] = [
  {
    id: "blank",
    description: "Empty canvas – no pre-set structure.",
    tags: ["minimal", "custom"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
</head><body>
{{CONTENT}}
</body></html>`,
  },
  {
    id: "card-hero",
    description: "Hero image or icon + title + body text. Good for detail / info screens.",
    tags: ["info", "detail", "hero"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
<style>
  body{margin:0;font-family:system-ui,sans-serif;background:#fff;color:#111}
  .hero{width:100%;height:200px;object-fit:cover;background:#e0e7ff;display:flex;align-items:center;justify-content:center;font-size:4rem}
  .content{padding:16px}
  h1{margin:0 0 8px;font-size:1.4rem}
  p{margin:0;line-height:1.6;color:#555}
</style>
</head><body>
<div class="hero">🌤️</div>
<div class="content">
  <h1>{{TITLE}}</h1>
  {{CONTENT}}
</div>
</body></html>`,
  },
  {
    id: "list-detail",
    description: "Scrollable item list with tap-to-detail. Good for feeds, news, tasks.",
    tags: ["list", "feed", "tasks", "news"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
<style>
  body{margin:0;font-family:system-ui,sans-serif;background:#f5f5f5}
  header{padding:16px;background:#fff;border-bottom:1px solid #eee;font-size:1.1rem;font-weight:600}
  ul{list-style:none;margin:0;padding:8px}
  li{background:#fff;border-radius:8px;margin-bottom:8px;padding:14px 16px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
</style>
</head><body>
<header>{{TITLE}}</header>
<ul id="list">{{CONTENT}}</ul>
</body></html>`,
  },
  {
    id: "dashboard-grid",
    description: "2-column metric cards grid. Good for stats, summaries, dashboards.",
    tags: ["dashboard", "stats", "metrics", "grid"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
<style>
  body{margin:0;padding:12px;font-family:system-ui,sans-serif;background:#f0f4f8}
  h2{margin:0 0 12px;font-size:1rem;color:#555}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
  .card{background:#fff;border-radius:10px;padding:16px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
  .card .value{font-size:1.8rem;font-weight:700;color:#1d4ed8}
  .card .label{font-size:.8rem;color:#888;margin-top:4px}
</style>
</head><body>
<h2>{{TITLE}}</h2>
<div class="grid" id="grid">{{CONTENT}}</div>
</body></html>`,
  },
  {
    id: "form",
    description: "Input form with submit button. Good for settings, login, search, create.",
    tags: ["form", "input", "settings", "login"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
<style>
  body{margin:0;padding:24px 16px;font-family:system-ui,sans-serif;background:#fff}
  h1{font-size:1.2rem;margin:0 0 20px}
  label{display:block;font-size:.85rem;color:#555;margin-bottom:4px}
  input,select,textarea{width:100%;padding:10px;border:1px solid #ddd;border-radius:6px;font-size:1rem;box-sizing:border-box;margin-bottom:16px}
  button{width:100%;padding:12px;background:#2563eb;color:#fff;border:none;border-radius:8px;font-size:1rem;cursor:pointer}
</style>
</head><body>
<h1>{{TITLE}}</h1>
<form id="form">{{CONTENT}}</form>
</body></html>`,
  },
  {
    id: "chart-canvas",
    description: "Full-width Chart.js canvas area with header. Good for data visualization.",
    tags: ["chart", "graph", "data", "analytics"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
<style>
  body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:#fff}
  h1{font-size:1rem;color:#333;margin:0 0 12px}
  .chart-wrap{position:relative;width:100%;aspect-ratio:16/9}
</style>
<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
</head><body>
<h1>{{TITLE}}</h1>
<div class="chart-wrap"><canvas id="chart"></canvas></div>
<script>{{CONTENT}}</script>
</body></html>`,
  },
  {
    id: "3d-canvas",
    description: "Fullscreen Three.js WebGL canvas. Good for 3D scenes and games.",
    tags: ["3d", "game", "canvas", "webgl", "three.js"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{background:#000;overflow:hidden}
  #c{display:block;width:100vw;height:100vh}
</style>
<script src="https://cdn.jsdelivr.net/npm/three@0.162/build/three.min.js"></script>
</head><body>
<canvas id="c"></canvas>
<script>{{CONTENT}}</script>
</body></html>`,
  },
  {
    id: "media-player",
    description: "Video or audio player with controls. Good for media content.",
    tags: ["video", "audio", "media", "player"],
    scaffold: `<!DOCTYPE html>
<html lang="zh"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{TITLE}}</title>
<style>
  body{margin:0;background:#000;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;color:#fff;font-family:system-ui,sans-serif}
  video,audio{width:100%;max-width:600px}
  h1{font-size:1rem;margin-bottom:12px;opacity:.8}
</style>
</head><body>
<h1>{{TITLE}}</h1>
{{CONTENT}}
</body></html>`,
  },
];

// ---------------------------------------------------------------------------
// NavRegistry class
// ---------------------------------------------------------------------------

export class NavRegistry {
  private slots = new Map<string, NavSlot>();
  private templates = new Map<string, PageTemplate>();

  constructor(initialSlots: NavSlot[] = [], initialTemplates: PageTemplate[] = []) {
    // seed with defaults
    for (const t of DEFAULT_TEMPLATES) this.templates.set(t.id, t);
    // apply host-provided overrides / additions
    for (const s of initialSlots) this.slots.set(s.id, s);
    for (const t of initialTemplates) this.templates.set(t.id, t);
  }

  // ---- NavSlot CRUD -------------------------------------------------------

  registerSlot(slot: NavSlot): NavSlot {
    this.slots.set(slot.id, slot);
    return slot;
  }

  getSlot(id: string): NavSlot | null {
    return this.slots.get(id) ?? null;
  }

  listSlots(): NavSlot[] {
    return [...this.slots.values()].sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  }

  removeSlot(id: string): boolean {
    return this.slots.delete(id);
  }

  /** Compact text summary for AI context injection */
  summarizeSlots(): string {
    const list = this.listSlots();
    if (list.length === 0) return "(no nav slots registered)";
    return list
      .map(s => `- ${s.id} [${s.type}]: ${s.label}${s.description ? " — " + s.description : ""}`)
      .join("\n");
  }

  // ---- PageTemplate CRUD --------------------------------------------------

  registerTemplate(tpl: PageTemplate): PageTemplate {
    this.templates.set(tpl.id, tpl);
    return tpl;
  }

  getTemplate(id: string): PageTemplate | null {
    return this.templates.get(id) ?? null;
  }

  listTemplates(): PageTemplate[] {
    return [...this.templates.values()];
  }

  removeTemplate(id: string): boolean {
    return this.templates.delete(id);
  }

  /**
   * Search templates by tag or description keyword.
   * Returns all if query is empty.
   */
  searchTemplates(query: string): PageTemplate[] {
    const q = query.toLowerCase().trim();
    if (!q) return this.listTemplates();
    return this.listTemplates().filter(
      t =>
        t.id.includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.tags.some(tag => tag.includes(q)),
    );
  }

  /** Compact summary for AI – id + description + tags */
  summarizeTemplates(): string {
    return this.listTemplates()
      .map(t => `- ${t.id}: ${t.description} [${t.tags.join(", ")}]`)
      .join("\n");
  }

  /**
   * Apply a template scaffold by substituting placeholders.
   * Returns the filled HTML, ready to be passed to create_page.
   */
  applyTemplate(id: string, title: string, content: string): string {
    const tpl = this.getTemplate(id);
    if (!tpl) throw new Error(`PageTemplate "${id}" not found.`);
    return tpl.scaffold
      .replace(/\{\{TITLE\}\}/g, title)
      .replace(/\{\{CONTENT\}\}/g, content);
  }
}
