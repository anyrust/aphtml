/**
 * aphtml – Public API
 *
 * The single entry-point for the SDK.
 *
 * Quick start:
 *
 *   import { ApHtml, MemoryStorage } from "aphtml";
 *   import { MyNativeBridge } from "./bridge";  // your own adapter
 *
 *   const ap = new ApHtml({
 *     storage: new MemoryStorage(),
 *     bridge: new MyNativeBridge(),
 *   });
 *
 *   // Get tool schemas for MCP / OpenAI function calling
 *   const tools = ap.getTools();
 *
 *   // Execute a tool call from an LLM
 *   const result = await ap.exec("create_page", {
 *     name: "home",
 *     html: "<html><body><h1>Hello</h1></body></html>",
 *     summary: "Home screen",
 *     show: true,
 *   });
 */

export type {
  // Types
  ApPage,
  ApModule,
  PageMeta,
  ModuleMeta,
  ModuleType,
  VersionInfo,
  StorageAdapter,
  BridgeAdapter,
  BridgeMessage,
  Dep,
  DepType,
  DepScanResult,
  ApTool,
  ToolResult,
  ApHtmlOptions,
  LogLevel,
  LogEntry,
  LogTrigger,
  // New core management types
  ConnectionState,
  TransportAdapter,
  TransportOptions,
  QueuedCall,
  AuthAdapter,
  AuthUser,
  CloudAdapter,
  CloudMachine,
  CreateMachineOptions,
  MachineStatus,
  LLMToolCall,
  LLMToolDef,
  FileProcessorAdapter,
  FileProvider,
  FileChunk,
  VncAdapter,
  VncOptions,
  DynamicTool,
  ToolRegistryAdapter,
  // Group chat types
  GroupMember,
  GroupConfig,
  GroupOutputConfig,
  GroupInitResult,
} from "./types";

export { MemoryStorage } from "./storage/memory";
export { MockBridge, type BridgeCall } from "./bridge/mock";
export { BRIDGE_CLIENT_JS } from "./bridge/adapter";
export {
  LiveBridge,
  buildLiveClientScript,
  type LiveBridgeOptions,
} from "./bridge/live-bridge";

export {
  parsePageHeader,
  parseModuleHeader,
  generatePageHeader,
  generateModuleHeader,
  hasPageHeader,
  hasModuleHeader,
  stripPageHeader,
  stripModuleHeader,
  type ParsedPageHeader,
  type ParsedModuleHeader,
} from "./header";

export { scanDeps } from "./deps-scanner";
export { AP_TOOLS } from "./tools";
export { NavRegistry, DEFAULT_TEMPLATES } from "./registry/nav-registry";
export { LogRegistry } from "./registry/log-registry";
export { ToolRegistry } from "./registry/tool-registry";
export type { NavSlot, PageTemplate } from "./types";

// New core management modules
export { DaemonTransport } from "./transport/daemon-transport";
export { MockTransport, type MockTransportCall } from "./transport/mock";
export { MockAuth } from "./auth/mock";
export { CloudManager } from "./cloud/cloud-manager";
export { FileProcessor, LocalTextProvider } from "./file/file-processor";
export { MockVnc, type VncCall } from "./vnc/mock";
export { RemotePageBridge, type RemotePageBridgeOptions, type RemoteMutation } from "./bridge/remote-page-bridge";
export { BridgeRpcProxy, type BridgeRpcProxyOptions } from "./bridge/rpc-proxy";

import type { ApHtmlOptions, ApTool, ToolResult, TransportAdapter, GroupConfig, GroupInitResult } from "./types";
import type { RawArgs } from "./tools";
import { PageRegistry } from "./registry/page-registry";
import { ModuleRegistry } from "./registry/module-registry";
import { NavRegistry } from "./registry/nav-registry";
import { LogRegistry } from "./registry/log-registry";
import { ToolRegistry } from "./registry/tool-registry";
import { RemotePageBridge } from "./bridge/remote-page-bridge";
import { BridgeRpcProxy } from "./bridge/rpc-proxy";
import { AP_TOOLS, executeToolCall } from "./tools";

// ---------------------------------------------------------------------------
// Main class
// ---------------------------------------------------------------------------

export class ApHtml {
  private pages: PageRegistry;
  private modules: ModuleRegistry;
  private nav: NavRegistry;
  private logs: LogRegistry;
  private tools: ToolRegistry;

  constructor(private opts: ApHtmlOptions) {
    this.modules = new ModuleRegistry(opts.storage);
    this.pages = new PageRegistry(opts.storage, opts.bridge);
    this.nav = new NavRegistry(opts.navSlots ?? [], opts.pageTemplates ?? []);
    this.logs = new LogRegistry(opts.maxLogEntries);
    this.tools = new ToolRegistry(this.pages, this.modules, this.nav, this.logs);

    // Wire bridge log messages into the registry
    if (opts.bridge?.onMessage) {
      const origOnMessage = opts.bridge.onMessage.bind(opts.bridge);
      // We duck-patch: the bridge calls our listener, we forward logs
      // For bridges that emit messages, subscribe via their event system.
      // LiveBridge exposes an `on("message", …)` pattern; use a WeakRef-safe wrapper.
      if (typeof (opts.bridge as unknown as { on?: Function }).on === "function") {
        (opts.bridge as unknown as { on: Function }).on("log", (entry: import("./types").LogEntry) => {
          this.logs.push(entry);
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // LLM tool interface
  // -------------------------------------------------------------------------

  /** Return all tool schemas (MCP / OpenAI compatible).
   * Per-tool docs from `opts.toolDocs` are appended to each tool's description.
   */
  getTools(): ApTool[] {
    return AP_TOOLS.map(tool => {
      const extra = this.opts.toolDocs?.[tool.name];
      if (!extra) return tool;
      return { ...tool, description: `${tool.description}\n\n---\n${extra}` };
    });
  }

  /**
   * Return the global skill document injected into `opts.skillDoc`.
   * Pass this string as part of your AI system prompt so the LLM gets
   * application-specific context before it starts calling tools.
   */
  getSkillDoc(): string {
    return this.opts.skillDoc ?? "";
  }

  /**
   * Execute a tool call by name.
   *
   * Usage with MCP:
   *   server.setRequestHandler(CallToolRequestSchema, async (req) => {
   *     const result = await ap.exec(req.params.name, req.params.arguments ?? {});
   *     return { content: [{ type: "text", text: JSON.stringify(result) }] };
   *   });
   *
   * Usage with OpenAI:
   *   const result = await ap.exec(toolCall.function.name,
   *                                JSON.parse(toolCall.function.arguments));
   */
  /**
   * Execute a tool call by name.
   * Now delegates to ToolRegistry (supports both built-in and dynamic tools).
   */
  async exec(name: string, args: RawArgs = {}): Promise<ToolResult> {
    return this.tools.execute(name, args as Record<string, unknown>);
  }

  // -------------------------------------------------------------------------
  // Direct registry access (for advanced use or testing)
  // -------------------------------------------------------------------------

  get pageRegistry(): PageRegistry {
    return this.pages;
  }

  get moduleRegistry(): ModuleRegistry {
    return this.modules;
  }

  get navRegistry(): NavRegistry {
    return this.nav;
  }

  get logRegistry(): LogRegistry {
    return this.logs;
  }

  get toolRegistry(): ToolRegistry {
    return this.tools;
  }

  // -------------------------------------------------------------------------
  // Remote instance bridge (cloud → frontend page sync)
  // -------------------------------------------------------------------------

  /**
   * Connect a cloud instance so it can push page mutations to this frontend.
   *
   * Usage:
   *   const bridge = ap.connectInstance(transport, {
   *     filter: (method, params) => allowedPages.has(params.name as string),
   *   });
   *   // bridge.start() is called automatically
   *   // later: bridge.stop()
   */
  connectInstance(
    transport: TransportAdapter,
    opts?: {
      filter?: (method: string, params: Record<string, unknown>) => boolean;
      rpcFilter?: (pageId: string, method: string, params: unknown) => boolean;
    },
  ): { bridge: RemotePageBridge; rpc: BridgeRpcProxy } {
    const bridge = new RemotePageBridge({
      transport,
      pages: this.pages,
      logs: this.logs,
      filter: opts?.filter,
    });
    bridge.start();

    const rpc = new BridgeRpcProxy({
      bridge: this.opts.bridge!,
      transport,
      filter: opts?.rpcFilter,
    });
    if (this.opts.bridge) {
      rpc.start();
    }

    return { bridge, rpc };
  }

  // -------------------------------------------------------------------------
  // Group chat – multi-instance coordination via coordinator
  // -------------------------------------------------------------------------

  /**
   * Initialize a group chat session with a coordinator instance.
   *
   * 1. Sends `group.init` RPC to the coordinator with the full group config
   *    (members, prompt, output requirements).
   * 2. Wires up a RemotePageBridge so the coordinator can push page mutations.
   *
   * Usage:
   *   const { bridge, result } = await ap.initGroup(coordinatorTransport, {
   *     coordinator: "main",
   *     members: [
   *       { role: "main",    host: "10.0.1.1", wsPort: 8080 },
   *       { role: "finance", host: "10.0.1.2", wsPort: 8081 },
   *       { role: "editor",  host: "10.0.1.3", wsPort: 8082 },
   *     ],
   *     prompt: "Build a real-time stock + news dashboard",
   *     output: { pages: ["dashboard"], streaming: true },
   *   });
   */
  async initGroup(
    transport: TransportAdapter,
    config: GroupConfig,
    opts?: {
      filter?: (method: string, params: Record<string, unknown>) => boolean;
      rpcFilter?: (pageId: string, method: string, params: unknown) => boolean;
    },
  ): Promise<{ bridge: RemotePageBridge; rpc: BridgeRpcProxy; result: GroupInitResult }> {
    // Send group configuration to coordinator
    const result = await transport.call<GroupInitResult>("group.init", config);

    // Wire up page mutation bridge from coordinator
    const { bridge, rpc } = this.connectInstance(transport, opts);

    return { bridge, rpc, result };
  }

}
