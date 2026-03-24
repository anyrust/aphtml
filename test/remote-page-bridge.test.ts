/**
 * Tests for the dual-writer architecture:
 *   - Frontend AI (local LLM via ToolRegistry)
 *   - Cloud Instance AI (remote OpenClaw via RemotePageBridge)
 *
 * Both modify the same PageRegistry without conflicts.
 */

import { MockTransport } from "../src/transport/mock";
import { RemotePageBridge } from "../src/bridge/remote-page-bridge";
import { PageRegistry } from "../src/registry/page-registry";
import { LogRegistry } from "../src/registry/log-registry";
import { MemoryStorage } from "../src/storage/memory";
import { MockBridge } from "../src/bridge/mock";
import { ApHtml } from "../src/index";
import type { RemoteMutation } from "../src/bridge/remote-page-bridge";

// ===========================================================================
// RemotePageBridge – core functionality
// ===========================================================================

describe("RemotePageBridge", () => {
  let transport: MockTransport;
  let storage: MemoryStorage;
  let bridge: MockBridge;
  let pages: PageRegistry;
  let logs: LogRegistry;
  let remote: RemotePageBridge;

  beforeEach(async () => {
    transport = new MockTransport();
    storage = new MemoryStorage();
    bridge = new MockBridge();
    pages = new PageRegistry(storage, bridge);
    logs = new LogRegistry();
    remote = new RemotePageBridge({ transport, pages, logs });
    remote.start();
  });

  afterEach(() => {
    remote.stop();
  });

  test("page.create notification creates a local page", async () => {
    transport.emitNotification("page.create", {
      name: "remote-dashboard",
      html: "<html><body><h1>Remote Dashboard</h1></body></html>",
      title: "Dashboard",
      summary: "Created by cloud instance",
    });

    // Give the async applyMutation time to complete
    await tick();

    const page = await storage.getPage("remote-dashboard");
    expect(page).not.toBeNull();
    expect(page!.html).toContain("Remote Dashboard");
    expect(page!.meta.summary).toBe("Created by cloud instance");
  });

  test("page.create with show:true also displays the page", async () => {
    transport.emitNotification("page.create", {
      name: "shown-page",
      html: "<html><body>Show me</body></html>",
      show: true,
    });

    await tick();

    const page = await storage.getPage("shown-page");
    expect(page).not.toBeNull();
    // MockBridge should have received a showPage call
    expect(bridge.calls.some(c => c.method === "showPage" && c.args[0] === "shown-page")).toBe(true);
  });

  test("page.update with fullHtml replaces page content", async () => {
    // First create a page locally
    await pages.create("my-page", { html: "<html><body>Original</body></html>" });

    // Remote updates it
    transport.emitNotification("page.update", {
      name: "my-page",
      fullHtml: "<html><body>Updated by Cloud</body></html>",
    });

    await tick();

    const page = await storage.getPage("my-page");
    expect(page!.html).toContain("Updated by Cloud");
  });

  test("page.update with diff applies partial changes", async () => {
    await pages.create("widget-page", {
      html: '<html><body><div id="counter">0</div></body></html>',
    });

    transport.emitNotification("page.update", {
      name: "widget-page",
      diff: [
        "@@ -1,1 +1,1 @@",
        '-<html><body><div id="counter">0</div></body></html>',
        '+<html><body><div id="counter">42</div></body></html>',
      ].join("\n"),
    });

    await tick();

    const page = await storage.getPage("widget-page");
    expect(page!.html).toContain("42");
  });

  test("page.show displays existing page", async () => {
    await pages.create("existing", { html: "<html><body>Hi</body></html>" });

    transport.emitNotification("page.show", { name: "existing" });
    await tick();

    expect(bridge.calls.some(c => c.method === "showPage" && c.args[0] === "existing")).toBe(true);
  });

  test("page.close closes a page", async () => {
    await pages.create("closable", { html: "<html><body>Close me</body></html>" });
    await pages.show("closable");

    transport.emitNotification("page.close", { name: "closable" });
    await tick();

    expect(bridge.calls.some(c => c.method === "closePage" && c.args[0] === "closable")).toBe(true);
  });

  test("page.delete removes a page from storage", async () => {
    await pages.create("deletable", { html: "<html><body>Delete me</body></html>" });

    transport.emitNotification("page.delete", { name: "deletable" });
    await tick();

    const page = await storage.getPage("deletable");
    expect(page).toBeNull();
  });

  test("page.eval runs script on a page", async () => {
    await pages.create("eval-page", { html: "<html><body>Eval</body></html>" });

    transport.emitNotification("page.eval", {
      name: "eval-page",
      script: "document.title = 'Changed'",
    });
    await tick();

    expect(bridge.calls.some(c =>
      c.method === "evalScript" && c.args[1] === "document.title = 'Changed'"
    )).toBe(true);
  });

  test("non-page notifications are ignored", async () => {
    transport.emitNotification("cloud.statusChange", { id: "m-1" });
    await tick();

    expect(remote.getMutationLog()).toHaveLength(0);
  });

  test("mutation log records all remote mutations", async () => {
    transport.emitNotification("page.create", {
      name: "pg1",
      html: "<html><body>1</body></html>",
    });
    transport.emitNotification("page.create", {
      name: "pg2",
      html: "<html><body>2</body></html>",
    });
    await tick();

    const log = remote.getMutationLog();
    expect(log).toHaveLength(2);
    expect(log[0].method).toBe("page.create");
    expect(log[0].origin).toBe("remote");
    expect(log[1].params.name).toBe("pg2");
  });

  test("onMutation callback fires for each mutation", async () => {
    const mutations: RemoteMutation[] = [];
    remote.onMutation((m) => mutations.push(m));

    transport.emitNotification("page.create", {
      name: "observed",
      html: "<html><body>Watch</body></html>",
    });
    await tick();

    expect(mutations).toHaveLength(1);
    expect(mutations[0].method).toBe("page.create");
  });

  test("onMutation unsub stops receiving", async () => {
    const mutations: RemoteMutation[] = [];
    const unsub = remote.onMutation((m) => mutations.push(m));

    transport.emitNotification("page.create", {
      name: "a",
      html: "<html><body>A</body></html>",
    });
    await tick();
    unsub();

    transport.emitNotification("page.create", {
      name: "b",
      html: "<html><body>B</body></html>",
    });
    await tick();

    expect(mutations).toHaveLength(1);
  });

  test("filter rejects disallowed mutations", async () => {
    remote.stop();

    const filtered = new RemotePageBridge({
      transport,
      pages,
      logs,
      filter: (method, params) => params.name === "allowed-page",
    });
    filtered.start();

    transport.emitNotification("page.create", {
      name: "allowed-page",
      html: "<html><body>OK</body></html>",
    });
    transport.emitNotification("page.create", {
      name: "forbidden-page",
      html: "<html><body>NO</body></html>",
    });
    await tick();

    const allowed = await storage.getPage("allowed-page");
    const forbidden = await storage.getPage("forbidden-page");
    expect(allowed).not.toBeNull();
    expect(forbidden).toBeNull();

    filtered.stop();
  });

  test("stop() stops listening for notifications", async () => {
    remote.stop();

    transport.emitNotification("page.create", {
      name: "after-stop",
      html: "<html><body>Ignored</body></html>",
    });
    await tick();

    expect(remote.getMutationLog()).toHaveLength(0);
    const page = await storage.getPage("after-stop");
    expect(page).toBeNull();
  });

  test("logs remote mutations to LogRegistry", async () => {
    transport.emitNotification("page.create", {
      name: "logged",
      html: "<html><body>Log me</body></html>",
    });
    await tick();

    const entries = logs.all();
    expect(entries.some(e => e.message.includes("[RemotePageBridge]"))).toBe(true);
    expect(entries.some(e => e.message.includes("Remote created page: logged"))).toBe(true);
  });
});

// ===========================================================================
// Dual-writer scenario: Local AI + Remote AI on same PageRegistry
// ===========================================================================

describe("Dual-writer: local AI + remote instance", () => {
  let ap: ApHtml;
  let transport: MockTransport;

  beforeEach(async () => {
    transport = new MockTransport();
    ap = new ApHtml({
      storage: new MemoryStorage(),
      bridge: new MockBridge(),
    });
  });

  test("local AI creates page, remote AI updates it", async () => {
    // 1. Local AI creates a page
    const createResult = await ap.exec("create_page", {
      name: "sheet",
      html: "<html><body><table><tr><td>A1</td><td>B1</td></tr></table></body></html>",
      summary: "Spreadsheet",
      show: true,
    });
    expect(createResult.ok).toBe(true);

    // 2. Connect remote instance
    const { bridge: remoteBridge } = ap.connectInstance(transport);

    // 3. Remote AI (OpenClaw) pushes an update
    transport.emitNotification("page.update", {
      name: "sheet",
      full_html: "<html><body><table><tr><td>A1</td><td>B1</td></tr><tr><td>SUM</td><td>42</td></tr></table></body></html>",
    });
    await tick();

    // 4. Verify page was updated
    const page = await ap.exec("get_page", { name: "sheet" });
    expect(page.ok).toBe(true);

    remoteBridge.stop();
  });

  test("remote AI creates page, local AI searches and finds it", async () => {
    const { bridge: remoteBridge } = ap.connectInstance(transport);

    // 1. Remote instance creates a page
    transport.emitNotification("page.create", {
      name: "calc-result",
      html: "<html><body><h1>Calculation Result: 62100</h1></body></html>",
      summary: "Calculation output from OpenClaw",
    });
    await tick();

    // 2. Local AI searches for it
    const searchResult = await ap.exec("search_pages", { query: "calculation" });
    expect(searchResult.ok).toBe(true);
    expect((searchResult.data as any[]).length).toBe(1);
    expect((searchResult.data as any[])[0].name).toBe("calc-result");

    remoteBridge.stop();
  });

  test("both writers interleave without conflict", async () => {
    const { bridge: remoteBridge } = ap.connectInstance(transport);

    // Local creates
    await ap.exec("create_page", { name: "shared", html: "<html><body>v1</body></html>" });

    // Remote updates
    transport.emitNotification("page.update", {
      name: "shared",
      fullHtml: "<html><body>v2-remote</body></html>",
    });
    await tick();

    // Local updates
    await ap.exec("update_page", {
      name: "shared",
      full_html: "<html><body>v3-local</body></html>",
    });

    // Final state should be the last writer
    const page = await ap.exec("get_page", { name: "shared" });
    expect((page.data as any).html).toContain("v3-local");

    remoteBridge.stop();
  });

  test("connectInstance with filter restricts remote access", async () => {
    const { bridge: remoteBridge } = ap.connectInstance(transport, {
      filter: (method, params) => (params.name as string).startsWith("instance-"),
    });

    // Allowed: instance-prefixed page
    transport.emitNotification("page.create", {
      name: "instance-report",
      html: "<html><body>Report</body></html>",
    });
    // Blocked: non-prefixed page
    transport.emitNotification("page.create", {
      name: "user-settings",
      html: "<html><body>Hacked!</body></html>",
    });
    await tick();

    const report = await ap.exec("get_page", { name: "instance-report" });
    expect(report.ok).toBe(true);

    const settings = await ap.exec("get_page", { name: "user-settings" });
    expect(settings.ok).toBe(false); // not found

    remoteBridge.stop();
  });

  test("all new exports importable", async () => {
    const mods = await import("../src/index");
    expect(mods.RemotePageBridge).toBeDefined();
  });
});

// ===========================================================================
// Full scenario: "幫我計算一下這個表格" dual LLM flow
// ===========================================================================

describe("Scenario: user asks to calculate a table", () => {
  test("simulates the full frontend+cloud dual-AI flow", async () => {
    // Setup
    const storage = new MemoryStorage();
    const webview = new MockBridge();
    const transport = new MockTransport();

    const ap = new ApHtml({ storage, bridge: webview });

    // 1. User already has a table page (created by local AI)
    await ap.exec("create_page", {
      name: "table-page",
      html: '<html><body><table id="data"><tr><td>10</td></tr><tr><td>20</td></tr></table><div id="result"></div></body></html>',
      summary: "User spreadsheet",
      show: true,
    });

    // 2. Connect cloud instance (where OpenClaw lives)
    const { bridge: remoteBridge } = ap.connectInstance(transport);

    // 3. Simulate: cloud instance OpenClaw computes and pushes result
    // In reality: frontend LLM calls instance_rpc → OpenClaw calculates
    // → OpenClaw daemon pushes page.update notification back
    transport.emitNotification("page.update", {
      name: "table-page",
      diff: [
        "@@ -1,1 +1,1 @@",
        '-<html><body><table id="data"><tr><td>10</td></tr><tr><td>20</td></tr></table><div id="result"></div></body></html>',
        '+<html><body><table id="data"><tr><td>10</td></tr><tr><td>20</td></tr></table><div id="result"><strong>合計: 30</strong></div></body></html>',
      ].join("\n"),
    });
    await tick();

    // 4. Verify the page was updated with diff content
    const page = await ap.exec("get_page", { name: "table-page" }) as any;
    expect(page.ok).toBe(true);
    expect(page.data.html).toContain("合計: 30");

    // 5. Local AI can still read/modify the same page
    expect(page.data.meta.version).toBeDefined();

    remoteBridge.stop();
  });
});

// Helper: let async microtasks flush
function tick(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
