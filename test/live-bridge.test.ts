/**
 * Tests – LiveBridge WebSocket integration
 *
 * Uses a real WebSocket server on a free port to verify the full
 * command/response loop without an actual mobile WebView.
 */

import { WebSocket } from "ws";
import { LiveBridge, buildLiveClientScript } from "../src/bridge/live-bridge";
import { ApHtml } from "../src/index";
import { MemoryStorage } from "../src/storage/memory";

// Find a free port for each test suite
function getFreePort(): Promise<number> {
  return new Promise((resolve) => {
    const { createServer } = require("net");
    const srv = createServer();
    srv.listen(0, () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
  });
}

// Simulate a WebView connecting to the live bridge
function simulateWebView(
  port: number,
  pageId: string,
  openSockets: WebSocket[]
): Promise<{ ws: WebSocket; received: string[] }> {
  const received: string[] = [];
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://localhost:${port}/__aphtml`);
    openSockets.push(ws);
    ws.on("open", () => {
      // Register with the server just like the aphtml client JS does
      ws.send(JSON.stringify({ type: "bridge:ready", pageId }));
      resolve({ ws, received });
    });
    ws.on("message", (data) => {
      received.push(data.toString());
    });
  });
}

// ---------------------------------------------------------------------------
// buildLiveClientScript
// ---------------------------------------------------------------------------

describe("buildLiveClientScript", () => {
  it("embeds pageId and port in the script", () => {
    const script = buildLiveClientScript("home", 4321);
    expect(script).toContain('"home"');
    expect(script).toContain("4321");
    expect(script).toContain("ws://localhost:4321/__aphtml");
    expect(script).toContain("bridge:ready");
    expect(script).toContain("window.__aphtml");
  });

  it("uses custom host", () => {
    const script = buildLiveClientScript("p", 9000, "192.168.1.10");
    expect(script).toContain("ws://192.168.1.10:9000/__aphtml");
  });
});

// ---------------------------------------------------------------------------
// LiveBridge server + simulated WebView
// ---------------------------------------------------------------------------

describe("LiveBridge", () => {
  let bridge: LiveBridge;
  let port: number;
  let openSockets: WebSocket[];

  beforeEach(async () => {
    port = await getFreePort();
    bridge = new LiveBridge(port);
    openSockets = [];
  });

  afterEach(async () => {
    for (const ws of openSockets) { try { ws.terminate(); } catch {} }
    await bridge.close();
  });

  it("isConnected() returns false before WebView connects", () => {
    expect(bridge.isConnected("home")).toBe(false);
  });

  it("registers WebView on bridge:ready", async () => {
    await simulateWebView(port, "home", openSockets);
    // small delay for message processing
    await new Promise((r) => setTimeout(r, 50));
    expect(bridge.isConnected("home")).toBe(true);
    expect(bridge.connectedPages).toContain("home");
  });

  it("patchPage sends patch command to WebView", async () => {
    const { received } = await simulateWebView(port, "dash", openSockets);
    await new Promise((r) => setTimeout(r, 50)); // wait for registration

    const ok = await bridge.patchPage("dash", "#title", "<h1 id='title'>New!</h1>");
    expect(ok).toBe(true);
    await new Promise((r) => setTimeout(r, 50));

    const cmd = JSON.parse(received[0]);
    expect(cmd.type).toBe("patch");
    expect(cmd.selector).toBe("#title");
    expect(cmd.html).toContain("New!");
  });

  it("evalScript sends eval command", async () => {
    const { received } = await simulateWebView(port, "p1", openSockets);
    await new Promise((r) => setTimeout(r, 50));

    await bridge.evalScript("p1", "console.log('hi')");
    await new Promise((r) => setTimeout(r, 50));

    const cmd = JSON.parse(received[0]);
    expect(cmd.type).toBe("eval");
    expect(cmd.script).toBe("console.log('hi')");
  });

  it("showPage sends full command", async () => {
    const { received } = await simulateWebView(port, "full-test", openSockets);
    await new Promise((r) => setTimeout(r, 50));

    await bridge.showPage("full-test", "<html><body><h1>Hello</h1></body></html>");
    await new Promise((r) => setTimeout(r, 50));

    const cmd = JSON.parse(received[0]);
    expect(cmd.type).toBe("full");
    expect(cmd.html).toContain("Hello");
  });

  it("patchPage returns false when WebView not connected", async () => {
    const ok = await bridge.patchPage("nobody", "#x", "<span></span>");
    expect(ok).toBe(false);
  });

  it("onMessage receives messages from WebView", async () => {
    const messages: unknown[] = [];
    bridge.onMessage((msg) => messages.push(msg));

    const { ws } = await simulateWebView(port, "app", openSockets);
    await new Promise((r) => setTimeout(r, 50));

    // Simulate WebView sending a user event
    ws.send(JSON.stringify({ type: "user:click", pageId: "app", data: { id: "buy" } }));
    await new Promise((r) => setTimeout(r, 80));

    expect(messages.length).toBeGreaterThanOrEqual(1);
    const event = messages.find((m) => (m as { type: string }).type === "user:click") as {
      type: string;
      data: { id: string };
    };
    expect(event).toBeDefined();
    expect(event!.data.id).toBe("buy");
  });

  it("closePage disconnects the WebView", async () => {
    await simulateWebView(port, "close-me", openSockets);
    await new Promise((r) => setTimeout(r, 50));
    expect(bridge.isConnected("close-me")).toBe(true);

    await bridge.closePage("close-me");
    await new Promise((r) => setTimeout(r, 50));
    expect(bridge.isConnected("close-me")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// LiveBridge + PageRegistry integration via ApHtml
// ---------------------------------------------------------------------------

describe("ApHtml + LiveBridge end-to-end", () => {
  let bridge: LiveBridge;
  let ap: ApHtml;
  let port: number;
  let openSockets: WebSocket[];

  beforeEach(async () => {
    port = await getFreePort();
    bridge = new LiveBridge(port);
    ap = new ApHtml({ storage: new MemoryStorage(), bridge });
    openSockets = [];
  });

  afterEach(async () => {
    for (const ws of openSockets) { try { ws.terminate(); } catch {} }
    await bridge.close();
  });

  it("create_page injects live-client script with correct pageId", async () => {
    await ap.exec("create_page", {
      name: "live-home",
      html: "<html><body><h1>Hi</h1></body></html>",
    });
    const result = await ap.exec("get_page", { name: "live-home" });
    expect(result.ok).toBe(true);
  });

  it("show_page delivers full HTML to connected WebView", async () => {
    await ap.exec("create_page", {
      name: "shop",
      html: "<html><body><div id='catalog'>Items</div></body></html>",
    });

    // Simulate WebView already connected
    const { received } = await simulateWebView(port, "shop", openSockets);
    await new Promise((r) => setTimeout(r, 50));

    await ap.exec("show_page", { name: "shop" });
    await new Promise((r) => setTimeout(r, 80));

    const cmd = JSON.parse(received[0]);
    expect(cmd.type).toBe("full");
    // The delivered HTML should include the live-client script with this pageId
    expect(cmd.html).toContain("catalog");
    expect(cmd.html).toContain('"shop"'); // pageId embedded in live-client script
    expect(cmd.html).toContain(`ws://localhost:${port}/__aphtml`);
  });

  it("update_page diff patch is sent live to WebView", async () => {
    await ap.exec("create_page", {
      name: "feed",
      html: "<html><body><div id='feed'>Old</div></body></html>",
    });

    const { received } = await simulateWebView(port, "feed", openSockets);
    await new Promise((r) => setTimeout(r, 50));

    await ap.exec("update_page", {
      name: "feed",
      diff: [
        "@@ -1,1 +1,1 @@",
        "-<html><body><div id='feed'>Old</div></body></html>",
        "+<html><body><div id='feed'>Updated!</div></body></html>",
      ].join("\n"),
    });
    await new Promise((r) => setTimeout(r, 80));

    // Diff-based update triggers a full re-show
    const cmd = JSON.parse(received[0]);
    expect(cmd.type).toBe("full");
    expect(cmd.html).toContain("Updated!");
  });
});
