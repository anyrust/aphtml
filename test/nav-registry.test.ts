/**
 * aphtml – NavRegistry Tests
 *
 * Tests for:
 *   - NavSlot CRUD (register, list, summarize)
 *   - PageTemplate CRUD (list, search, apply scaffold)
 *   - Tool integration: list_nav_slots, register_nav_slot,
 *                       list_page_templates, search_page_templates
 *   - create_page with slot + template fields stored in meta
 */

import { ApHtml } from "../src/index";
import { NavRegistry, DEFAULT_TEMPLATES } from "../src/registry/nav-registry";
import { MemoryStorage } from "../src/storage/memory";
import { MockBridge } from "../src/bridge/mock";
import type { NavSlot } from "../src/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const THREE_SLOTS: NavSlot[] = [
  { id: "home-tab",    label: "Home",    type: "tab",      order: 0, description: "App home screen" },
  { id: "explore-tab", label: "Explore", type: "tab",      order: 1 },
  { id: "main-modal",  label: "Modal",   type: "modal" },
];

function makeAp(slots: NavSlot[] = []) {
  return new ApHtml({
    storage: new MemoryStorage(),
    bridge: new MockBridge(),
    navSlots: slots,
  });
}

// ---------------------------------------------------------------------------
// NavRegistry unit tests
// ---------------------------------------------------------------------------

describe("NavRegistry – slots", () => {
  test("lists slots sorted by order", () => {
    const reg = new NavRegistry(THREE_SLOTS);
    const list = reg.listSlots();
    expect(list[0].id).toBe("home-tab");
    expect(list[1].id).toBe("explore-tab");
    // modal has no order → sorted last
    expect(list[2].id).toBe("main-modal");
  });

  test("registerSlot adds new slot", () => {
    const reg = new NavRegistry();
    reg.registerSlot({ id: "profile-tab", label: "Profile", type: "tab", order: 2 });
    expect(reg.getSlot("profile-tab")).toBeTruthy();
  });

  test("summarizeSlots returns text block", () => {
    const reg = new NavRegistry(THREE_SLOTS);
    const summary = reg.summarizeSlots();
    expect(summary).toContain("home-tab");
    expect(summary).toContain("[tab]");
    expect(summary).toContain("App home screen");
  });

  test("removeSlot deletes correctly", () => {
    const reg = new NavRegistry(THREE_SLOTS);
    expect(reg.removeSlot("main-modal")).toBe(true);
    expect(reg.getSlot("main-modal")).toBeNull();
  });
});

describe("NavRegistry – templates", () => {
  test("DEFAULT_TEMPLATES are pre-loaded", () => {
    const reg = new NavRegistry();
    const ids = reg.listTemplates().map(t => t.id);
    expect(ids).toContain("blank");
    expect(ids).toContain("list-detail");
    expect(ids).toContain("3d-canvas");
    expect(ids).toContain("dashboard-grid");
  });

  test("searchTemplates filters by tag", () => {
    const reg = new NavRegistry();
    const results = reg.searchTemplates("game");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].id).toBe("3d-canvas");
  });

  test("searchTemplates filters by description keyword", () => {
    const reg = new NavRegistry();
    const results = reg.searchTemplates("chart");
    expect(results.some(r => r.id === "chart-canvas")).toBe(true);
  });

  test("applyTemplate substitutes placeholders", () => {
    const reg = new NavRegistry();
    const html = reg.applyTemplate("blank", "My Title", "<p>Hello</p>");
    expect(html).toContain("<title>My Title</title>");
    expect(html).toContain("<p>Hello</p>");
    expect(html).not.toContain("{{TITLE}}");
    expect(html).not.toContain("{{CONTENT}}");
  });

  test("applyTemplate throws for unknown id", () => {
    const reg = new NavRegistry();
    expect(() => reg.applyTemplate("not-a-template", "x", "y")).toThrow("not found");
  });

  test("host-provided templates override defaults", () => {
    const custom = { id: "blank", description: "Custom blank", tags: ["x"], scaffold: "<h1>{{TITLE}}</h1>" };
    const reg = new NavRegistry([], [custom]);
    expect(reg.getTemplate("blank")?.description).toBe("Custom blank");
  });
});

// ---------------------------------------------------------------------------
// Tool integration tests
// ---------------------------------------------------------------------------

describe("tool: list_nav_slots", () => {
  test("returns registered slots", async () => {
    const ap = makeAp(THREE_SLOTS);
    const res = await ap.exec("list_nav_slots", {});
    expect(res.ok).toBe(true);
    const d = res.data as { slots: NavSlot[]; summary: string };
    expect(d.slots).toHaveLength(3);
    expect(d.summary).toContain("home-tab");
  });

  test("returns empty when no slots registered", async () => {
    const ap = makeAp([]);
    const res = await ap.exec("list_nav_slots", {});
    expect(res.ok).toBe(true);
    const d = res.data as { slots: NavSlot[]; summary: string };
    expect(d.slots).toHaveLength(0);
  });
});

describe("tool: register_nav_slot", () => {
  test("adds a new slot at runtime", async () => {
    const ap = makeAp([]);
    const res = await ap.exec("register_nav_slot", {
      id: "new-tab",
      label: "New",
      type: "tab",
      order: 0,
      description: "Freshly added",
    });
    expect(res.ok).toBe(true);
    // confirm it appears in list
    const list = await ap.exec("list_nav_slots", {});
    const d = list.data as { slots: NavSlot[] };
    expect(d.slots.some(s => s.id === "new-tab")).toBe(true);
  });
});

describe("tool: list_page_templates", () => {
  test("returns all templates without query", async () => {
    const ap = makeAp();
    const res = await ap.exec("list_page_templates", {});
    expect(res.ok).toBe(true);
    const d = res.data as { templates: unknown[]; summary: string };
    expect(d.templates.length).toBe(DEFAULT_TEMPLATES.length);
    expect(d.summary).toContain("3d-canvas");
  });

  test("filters by query", async () => {
    const ap = makeAp();
    const res = await ap.exec("list_page_templates", { query: "form" });
    expect(res.ok).toBe(true);
    const d = res.data as { templates: Array<{ id: string }> };
    expect(d.templates.some(t => t.id === "form")).toBe(true);
  });
});

describe("tool: search_page_templates", () => {
  test("returns matching templates with scaffold", async () => {
    const ap = makeAp();
    const res = await ap.exec("search_page_templates", { query: "3d" });
    expect(res.ok).toBe(true);
    const d = res.data as { templates: Array<{ id: string; scaffold: string }> };
    expect(d.templates.length).toBeGreaterThan(0);
    expect(d.templates[0].scaffold).toContain("three.min.js");
  });
});

// ---------------------------------------------------------------------------
// create_page with slot + template
// ---------------------------------------------------------------------------

describe("create_page with slot + template", () => {
  test("stores slot and template in PageMeta", async () => {
    const ap = makeAp(THREE_SLOTS);
    const res = await ap.exec("create_page", {
      name: "weather",
      html: "<!DOCTYPE html><html><body><p>weather</p></body></html>",
      title: "Weather",
      slot: "home-tab",
      template: "card-hero",
    });
    expect(res.ok).toBe(true);
    const meta = res.data as { slot?: string; template?: string };
    expect(meta.slot).toBe("home-tab");
    expect(meta.template).toBe("card-hero");
  });

  test("create_page without slot/template still works", async () => {
    const ap = makeAp();
    const res = await ap.exec("create_page", {
      name: "plain",
      html: "<html><body></body></html>",
    });
    expect(res.ok).toBe(true);
    const meta = res.data as { slot?: string; template?: string };
    expect(meta.slot).toBeUndefined();
    expect(meta.template).toBeUndefined();
  });
});
