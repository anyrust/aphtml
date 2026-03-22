/**
 * Tests – Observability: LogRegistry + observe tool calls
 */

import { ApHtml } from "../src/index";
import { LogRegistry } from "../src/registry/log-registry";
import type { LogEntry } from "../src/types";
import { MemoryStorage } from "../src/storage/memory";
import { MockBridge } from "../src/bridge/mock";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEntry(
  message: string,
  opts: Partial<Omit<LogEntry, "id">> = {},
): Omit<LogEntry, "id"> {
  return {
    level: "log",
    pageId: "page1",
    ts: new Date().toISOString(),
    message,
    ...opts,
  };
}

function makeApHtml(): { ap: ApHtml; bridge: MockBridge } {
  const storage = new MemoryStorage();
  const bridge = new MockBridge();
  const ap = new ApHtml({ storage, bridge });
  return { ap, bridge };
}

// ---------------------------------------------------------------------------
// LogRegistry – head / tail / all / since
// ---------------------------------------------------------------------------

describe("LogRegistry – head / tail / all", () => {
  let logs: LogRegistry;

  beforeEach(() => {
    logs = new LogRegistry();
    for (let i = 1; i <= 10; i++) {
      logs.push(makeEntry(`msg${i}`));
    }
  });

  it("head(3) returns first 3", () => {
    const entries = logs.head(3);
    expect(entries).toHaveLength(3);
    expect(entries[0].message).toBe("msg1");
    expect(entries[2].message).toBe("msg3");
  });

  it("tail(3) returns last 3", () => {
    const entries = logs.tail(3);
    expect(entries).toHaveLength(3);
    expect(entries[0].message).toBe("msg8");
    expect(entries[2].message).toBe("msg10");
  });

  it("all() returns all 10", () => {
    expect(logs.all()).toHaveLength(10);
  });

  it("head/tail/all with pageId filters correctly", () => {
    logs.push(makeEntry("other", { pageId: "page2" }));
    expect(logs.head(20, "page2")).toHaveLength(1);
    expect(logs.tail(20, "page2")).toHaveLength(1);
    expect(logs.all("page2")).toHaveLength(1);
    expect(logs.head(20, "page1")).toHaveLength(10);
  });

  it("head(0) returns empty array", () => {
    expect(logs.head(0)).toHaveLength(0);
  });

  it("tail(100) returns all when n > size", () => {
    expect(logs.tail(100)).toHaveLength(10);
  });
});

// ---------------------------------------------------------------------------
// LogRegistry – filter
// ---------------------------------------------------------------------------

describe("LogRegistry – filter", () => {
  let logs: LogRegistry;

  beforeEach(() => {
    logs = new LogRegistry();
    logs.push(makeEntry("User clicked button", { level: "log", pageId: "p1" }));
    logs.push(makeEntry("TypeError: undefined", { level: "error", pageId: "p1" }));
    logs.push(makeEntry("Fetch complete", { level: "info", pageId: "p2" }));
    logs.push(makeEntry("NaN detected", { level: "warn", pageId: "p1" }));
  });

  it("filters by message substring", () => {
    const r = logs.filter("click");
    expect(r).toHaveLength(1);
    expect(r[0].message).toContain("click");
  });

  it("filters by regex pattern", () => {
    const r = logs.filter("TypeError|NaN");
    expect(r).toHaveLength(2);
  });

  it("filters by pageId", () => {
    const r = logs.filter(".", "p2");
    expect(r).toHaveLength(1);
    expect(r[0].pageId).toBe("p2");
  });

  it("filters by level", () => {
    const r = logs.filter(".", undefined, "error");
    expect(r).toHaveLength(1);
    expect(r[0].level).toBe("error");
  });

  it("falls back for invalid regex", () => {
    // "[invalid" is not a valid regex
    const r = logs.filter("[invalid");
    // Should not throw; returns 0 matches (pattern treated as literal)
    expect(Array.isArray(r)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// LogRegistry – since
// ---------------------------------------------------------------------------

describe("LogRegistry – since", () => {
  it("returns only entries after timestamp", async () => {
    const logs = new LogRegistry();
    const before = new Date().toISOString();
    await new Promise(r => setTimeout(r, 5));
    logs.push(makeEntry("after1"));
    logs.push(makeEntry("after2"));
    const r = logs.since(before);
    expect(r).toHaveLength(2);
  });

  it("since with pageId filters by page", async () => {
    const logs = new LogRegistry();
    const before = new Date().toISOString();
    await new Promise(r => setTimeout(r, 5));
    logs.push(makeEntry("a", { pageId: "p1" }));
    logs.push(makeEntry("b", { pageId: "p2" }));
    const r = logs.since(before, "p1");
    expect(r).toHaveLength(1);
    expect(r[0].pageId).toBe("p1");
  });
});

// ---------------------------------------------------------------------------
// LogRegistry – clear
// ---------------------------------------------------------------------------

describe("LogRegistry – clear", () => {
  it("clear() removes all entries", () => {
    const logs = new LogRegistry();
    logs.push(makeEntry("a"));
    logs.push(makeEntry("b"));
    logs.clear();
    expect(logs.size()).toBe(0);
  });

  it("clear(pageId) removes only that page", () => {
    const logs = new LogRegistry();
    logs.push(makeEntry("a", { pageId: "p1" }));
    logs.push(makeEntry("b", { pageId: "p2" }));
    logs.clear("p1");
    expect(logs.size()).toBe(1);
    expect(logs.all()[0].pageId).toBe("p2");
  });
});

// ---------------------------------------------------------------------------
// LogRegistry – maxEntries eviction
// ---------------------------------------------------------------------------

describe("LogRegistry – maxEntries", () => {
  it("evicts oldest entries when buffer is full", () => {
    const logs = new LogRegistry(3);
    logs.push(makeEntry("a"));
    logs.push(makeEntry("b"));
    logs.push(makeEntry("c"));
    logs.push(makeEntry("d")); // evicts "a"
    expect(logs.size()).toBe(3);
    expect(logs.head(1)[0].message).toBe("b");
  });
});

// ---------------------------------------------------------------------------
// LogRegistry – triggers
// ---------------------------------------------------------------------------

describe("LogRegistry – triggers", () => {
  let logs: LogRegistry;

  beforeEach(() => {
    logs = new LogRegistry();
  });

  it("trigger captures matching entries", () => {
    logs.addTrigger("t1", "error");
    logs.push(makeEntry("all good"));
    logs.push(makeEntry("Uncaught error: boom", { level: "error" }));
    logs.push(makeEntry("another error here"));
    const hits = logs.getTriggerHits("t1");
    expect(hits).toHaveLength(2);
  });

  it("once trigger fires only once", () => {
    logs.addTrigger("t1", "click", true);
    logs.push(makeEntry("button click"));
    logs.push(makeEntry("link click"));
    // After first match the trigger is removed
    const hits = logs.getTriggerHits("t1");
    expect(hits).toHaveLength(1);
  });

  it("removeTrigger returns true when trigger existed", () => {
    logs.addTrigger("t1", "foo");
    expect(logs.removeTrigger("t1")).toBe(true);
  });

  it("removeTrigger returns false when trigger not found", () => {
    expect(logs.removeTrigger("missing")).toBe(false);
  });

  it("getTriggerHits returns empty array for unknown trigger", () => {
    expect(logs.getTriggerHits("no-such")).toEqual([]);
  });

  it("listTriggers returns metadata", () => {
    logs.addTrigger("t1", "foo");
    logs.addTrigger("t2", "bar", true);
    const list = logs.listTriggers();
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe("t1");
    expect(list[1].once).toBe(true);
  });

  it("re-registering same id replaces trigger", () => {
    logs.addTrigger("t1", "old");
    logs.addTrigger("t1", "new"); // overwrite
    expect(logs.listTriggers()).toHaveLength(1);
    logs.push(makeEntry("new match"));
    logs.push(makeEntry("old match")); // won't hit "new" pattern
    const hits = logs.getTriggerHits("t1");
    expect(hits).toHaveLength(1);
    expect(hits[0].message).toBe("new match");
  });
});

// ---------------------------------------------------------------------------
// LogRegistry – summarize
// ---------------------------------------------------------------------------

describe("LogRegistry – summarize", () => {
  it("returns placeholder when empty", () => {
    const logs = new LogRegistry();
    expect(logs.summarize()).toContain("no logs");
  });

  it("includes counts and recent entries", () => {
    const logs = new LogRegistry();
    logs.push(makeEntry("hello", { level: "info" }));
    logs.push(makeEntry("boom", { level: "error" }));
    const summary = logs.summarize();
    expect(summary).toContain("2 entries");
    expect(summary).toContain("info:1");
    expect(summary).toContain("error:1");
    expect(summary).toContain("boom");
  });
});

// ---------------------------------------------------------------------------
// ApHtml tool: eval_script
// ---------------------------------------------------------------------------

describe("exec('eval_script')", () => {
  it("delegates to pages.evalScript and returns result", async () => {
    const { ap, bridge } = makeApHtml();
    bridge.setEvalResult(42);
    const storage = new MemoryStorage();
    const ap2 = new ApHtml({ storage, bridge });
    await ap2.exec("create_page", { name: "mypage", html: "<html><body></body></html>" });
    const result = await ap2.exec("eval_script", { page: "mypage", script: "40+2" });
    expect(result.ok).toBe(true);
    expect((result.data as { result: unknown }).result).toBe(42);
    const calls = bridge.calls.filter(c => c.method === "evalScript");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0].args[1]).toBe("40+2");
  });
});

// ---------------------------------------------------------------------------
// ApHtml tool: get_logs
// ---------------------------------------------------------------------------

describe("exec('get_logs')", () => {
  it("returns tail 50 by default", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("get_logs", {});
    expect(result.ok).toBe(true);
    const data = result.data as { entries: LogEntry[]; total: number };
    expect(Array.isArray(data.entries)).toBe(true);
  });

  it("mode 'all' returns all log entries", async () => {
    const { ap } = makeApHtml();
    // Push entries directly into the logRegistry
    ap.logRegistry.push(makeEntry("entry1"));
    ap.logRegistry.push(makeEntry("entry2"));
    const result = await ap.exec("get_logs", { mode: "all" });
    expect(result.ok).toBe(true);
    const data = result.data as { entries: LogEntry[] };
    expect(data.entries).toHaveLength(2);
  });

  it("mode 'head' returns first N", async () => {
    const { ap } = makeApHtml();
    for (let i = 1; i <= 5; i++) ap.logRegistry.push(makeEntry(`m${i}`));
    const result = await ap.exec("get_logs", { mode: "head", n: 2 });
    const data = result.data as { entries: LogEntry[] };
    expect(data.entries).toHaveLength(2);
    expect(data.entries[0].message).toBe("m1");
  });

  it("mode 'filter' returns matching entries", async () => {
    const { ap } = makeApHtml();
    ap.logRegistry.push(makeEntry("TypeError!"));
    ap.logRegistry.push(makeEntry("safe message"));
    const result = await ap.exec("get_logs", { mode: "filter", pattern: "TypeError" });
    const data = result.data as { entries: LogEntry[] };
    expect(data.entries).toHaveLength(1);
    expect(data.entries[0].message).toContain("TypeError");
  });

  it("mode 'since' returns only newer entries", async () => {
    const { ap } = makeApHtml();
    const before = new Date().toISOString();
    await new Promise(r => setTimeout(r, 5));
    ap.logRegistry.push(makeEntry("after"));
    const result = await ap.exec("get_logs", { mode: "since", since: before });
    const data = result.data as { entries: LogEntry[] };
    expect(data.entries).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// ApHtml tool: clear_logs
// ---------------------------------------------------------------------------

describe("exec('clear_logs')", () => {
  it("clears all logs", async () => {
    const { ap } = makeApHtml();
    ap.logRegistry.push(makeEntry("x"));
    ap.logRegistry.push(makeEntry("y"));
    await ap.exec("clear_logs", {});
    expect(ap.logRegistry.size()).toBe(0);
  });

  it("clears per-page logs with page_id", async () => {
    const { ap } = makeApHtml();
    ap.logRegistry.push(makeEntry("x", { pageId: "p1" }));
    ap.logRegistry.push(makeEntry("y", { pageId: "p2" }));
    await ap.exec("clear_logs", { page_id: "p1" });
    expect(ap.logRegistry.size()).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// ApHtml tool: set_log_trigger / remove_log_trigger
// ---------------------------------------------------------------------------

describe("exec('set_log_trigger') / exec('remove_log_trigger')", () => {
  it("registers trigger and returns id", async () => {
    const { ap } = makeApHtml();
    const result = await ap.exec("set_log_trigger", { id: "t1", pattern: "crash" });
    expect(result.ok).toBe(true);
    expect((result.data as { id: string; registered: boolean }).registered).toBe(true);
    expect(ap.logRegistry.listTriggers()).toHaveLength(1);
  });

  it("remove_log_trigger returns captured hits and removes trigger", async () => {
    const { ap } = makeApHtml();
    await ap.exec("set_log_trigger", { id: "t1", pattern: "crash" });
    ap.logRegistry.push(makeEntry("app crash detected"));
    const result = await ap.exec("remove_log_trigger", { id: "t1" });
    expect(result.ok).toBe(true);
    const data = result.data as { hits: LogEntry[] };
    expect(data.hits).toHaveLength(1);
    expect(ap.logRegistry.listTriggers()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// ApHtml tool: take_screenshot
// ---------------------------------------------------------------------------

describe("exec('take_screenshot')", () => {
  it("returns base64 image from MockBridge", async () => {
    const storage = new MemoryStorage();
    const bridge = new MockBridge();
    bridge.setScreenshotData("data:image/png;base64,iVBORw==");
    const ap = new ApHtml({ storage, bridge });
    await ap.exec("create_page", { name: "canvas", html: "<html><body><canvas></canvas></body></html>" });
    const result = await ap.exec("take_screenshot", { page: "canvas" });
    expect(result.ok).toBe(true);
    const data = result.data as { image: string; format: string };
    expect(data.format).toBe("png");
    expect(data.image).toContain("base64");
  });
});

// ---------------------------------------------------------------------------
// ApHtml tool: start_recording / stop_recording
// ---------------------------------------------------------------------------

describe("exec('start_recording') / exec('stop_recording')", () => {
  it("starts and stops recording, returning base64 webm", async () => {
    const storage = new MemoryStorage();
    const bridge = new MockBridge();
    bridge.setRecordingData("data:video/webm;base64,GkXfo==");
    const ap = new ApHtml({ storage, bridge });
    await ap.exec("create_page", { name: "canvas", html: "<html><body></body></html>" });

    const startResult = await ap.exec("start_recording", { page: "canvas" });
    expect(startResult.ok).toBe(true);
    expect((startResult.data as { recording: boolean }).recording).toBe(true);

    const stopResult = await ap.exec("stop_recording", { page: "canvas" });
    expect(stopResult.ok).toBe(true);
    const data = stopResult.data as { video: string; format: string };
    expect(data.format).toBe("webm");
    expect(data.video).toContain("base64");
  });
});

// ---------------------------------------------------------------------------
// ApHtml.getTools() – toolDocs injection + skillDoc
// ---------------------------------------------------------------------------

describe("getTools() – toolDocs / skillDoc", () => {
  it("appends toolDocs to matching tool description", () => {
    const ap = new ApHtml({
      storage: new MemoryStorage(),
      bridge: new MockBridge(),
      toolDocs: {
        create_page: "## Custom instructions\nAlways use kebab-case for page names.",
      },
    });
    const tools = ap.getTools();
    const createPage = tools.find(t => t.name === "create_page")!;
    expect(createPage.description).toContain("Custom instructions");
    expect(createPage.description).toContain("kebab-case");
  });

  it("leaves other tools unmodified when toolDocs present", () => {
    const ap = new ApHtml({
      storage: new MemoryStorage(),
      bridge: new MockBridge(),
      toolDocs: { eval_script: "extra doc" },
    });
    const tools = ap.getTools();
    const createPage = tools.find(t => t.name === "create_page")!;
    // Should not contain extra doc
    expect(createPage.description).not.toContain("extra doc");
  });

  it("getSkillDoc() returns empty string by default", () => {
    const { ap } = makeApHtml();
    expect(ap.getSkillDoc()).toBe("");
  });

  it("getSkillDoc() returns configured skillDoc", () => {
    const ap = new ApHtml({
      storage: new MemoryStorage(),
      bridge: new MockBridge(),
      skillDoc: "# My App\nThis webapp does X and Y.",
    });
    expect(ap.getSkillDoc()).toContain("My App");
  });
});
