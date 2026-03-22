/**
 * Tests for the core management enhancement modules:
 *   - MockTransport (JSON-RPC 2.0)
 *   - MockAuth (auth provider)
 *   - CloudManager (machine lifecycle via transport)
 *   - ToolRegistry (dynamic tools + system prompt)
 *   - FileProcessor (provider chain)
 *   - MockVnc (VNC bridge)
 */

import { MockTransport } from "../src/transport/mock";
import { MockAuth } from "../src/auth/mock";
import { CloudManager } from "../src/cloud/cloud-manager";
import { ToolRegistry } from "../src/registry/tool-registry";
import { FileProcessor, LocalTextProvider } from "../src/file/file-processor";
import { MockVnc } from "../src/vnc/mock";
import { MemoryStorage } from "../src/storage/memory";
import { MockBridge } from "../src/bridge/mock";
import { PageRegistry } from "../src/registry/page-registry";
import { ModuleRegistry } from "../src/registry/module-registry";
import { NavRegistry } from "../src/registry/nav-registry";
import { LogRegistry } from "../src/registry/log-registry";
import { AP_TOOLS } from "../src/tools";
import type { CloudMachine, DynamicTool } from "../src/types";

// ===========================================================================
// MockTransport
// ===========================================================================

describe("MockTransport", () => {
  let transport: MockTransport;

  beforeEach(() => {
    transport = new MockTransport();
  });

  test("starts in closed state", () => {
    expect(transport.state).toBe("closed");
  });

  test("connect transitions to open", async () => {
    const states: string[] = [];
    transport.onStateChange((s) => states.push(s));
    await transport.connect();
    expect(transport.state).toBe("open");
    expect(states).toEqual(["connecting", "open"]);
  });

  test("disconnect transitions to closed", async () => {
    await transport.connect();
    await transport.disconnect();
    expect(transport.state).toBe("closed");
  });

  test("call invokes registered handler", async () => {
    transport.handle("echo", (params) => params);
    await transport.connect();
    const result = await transport.call("echo", { msg: "hello" });
    expect(result).toEqual({ msg: "hello" });
  });

  test("call records invocation", async () => {
    transport.handle("test.method", () => "ok");
    await transport.connect();
    await transport.call("test.method", { a: 1 });
    expect(transport.calls).toHaveLength(1);
    expect(transport.calls[0].method).toBe("test.method");
    expect(transport.calls[0].params).toEqual({ a: 1 });
  });

  test("call throws for unregistered method", async () => {
    await transport.connect();
    await expect(transport.call("unknown")).rejects.toThrow('no handler for "unknown"');
  });

  test("emitNotification fires handlers", async () => {
    const received: { method: string; params: unknown }[] = [];
    transport.onNotification((method, params) => received.push({ method, params }));
    transport.emitNotification("event.test", { foo: "bar" });
    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({ method: "event.test", params: { foo: "bar" } });
  });

  test("onNotification unsub works", () => {
    const received: string[] = [];
    const unsub = transport.onNotification((m) => received.push(m));
    transport.emitNotification("a", {});
    unsub();
    transport.emitNotification("b", {});
    expect(received).toEqual(["a"]);
  });

  test("onStateChange unsub works", async () => {
    const states: string[] = [];
    const unsub = transport.onStateChange((s) => states.push(s));
    await transport.connect();
    unsub();
    await transport.disconnect();
    // Only connect states, not disconnect
    expect(states).toEqual(["connecting", "open"]);
  });
});

// ===========================================================================
// MockAuth
// ===========================================================================

describe("MockAuth", () => {
  let auth: MockAuth;

  beforeEach(() => {
    auth = new MockAuth();
  });

  test("starts with no user", () => {
    expect(auth.currentUser()).toBeNull();
  });

  test("signInWithEmail sets user", async () => {
    const user = await auth.signInWithEmail("test@example.com", "pass");
    expect(user.uid).toBe("uid-test");
    expect(user.email).toBe("test@example.com");
    expect(auth.currentUser()).toBe(user);
  });

  test("getToken fails when not signed in", async () => {
    await expect(auth.getToken()).rejects.toThrow("Not authenticated");
  });

  test("getToken returns token when signed in", async () => {
    await auth.signInWithEmail("a@b.com", "x");
    const token = await auth.getToken();
    expect(token).toBe("mock-token-123");
  });

  test("signOut clears user", async () => {
    await auth.signInWithEmail("a@b.com", "x");
    await auth.signOut();
    expect(auth.currentUser()).toBeNull();
  });

  test("onAuthStateChanged fires on sign-in and sign-out", async () => {
    const states: (string | null)[] = [];
    auth.onAuthStateChanged((u) => states.push(u?.uid ?? null));
    await auth.signInWithEmail("a@b.com", "x");
    await auth.signOut();
    expect(states).toEqual(["uid-a", null]);
  });

  test("setUser programmatically sets user", () => {
    const states: (string | null)[] = [];
    auth.onAuthStateChanged((u) => states.push(u?.uid ?? null));
    auth.setUser({ uid: "custom", email: "c@d.com" });
    expect(auth.currentUser()?.uid).toBe("custom");
    expect(states).toEqual(["custom"]);
  });
});

// ===========================================================================
// CloudManager
// ===========================================================================

describe("CloudManager", () => {
  let transport: MockTransport;
  let cloud: CloudManager;

  const testMachine: CloudMachine = {
    id: "m-1",
    name: "test-vm",
    status: "running",
    host: "10.0.0.1",
    wsPort: 9000,
    vncPort: 5900,
    createdAt: "2025-01-01T00:00:00Z",
    updatedAt: "2025-01-01T00:00:00Z",
  };

  beforeEach(() => {
    transport = new MockTransport();
    transport.handle("cloud.create", () => testMachine);
    transport.handle("cloud.start", () => ({ ...testMachine, status: "running" }));
    transport.handle("cloud.stop", () => ({ ...testMachine, status: "stopped" }));
    transport.handle("cloud.delete", () => undefined);
    transport.handle("cloud.get", (p) => (p as any).machineId === "m-1" ? testMachine : null);
    transport.handle("cloud.list", () => [testMachine]);
    cloud = new CloudManager(transport);
  });

  test("create calls cloud.create RPC", async () => {
    const m = await cloud.create({ name: "test-vm" });
    expect(m.id).toBe("m-1");
    expect(transport.calls[0].method).toBe("cloud.create");
  });

  test("start/stop call correct RPCs", async () => {
    const started = await cloud.start("m-1");
    expect(started.status).toBe("running");
    const stopped = await cloud.stop("m-1");
    expect(stopped.status).toBe("stopped");
  });

  test("delete calls cloud.delete", async () => {
    await cloud.delete("m-1");
    expect(transport.calls.find((c) => c.method === "cloud.delete")).toBeTruthy();
  });

  test("get returns machine or null", async () => {
    const m = await cloud.get("m-1");
    expect(m?.name).toBe("test-vm");
    const missing = await cloud.get("m-999");
    expect(missing).toBeNull();
  });

  test("list returns all machines", async () => {
    const machines = await cloud.list();
    expect(machines).toHaveLength(1);
    expect(machines[0].id).toBe("m-1");
  });

  test("onStatusChange receives notifications", () => {
    const updates: CloudMachine[] = [];
    cloud.onStatusChange("m-1", (m) => updates.push(m));

    // Simulate daemon notification
    transport.emitNotification("cloud.statusChange", { ...testMachine, status: "stopped" });
    expect(updates).toHaveLength(1);
    expect(updates[0].status).toBe("stopped");
  });

  test("onStatusChange filters by machineId", () => {
    const updates: CloudMachine[] = [];
    cloud.onStatusChange("m-1", (m) => updates.push(m));

    transport.emitNotification("cloud.statusChange", { id: "m-2", status: "stopped" } as any);
    expect(updates).toHaveLength(0);
  });
});

// ===========================================================================
// ToolRegistry
// ===========================================================================

describe("ToolRegistry", () => {
  let registry: ToolRegistry;

  beforeEach(() => {
    const storage = new MemoryStorage();
    const bridge = new MockBridge();
    const pages = new PageRegistry(storage, bridge);
    const modules = new ModuleRegistry(storage);
    const nav = new NavRegistry([], []);
    const logs = new LogRegistry();
    registry = new ToolRegistry(pages, modules, nav, logs);
  });

  test("allTools returns built-in tools", () => {
    const tools = registry.allTools();
    expect(tools.length).toBe(AP_TOOLS.length);
    expect(tools[0].name).toBe("create_page");
  });

  test("register adds a dynamic tool", () => {
    const tool: DynamicTool = {
      schema: {
        name: "my_custom_tool",
        description: "A test tool",
        inputSchema: { type: "object", properties: {} },
      },
      execute: async () => ({ ok: true, data: "custom" }),
    };
    registry.register(tool);
    expect(registry.allTools().length).toBe(AP_TOOLS.length + 1);
    expect(registry.allTools().find((t) => t.name === "my_custom_tool")).toBeTruthy();
  });

  test("register rejects built-in name override", () => {
    const tool: DynamicTool = {
      schema: {
        name: "create_page",
        description: "Overridden",
        inputSchema: { type: "object", properties: {} },
      },
      execute: async () => ({ ok: true }),
    };
    expect(() => registry.register(tool)).toThrow("Cannot override built-in tool");
  });

  test("unregister removes dynamic tool", () => {
    registry.register({
      schema: {
        name: "temp_tool",
        description: "Temporary",
        inputSchema: { type: "object", properties: {} },
      },
      execute: async () => ({ ok: true }),
    });
    expect(registry.unregister("temp_tool")).toBe(true);
    expect(registry.allTools().length).toBe(AP_TOOLS.length);
  });

  test("unregister returns false for non-existent", () => {
    expect(registry.unregister("nonexistent")).toBe(false);
  });

  test("execute runs dynamic tool", async () => {
    registry.register({
      schema: {
        name: "greet",
        description: "Greet",
        inputSchema: { type: "object", properties: { name: { type: "string" } } },
      },
      execute: async (args) => ({ ok: true, data: `Hello, ${args.name}!` }),
    });
    const result = await registry.execute("greet", { name: "World" });
    expect(result.ok).toBe(true);
    expect(result.data).toBe("Hello, World!");
  });

  test("execute falls through to built-in tools", async () => {
    const result = await registry.execute("list_pages", {});
    expect(result.ok).toBe(true);
    expect(result.data).toEqual([]);
  });

  test("toLLMToolDefs returns OpenAI format", () => {
    const defs = registry.toLLMToolDefs();
    expect(defs[0].type).toBe("function");
    expect(defs[0].function.name).toBe("create_page");
    expect(defs[0].function.parameters).toBeDefined();
  });

  test("buildSystemPrompt includes tool descriptions", () => {
    const prompt = registry.buildSystemPrompt("# My App", { create_page: "Always use template X" });
    expect(prompt).toContain("# My App");
    expect(prompt).toContain("## Available Tools");
    expect(prompt).toContain("create_page");
    expect(prompt).toContain("Always use template X");
  });

  test("buildSystemPrompt includes dynamic tools", () => {
    registry.register({
      schema: {
        name: "custom_action",
        description: "Does something custom",
        inputSchema: {
          type: "object",
          properties: { input: { type: "string", description: "The input" } },
          required: ["input"],
        },
      },
      execute: async () => ({ ok: true }),
    });
    const prompt = registry.buildSystemPrompt();
    expect(prompt).toContain("custom_action");
    expect(prompt).toContain("Does something custom");
    expect(prompt).toContain("`input` (string) *(required)*");
  });
});

// ===========================================================================
// FileProcessor
// ===========================================================================

describe("FileProcessor", () => {
  test("extract with no providers throws", async () => {
    const fp = new FileProcessor();
    await expect(fp.extract("file.txt")).rejects.toThrow("No provider could extract");
  });

  test("extract calls providers in priority order", async () => {
    const fp = new FileProcessor();
    const callOrder: string[] = [];

    fp.addProvider(
      {
        name: "low",
        supports: ["*"],
        extract: async (source) => {
          callOrder.push("low");
          return { source, text: "from-low", provider: "low" };
        },
      },
      200,
    );

    fp.addProvider(
      {
        name: "high",
        supports: ["*"],
        extract: async (source) => {
          callOrder.push("high");
          return { source, text: "from-high", provider: "high" };
        },
      },
      50,
    );

    const result = await fp.extract("anything");
    expect(result.provider).toBe("high");
    expect(callOrder).toEqual(["high"]); // low never called
  });

  test("extract falls through when provider returns null", async () => {
    const fp = new FileProcessor();

    fp.addProvider(
      {
        name: "picky",
        supports: ["*"],
        extract: async () => null,
      },
      10,
    );

    fp.addProvider(
      {
        name: "fallback",
        supports: ["*"],
        extract: async (source) => ({ source, text: "fallback-data", provider: "fallback" }),
      },
      100,
    );

    const result = await fp.extract("file.txt");
    expect(result.provider).toBe("fallback");
  });

  test("extract matches by file extension", async () => {
    const fp = new FileProcessor();

    fp.addProvider(
      {
        name: "json-only",
        supports: [".json"],
        extract: async (source) => ({ source, text: "{}", provider: "json-only" }),
      },
      10,
    );

    // Should not match .txt
    await expect(fp.extract("data.txt")).rejects.toThrow("No provider");

    // Should match .json
    const result = await fp.extract("data.json");
    expect(result.provider).toBe("json-only");
  });

  test("extract matches by MIME type", async () => {
    const fp = new FileProcessor();

    fp.addProvider(
      {
        name: "pdf-extractor",
        supports: ["application/pdf"],
        extract: async (source) => ({
          source,
          text: "pdf content",
          mimeType: "application/pdf",
          provider: "pdf-extractor",
        }),
      },
      10,
    );

    const result = await fp.extract("doc.pdf");
    expect(result.provider).toBe("pdf-extractor");
  });
});

// ===========================================================================
// MockVnc
// ===========================================================================

describe("MockVnc", () => {
  let vnc: MockVnc;

  beforeEach(() => {
    vnc = new MockVnc();
  });

  test("connect/disconnect record calls", async () => {
    await vnc.connect({ url: "ws://localhost:5900" });
    await vnc.disconnect();
    expect(vnc.calls).toHaveLength(2);
    expect(vnc.calls[0].method).toBe("connect");
    expect(vnc.calls[1].method).toBe("disconnect");
  });

  test("sendKey records call", async () => {
    await vnc.sendKey("a", true);
    expect(vnc.calls[0]).toMatchObject({ method: "sendKey", args: ["a", true] });
  });

  test("sendKeyCombination records call", async () => {
    await vnc.sendKeyCombination(["ctrl", "c"]);
    expect(vnc.calls[0].args).toEqual([["ctrl", "c"]]);
  });

  test("typeText records call", async () => {
    await vnc.typeText("hello");
    expect(vnc.calls[0]).toMatchObject({ method: "typeText", args: ["hello"] });
  });

  test("clipboard round-trip", async () => {
    await vnc.setClipboard("test data");
    const result = await vnc.getClipboard();
    expect(result).toBe("test data");
  });

  test("sendFile records call", async () => {
    const data = new Uint8Array([1, 2, 3]);
    await vnc.sendFile("test.bin", data);
    expect(vnc.calls[0]).toMatchObject({ method: "sendFile", args: ["test.bin", 3] });
  });

  test("onFrame receives emitted frames", () => {
    const frames: { width: number; height: number }[] = [];
    vnc.onFrame((f) => frames.push({ width: f.width, height: f.height }));
    vnc.emitFrame(800, 600, new Uint8Array(10));
    expect(frames).toEqual([{ width: 800, height: 600 }]);
  });

  test("onFrame unsub stops receiving", () => {
    const frames: unknown[] = [];
    const unsub = vnc.onFrame((f) => frames.push(f));
    vnc.emitFrame(100, 100, new Uint8Array(1));
    unsub();
    vnc.emitFrame(200, 200, new Uint8Array(1));
    expect(frames).toHaveLength(1);
  });
});

// ===========================================================================
// Integration: ApHtml with ToolRegistry
// ===========================================================================

describe("ApHtml integration", () => {
  test("ApHtml exposes toolRegistry getter", async () => {
    const { ApHtml, MemoryStorage } = await import("../src/index");
    const ap = new ApHtml({ storage: new MemoryStorage() });
    expect(ap.toolRegistry).toBeDefined();
    expect(ap.toolRegistry.allTools().length).toBe(AP_TOOLS.length);
  });

  test("dynamic tool registered via ApHtml.toolRegistry works with exec", async () => {
    const { ApHtml, MemoryStorage } = await import("../src/index");
    const ap = new ApHtml({ storage: new MemoryStorage() });

    ap.toolRegistry.register({
      schema: {
        name: "ping",
        description: "Returns pong",
        inputSchema: { type: "object", properties: {} },
      },
      execute: async () => ({ ok: true, data: "pong" }),
    });

    const result = await ap.exec("ping");
    expect(result.ok).toBe(true);
    expect(result.data).toBe("pong");
  });

  test("all new modules importable from index", async () => {
    const mods = await import("../src/index");
    expect(mods.MockTransport).toBeDefined();
    expect(mods.MockAuth).toBeDefined();
    expect(mods.CloudManager).toBeDefined();
    expect(mods.ToolRegistry).toBeDefined();
    expect(mods.FileProcessor).toBeDefined();
    expect(mods.LocalTextProvider).toBeDefined();
    expect(mods.MockVnc).toBeDefined();
    expect(mods.DaemonTransport).toBeDefined();
  });
});
