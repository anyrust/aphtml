/**
 * Tests – ApHtml tool execution (page + module tools)
 */

import { ApHtml } from "../src/index";
import { MemoryStorage } from "../src/storage/memory";
import { MockBridge } from "../src/bridge/mock";
import { AP_TOOLS } from "../src/tools";

function makeApHtml(): { ap: ApHtml; bridge: MockBridge; storage: MemoryStorage } {
  const storage = new MemoryStorage();
  const bridge = new MockBridge();
  const ap = new ApHtml({ storage, bridge });
  return { ap, bridge, storage };
}

// ---------------------------------------------------------------------------
// Tool schema
// ---------------------------------------------------------------------------

describe("getTools()", () => {
  it("returns all tool schemas", () => {
    const { ap } = makeApHtml();
    const tools = ap.getTools();
    expect(tools.length).toBe(AP_TOOLS.length);
    for (const t of tools) {
      expect(t.name).toBeTruthy();
      expect(t.description.length).toBeGreaterThan(10);
      expect(t.inputSchema.type).toBe("object");
    }
  });

  it("every required param appears in properties", () => {
    const { ap } = makeApHtml();
    for (const t of ap.getTools()) {
      for (const req of t.inputSchema.required ?? []) {
        expect(t.inputSchema.properties).toHaveProperty(req);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Module tools
// ---------------------------------------------------------------------------

const THEME_CSS = `:root { --color-primary: #6200ee; --color-surface: #fff; }`;

describe("create_module", () => {
  it("creates a module and returns meta", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("create_module", {
      name: "theme",
      type: "css",
      code: THEME_CSS,
      purpose: "Global color tokens",
      exports: ["--color-primary"],
      tags: ["theme", "colors"],
    });
    expect(result.ok).toBe(true);
    const meta = result.data as { name: string; type: string };
    expect(meta.name).toBe("theme");
    expect(meta.type).toBe("css");
  });

  it("auto-injects AP-MODULE-HEADER into stored code", async () => {
    const { ap, storage } = makeApHtml();
    await ap.exec("create_module", { name: "utils", type: "js", code: "function foo(){}" });
    const mod = await storage.getModule("utils");
    expect(mod!.code).toContain("AP-MODULE-HEADER START");
  });
});

describe("list_modules", () => {
  it("returns created modules", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_module", { name: "a", type: "css", code: ".a{}" });
    await ap.exec("create_module", { name: "b", type: "js", code: "var b=1" });
    const result = await ap.exec("list_modules", {});
    expect(result.ok).toBe(true);
    const list = result.data as Array<{ name: string }>;
    expect(list.map((m) => m.name)).toContain("a");
    expect(list.map((m) => m.name)).toContain("b");
  });
});

describe("get_module", () => {
  it("returns the module code", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_module", { name: "theme", type: "css", code: THEME_CSS });
    const result = await ap.exec("get_module", { name: "theme" });
    expect(result.ok).toBe(true);
    const data = result.data as { code: string };
    expect(data.code).toContain("--color-primary");
  });

  it("returns error for unknown module", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("get_module", { name: "nope" });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not found");
  });
});

describe("delete_module", () => {
  it("deletes a module", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_module", { name: "tmp", type: "css", code: ".tmp{}" });
    const r = await ap.exec("delete_module", { name: "tmp" });
    expect(r.ok).toBe(true);
    const check = await ap.exec("get_module", { name: "tmp" });
    expect(check.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// deps_scan (reverse dependency lookup)
// ---------------------------------------------------------------------------

describe("deps_scan", () => {
  it("finds pages referencing a module", async () => {
    const { ap } = makeApHtml();
    // Create a module
    await ap.exec("create_module", { name: "theme", type: "css", code: ":root{}" });
    // Create a page that references the module
    const html = `<!DOCTYPE html>
<html>
<head>
  <link rel="stylesheet" href="./theme.css">
</head>
<body><p>Hello</p></body>
</html>`;
    await ap.exec("create_page", { name: "my-app", html });

    const result = await ap.exec("deps_scan", { name: "theme" });
    expect(result.ok).toBe(true);
    const data = result.data as any;
    expect(data.module).toBe("theme");
    expect(data.referencedByPages.length).toBe(1);
    expect(data.referencedByPages[0].name).toBe("my-app");
  });

  it("finds modules referencing another module", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_module", { name: "utils", type: "js", code: "export function foo(){}" });
    await ap.exec("create_module", {
      name: "app-logic",
      type: "js",
      code: "import { foo } from './utils.js';",
    });

    const result = await ap.exec("deps_scan", { name: "utils" });
    expect(result.ok).toBe(true);
    const data = result.data as any;
    expect(data.referencedByModules.length).toBe(1);
    expect(data.referencedByModules[0].name).toBe("app-logic");
  });

  it("returns error for unknown module", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("deps_scan", { name: "nope" });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not found");
  });
});

const SIMPLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Test</title></head>
<body><div id="app"><p>Hello World</p></div></body>
</html>`;

describe("create_page", () => {
  it("creates a page and returns meta", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("create_page", {
      name: "home",
      html: SIMPLE_HTML,
      title: "Home",
      summary: "Landing page",
    });
    expect(result.ok).toBe(true);
    const meta = result.data as { name: string };
    expect(meta.name).toBe("home");
  });

  it("auto-injects AP-PAGE-HEADER", async () => {
    const { ap, storage } = makeApHtml();
    await ap.exec("create_page", { name: "test", html: SIMPLE_HTML });
    const page = await storage.getPage("test");
    expect(page!.html).toContain("AP-PAGE-HEADER START");
  });

  it("shows in WebView when show:true", async () => {
    const { ap, bridge } = makeApHtml();
    await ap.exec("create_page", { name: "home", html: SIMPLE_HTML, show: true });
    const showCall = bridge.calls.find((c) => c.method === "showPage");
    expect(showCall).toBeDefined();
  });
});

describe("list_pages + search_pages", () => {
  it("lists created pages", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "alpha", html: SIMPLE_HTML, summary: "alpha page" });
    await ap.exec("create_page", { name: "beta", html: SIMPLE_HTML, summary: "beta page" });
    const list = await ap.exec("list_pages", {});
    const names = (list.data as Array<{ name: string }>).map((p) => p.name);
    expect(names).toContain("alpha");
    expect(names).toContain("beta");
  });

  it("searches by keyword", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "checkout", html: SIMPLE_HTML, summary: "payment checkout" });
    await ap.exec("create_page", { name: "profile", html: SIMPLE_HTML, summary: "user profile" });
    const result = await ap.exec("search_pages", { query: "payment" });
    const names = (result.data as Array<{ name: string }>).map((p) => p.name);
    expect(names).toContain("checkout");
    expect(names).not.toContain("profile");
  });
});

describe("get_page", () => {
  it("returns html and meta", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "detail", html: SIMPLE_HTML });
    const result = await ap.exec("get_page", { name: "detail" });
    expect(result.ok).toBe(true);
    const data = result.data as { html: string; meta: { name: string } };
    expect(data.meta.name).toBe("detail");
    expect(data.html).toContain("<html");
  });
});

describe("update_page", () => {
  it("full html replacement", async () => {
    const { ap, storage } = makeApHtml();
    await ap.exec("create_page", { name: "p", html: SIMPLE_HTML });
    await ap.exec("update_page", {
      name: "p",
      full_html: "<html><body><h1>Updated</h1></body></html>",
    });
    const page = await storage.getPage("p");
    expect(page!.html).toContain("Updated");
  });

  it("diff-based partial update applies changes", async () => {
    const { ap, storage } = makeApHtml();
    await ap.exec("create_page", { name: "q", html: SIMPLE_HTML });
    await ap.exec("update_page", {
      name: "q",
      diff: [
        "@@ -4,1 +4,1 @@",
        "-<body><div id=\"app\"><p>Hello World</p></div></body>",
        "+<body><div id=\"app\"><p>Patched!</p></div></body>",
      ].join("\n"),
    });
    const page = await storage.getPage("q");
    expect(page!.html).toContain("Patched!");
    expect(page!.html).not.toContain("Hello World");
  });
});

describe("show_page", () => {
  it("calls bridge.showPage", async () => {
    const { ap, bridge } = makeApHtml();
    await ap.exec("create_page", { name: "s", html: SIMPLE_HTML });
    bridge.clearCalls();
    await ap.exec("show_page", { name: "s" });
    expect(bridge.calls[0].method).toBe("showPage");
  });

  it("returns error if page missing", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("show_page", { name: "ghost" });
    expect(result.ok).toBe(false);
  });
});

describe("delete_page", () => {
  it("removes the page", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "del", html: SIMPLE_HTML });
    await ap.exec("delete_page", { name: "del" });
    const result = await ap.exec("get_page", { name: "del" });
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Page version history (CR-1)
// ---------------------------------------------------------------------------

describe("page version history", () => {
  it("create_page returns version '0'", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("create_page", { name: "v-test", html: SIMPLE_HTML });
    expect(result.ok).toBe(true);
    const data = result.data as any;
    expect(data.version).toBe("0");
  });

  it("update_page auto-increments version", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "v-test", html: SIMPLE_HTML });
    const r1 = await ap.exec("update_page", {
      name: "v-test",
      full_html: "<html><body>v1</body></html>",
    });
    expect(r1.ok).toBe(true);
    expect((r1.data as any).version).toBe("1");

    const r2 = await ap.exec("update_page", {
      name: "v-test",
      full_html: "<html><body>v2</body></html>",
    });
    expect((r2.data as any).version).toBe("2");
  });

  it("update_page with from_version creates branch", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "v-test", html: SIMPLE_HTML });
    await ap.exec("update_page", {
      name: "v-test",
      full_html: "<html><body>v1</body></html>",
    });
    await ap.exec("update_page", {
      name: "v-test",
      full_html: "<html><body>v2</body></html>",
    });

    // Branch from v1
    const branch = await ap.exec("update_page", {
      name: "v-test",
      full_html: "<html><body>branch from v1</body></html>",
      from_version: "1",
    });
    expect(branch.ok).toBe(true);
    expect((branch.data as any).version).toBe("1.0");
    expect((branch.data as any).parentVersion).toBe("1");
  });

  it("get_page with version returns specific version", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "v-test", html: SIMPLE_HTML, summary: "initial" });
    await ap.exec("update_page", {
      name: "v-test",
      full_html: "<html><body>Updated!</body></html>",
    });

    // Get HEAD (v1)
    const head = await ap.exec("get_page", { name: "v-test" });
    expect((head.data as any).html).toContain("Updated!");

    // Get v0
    const v0 = await ap.exec("get_page", { name: "v-test", version: "0" });
    expect(v0.ok).toBe(true);
    expect((v0.data as any).html).not.toContain("Updated!");
  });

  it("get_page includes versions[] in meta", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "v-test", html: SIMPLE_HTML });
    await ap.exec("update_page", {
      name: "v-test",
      full_html: "<html><body>v1</body></html>",
    });

    const result = await ap.exec("get_page", { name: "v-test" });
    const meta = (result.data as any).meta;
    expect(meta.versions).toBeDefined();
    expect(meta.versions.length).toBe(2);
    expect(meta.versions[0].version).toBe("0");
    expect(meta.versions[1].version).toBe("1");
  });

  it("list_pages includes version info", async () => {
    const { ap } = makeApHtml();
    await ap.exec("create_page", { name: "a", html: SIMPLE_HTML });
    await ap.exec("update_page", {
      name: "a",
      full_html: "<html><body>v1</body></html>",
    });

    const list = await ap.exec("list_pages", {});
    const pages = list.data as any[];
    const pageA = pages.find((p) => p.name === "a");
    expect(pageA.version).toBe("1");
    expect(pageA.versions.length).toBe(2);
  });
});
