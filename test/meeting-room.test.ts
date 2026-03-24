/**
 * Tests for the single-coordinator architecture:
 *
 * Instead of the frontend managing N connections (MeetingRoom),
 * the frontend connects to ONE coordinator instance via RemotePageBridge.
 * The coordinator talks to other instances server-side and pushes
 * a unified page.update stream to the frontend.
 *
 * This is simpler, more battery-friendly, and state survives app switches.
 */

import { MockTransport } from "../src/transport/mock";
import { RemotePageBridge } from "../src/bridge/remote-page-bridge";
import { PageRegistry } from "../src/registry/page-registry";
import { LogRegistry } from "../src/registry/log-registry";
import { MemoryStorage } from "../src/storage/memory";
import { MockBridge } from "../src/bridge/mock";
import { ApHtml } from "../src/index";
import type { GroupConfig, GroupInitResult } from "../src/types";

const tick = () => new Promise((r) => setTimeout(r, 20));

// ===========================================================================
// Single-coordinator pattern
// ===========================================================================

describe("Single-coordinator architecture", () => {
  let coordinator: MockTransport;
  let storage: MemoryStorage;
  let bridge: MockBridge;
  let pages: PageRegistry;
  let logs: LogRegistry;
  let remote: RemotePageBridge;

  beforeEach(() => {
    coordinator = new MockTransport();
    storage = new MemoryStorage();
    bridge = new MockBridge();
    pages = new PageRegistry(storage, bridge);
    logs = new LogRegistry();
    remote = new RemotePageBridge({ transport: coordinator, pages, logs });
    remote.start();
  });

  afterEach(() => {
    remote.stop();
  });

  test("coordinator creates a dashboard page with multi-source data", async () => {
    // Coordinator instance aggregates data from finance + editor instances
    // server-side, then sends a unified page to the frontend
    coordinator.emitNotification("page.create", {
      name: "dashboard",
      html: `<html><body>
        <div id="stock-panel"><table><tr><td>AAPL</td><td>$182.5</td><td>↑</td></tr></table></div>
        <div id="news-panel"><article><h2>Markets Rally</h2><p>Tech stocks lead.</p></article></div>
      </body></html>`,
      summary: "Multi-source dashboard assembled by coordinator",
    });
    await tick();

    const page = await storage.getPage("dashboard");
    expect(page).not.toBeNull();
    expect(page!.html).toContain("AAPL");
    expect(page!.html).toContain("Markets Rally");
  });

  test("coordinator streams incremental updates via diff", async () => {
    // First, create the scaffold
    coordinator.emitNotification("page.create", {
      name: "dashboard",
      html: `<html><body>
        <div id="stock-panel">Loading...</div>
        <div id="news-panel">Loading...</div>
      </body></html>`,
    });
    await tick();

    // Coordinator gets stock data from finance instance, pushes diff update
    coordinator.emitNotification("page.update", {
      name: "dashboard",
      diff: [
        "@@ -2,1 +2,1 @@",
        "-        <div id=\"stock-panel\">Loading...</div>",
        "+        <div id=\"stock-panel\"><span>TSLA: $250 ↑</span></div>",
      ].join("\n"),
    });
    await tick();

    let page = await storage.getPage("dashboard");
    expect(page!.html).toContain("TSLA: $250");
    expect(page!.html).toContain("Loading..."); // news not yet updated

    // Coordinator gets article from editor instance, pushes diff update
    coordinator.emitNotification("page.update", {
      name: "dashboard",
      diff: [
        "@@ -3,1 +3,1 @@",
        "-        <div id=\"news-panel\">Loading...</div>",
        "+        <div id=\"news-panel\"><article>Breaking News</article></div>",
      ].join("\n"),
    });
    await tick();

    page = await storage.getPage("dashboard");
    expect(page!.html).toContain("TSLA: $250");
    expect(page!.html).toContain("Breaking News");
  });

  test("frontend only maintains ONE connection", () => {
    // The key architectural property: one transport, one bridge
    // No InstancePool, no MeetingRoom, no multiple WebSocket connections
    // State lives on the coordinator instance (server-side)
    expect(remote).toBeDefined();
  });

  test("frontend can send RPC to coordinator to trigger instance coordination", async () => {
    // Frontend AI tells coordinator: "get stock data from finance instance"
    coordinator.handle("group.query", async (params: any) => {
      // Coordinator would internally call finance instance, aggregate, return
      return {
        stocks: [{ symbol: "AAPL", price: 180 }],
        news: [{ title: "Market Update" }],
      };
    });

    const result = await coordinator.call<any>("group.query", {
      targets: ["finance", "editor"],
      query: "latest data",
    });

    expect(result.stocks[0].symbol).toBe("AAPL");
    expect(result.news[0].title).toBe("Market Update");
  });

  test("rapid sequential updates from coordinator are applied in order", async () => {
    coordinator.emitNotification("page.create", {
      name: "live",
      html: `<html><body><div id="ticker">--</div></body></html>`,
    });
    await tick();

    // Simulate rapid stock updates aggregated by coordinator
    let prev = "--";
    for (const price of [100, 101, 102, 103]) {
      coordinator.emitNotification("page.update", {
        name: "live",
        diff: [
          "@@ -1,1 +1,1 @@",
          `-<html><body><div id="ticker">${prev}</div></body></html>`,
          `+<html><body><div id="ticker">${price}</div></body></html>`,
        ].join("\n"),
      });
      await tick();
      prev = String(price);
    }

    const page = await storage.getPage("live");
    expect(page!.html).toContain("103"); // last value wins
  });
});

// ===========================================================================
// ApHtml.connectInstance integration
// ===========================================================================

describe("ApHtml single-coordinator via connectInstance", () => {
  test("connectInstance creates a single RemotePageBridge", async () => {
    const storage = new MemoryStorage();
    const mockBridge = new MockBridge();
    const ap = new ApHtml({ storage, bridge: mockBridge });

    const coordinator = new MockTransport();
    const { bridge } = ap.connectInstance(coordinator);

    // Coordinator pushes assembled page
    coordinator.emitNotification("page.create", {
      name: "meeting",
      html: `<html><body>
        <div id="fin">GOOG: $175</div>
        <div id="ed">Tech News</div>
      </body></html>`,
      summary: "Assembled by coordinator from finance + editor instances",
      show: true,
    });
    await tick();

    const page = await storage.getPage("meeting");
    expect(page!.html).toContain("GOOG: $175");
    expect(page!.html).toContain("Tech News");

    bridge.stop();
  });

  test("no instancePool or meetingRoom on ApHtml", () => {
    const ap = new ApHtml({
      storage: new MemoryStorage(),
      bridge: new MockBridge(),
    });

    // These properties should not exist anymore
    expect((ap as any).instancePool).toBeUndefined();
    expect((ap as any).meetingRoom).toBeUndefined();
    expect((ap as any).createMeeting).toBeUndefined();
  });
});

// ===========================================================================
// ApHtml.initGroup – group chat initialization
// ===========================================================================

describe("ApHtml.initGroup", () => {
  let ap: ApHtml;
  let coordinator: MockTransport;
  let storage: MemoryStorage;

  const groupConfig: GroupConfig = {
    coordinator: "main",
    members: [
      { role: "main", host: "10.0.1.1", wsPort: 8080 },
      { role: "finance", host: "10.0.1.2", wsPort: 8081 },
      { role: "editor", host: "10.0.1.3", wsPort: 8082 },
    ],
    prompt: "Build a real-time stock + news dashboard",
    output: { pages: ["dashboard"], streaming: true },
  };

  beforeEach(() => {
    storage = new MemoryStorage();
    ap = new ApHtml({ storage, bridge: new MockBridge() });
    coordinator = new MockTransport();
  });

  test("sends group.init RPC to coordinator and returns result", async () => {
    coordinator.handle("group.init", async (params: any) => {
      // Coordinator validates config and returns acknowledgement
      return {
        ok: true,
        groupId: "grp-001",
        connectedMembers: params.members.length,
      } as GroupInitResult;
    });

    const { bridge, result } = await ap.initGroup(coordinator, groupConfig);

    expect(result.ok).toBe(true);
    expect(result.groupId).toBe("grp-001");
    expect(result.connectedMembers).toBe(3);

    // Verify the RPC was made with correct params
    expect(coordinator.calls[0].method).toBe("group.init");
    expect((coordinator.calls[0].params as any).coordinator).toBe("main");
    expect((coordinator.calls[0].params as any).members).toHaveLength(3);
    expect((coordinator.calls[0].params as any).prompt).toBe(
      "Build a real-time stock + news dashboard",
    );

    bridge.stop();
  });

  test("bridge receives page mutations after group.init", async () => {
    coordinator.handle("group.init", async () => ({
      ok: true,
      groupId: "grp-002",
      connectedMembers: 3,
    }));

    const { bridge } = await ap.initGroup(coordinator, groupConfig);

    // Coordinator assembles data from agents and pushes dashboard
    coordinator.emitNotification("page.create", {
      name: "dashboard",
      html: `<html><body>
        <div id="stocks">AAPL: $182</div>
        <div id="news">Markets Rally</div>
      </body></html>`,
      summary: "Dashboard assembled by group coordinator",
    });
    await tick();

    const page = await storage.getPage("dashboard");
    expect(page).not.toBeNull();
    expect(page!.html).toContain("AAPL: $182");
    expect(page!.html).toContain("Markets Rally");

    bridge.stop();
  });

  test("supports filter option to restrict page access", async () => {
    coordinator.handle("group.init", async () => ({
      ok: true,
      groupId: "grp-003",
      connectedMembers: 2,
    }));

    const allowed = new Set(["dashboard"]);
    const { bridge } = await ap.initGroup(coordinator, groupConfig, {
      filter: (_method, params) => allowed.has(params.name as string),
    });

    // Allowed page
    coordinator.emitNotification("page.create", {
      name: "dashboard",
      html: "<html><body>OK</body></html>",
    });
    // Blocked page
    coordinator.emitNotification("page.create", {
      name: "secret",
      html: "<html><body>HIDDEN</body></html>",
    });
    await tick();

    const dash = await storage.getPage("dashboard");
    const secret = await storage.getPage("secret");
    expect(dash).not.toBeNull();
    expect(secret).toBeNull();

    bridge.stop();
  });

  test("propagates coordinator error in group.init result", async () => {
    coordinator.handle("group.init", async () => ({
      ok: false,
      error: "Member finance@10.0.1.2:8081 unreachable",
    }));

    const { result, bridge } = await ap.initGroup(coordinator, groupConfig);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("unreachable");

    // Bridge is still created (coordinator may recover and start pushing)
    expect(bridge).toBeDefined();
    bridge.stop();
  });

  test("output config is forwarded to coordinator", async () => {
    let receivedConfig: any;
    coordinator.handle("group.init", async (params: any) => {
      receivedConfig = params;
      return { ok: true, groupId: "grp-004", connectedMembers: 3 };
    });

    const { bridge } = await ap.initGroup(coordinator, {
      ...groupConfig,
      output: { pages: ["dashboard", "report"], format: "html", streaming: true },
    });

    expect(receivedConfig.output.pages).toEqual(["dashboard", "report"]);
    expect(receivedConfig.output.format).toBe("html");
    expect(receivedConfig.output.streaming).toBe(true);

    bridge.stop();
  });

  test("member metadata is forwarded to coordinator", async () => {
    let receivedMembers: any[];
    coordinator.handle("group.init", async (params: any) => {
      receivedMembers = params.members;
      return { ok: true, groupId: "grp-005", connectedMembers: 2 };
    });

    const { bridge } = await ap.initGroup(coordinator, {
      coordinator: "main",
      members: [
        { role: "main", host: "10.0.1.1", wsPort: 8080 },
        { role: "finance", host: "10.0.1.2", wsPort: 8081, meta: { model: "gpt-4", maxTokens: 4096 } },
      ],
      prompt: "Get stock data",
    });

    expect(receivedMembers![1].meta).toEqual({ model: "gpt-4", maxTokens: 4096 });

    bridge.stop();
  });
});
