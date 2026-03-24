/**
 * aphtml – Core Types
 *
 * All shared interfaces and enums used across the SDK.
 */

// ---------------------------------------------------------------------------
// Module system (reusable CSS / JS assets)
// ---------------------------------------------------------------------------

/** CSS or JavaScript module stored in the registry */
export type ModuleType = "css" | "js";

/**
 * Metadata block parsed from an AP-MODULE-HEADER comment.
 * Similar to sfhtml's AI-SKILL-HEADER but scoped to reusable assets.
 */
export interface ModuleMeta {
  /** Unique name used as the module id, e.g. "theme" or "chart-utils" */
  name: string;
  type: ModuleType;
  /** One-sentence description of what this module provides */
  purpose?: string;
  /** Class names / function names / variables exported */
  exports?: string[];
  /** Free-form tags for search */
  tags?: string[];
  /** ISO-8601 timestamp */
  createdAt: string;
  updatedAt: string;
}

/** Full module record including source code */
export interface ApModule {
  name: string;
  code: string;
  meta: ModuleMeta;
}

// ---------------------------------------------------------------------------
// Page system (HTML pages rendered in WebView)
// ---------------------------------------------------------------------------

/**
 * Metadata block parsed from an AP-PAGE-HEADER comment at the top of
 * each managed HTML page.
 */
/** Compact info about a single version in the page history tree */
export interface VersionInfo {
  version: string;
  parentVersion: string | null;
  updatedAt: string;
  summary?: string;
}

export interface PageMeta {
  /** Unique page id, e.g. "dashboard" */
  name: string;
  /** Human-readable <title> */
  title?: string;
  /** Parent application name */
  appName?: string;
  /** Short description of what this page shows/does */
  summary?: string;
  /** Module names this page depends on (from registry) */
  modules: string[];
  /** NavSlot id this page is bound to, e.g. "home-tab" */
  slot?: string;
  /** PageTemplate id used to scaffold this page, e.g. "weather-card" */
  template?: string;
  createdAt: string;
  updatedAt: string;
  /** Current version string — "0", "1", "2", "1.0", etc. */
  version: string;
  /** Which version this was derived from (null for v0) */
  parentVersion?: string;
  /** Compact version tree (included in get_page / list_pages responses) */
  versions?: VersionInfo[];
}

/** Full page record including full HTML */
export interface ApPage {
  name: string;
  html: string;
  meta: PageMeta;
  /** Version string — "0", "1", "2", "1.0", etc. */
  version: string;
}

// ---------------------------------------------------------------------------
// Storage adapter – pluggable persistence layer
// ---------------------------------------------------------------------------

/**
 * Implement this interface to provide storage for aphtml.
 * Built-in implementations: MemoryStorage.
 * Users can supply their own adapter (React Native FS, Capacitor,
 * IndexedDB, SQLite, etc.).
 */
export interface StorageAdapter {
  // Pages
  getPage(name: string): Promise<ApPage | null>;
  savePage(page: ApPage): Promise<void>;
  deletePage(name: string): Promise<boolean>;
  listPages(): Promise<PageMeta[]>;

  // Modules
  getModule(name: string): Promise<ApModule | null>;
  saveModule(mod: ApModule): Promise<void>;
  deleteModule(name: string): Promise<boolean>;
  listModules(): Promise<ModuleMeta[]>;

  // Version-aware storage (optional, for backwards compat)
  getPageVersion?(name: string, version: string): Promise<ApPage | null>;
  listPageVersions?(name: string): Promise<VersionInfo[]>;
}

// ---------------------------------------------------------------------------
// WebView bridge adapter – pluggable native communication layer
// ---------------------------------------------------------------------------

/** A message sent FROM the WebView to the native layer */
export interface BridgeMessage {
  type: string;
  pageId?: string;
  data?: unknown;
}

/**
 * Implement this interface to connect aphtml to an actual WebView.
 * The SDK provides a MockBridge for unit testing.
 *
 * Typical implementations:
 *   - React Native WebView (onMessage / injectedJavaScript)
 *   - Capacitor WebView (Capacitor.addListener / dispatchEvent)
 *   - WKWebView handler (window.webkit.messageHandlers)
 *   - Android JavascriptInterface
 */
export interface BridgeAdapter {
  /** Render a full HTML page in a WebView identified by pageId */
  showPage(pageId: string, html: string): Promise<void>;
  /** Replace the innerHTML/outerHTML of a selector inside a displayed page */
  patchPage(pageId: string, selector: string, html: string): Promise<boolean>;
  /**
   * Evaluate arbitrary JavaScript in the context of a live page.
   * When supported (e.g. LiveBridge), the return value is the script's result.
   */
  evalScript(pageId: string, script: string): Promise<unknown>;
  /** Close / destroy a displayed WebView */
  closePage(pageId: string): Promise<void>;
  /** Subscribe to messages sent from within a WebView */
  onMessage(handler: (msg: BridgeMessage) => void): () => void;

  // ---- Optional observability methods (LiveBridge implements these) --------

  /**
   * Capture a screenshot of the live WebView.
   * Returns a base64-encoded data URL (image/png).
   */
  screenshotPage?(pageId: string): Promise<string>;

  /** Start video recording of the WebView (canvas-based pages only). */
  startRecording?(pageId: string): Promise<void>;

  /**
   * Stop video recording and return a base64 data URL (video/webm).
   * Only works for pages with a <canvas> element.
   */
  stopRecording?(pageId: string): Promise<string>;

  /**
   * Return running state of pages (for deps_scan reverse lookup).
   * Host app provides this data; SDK queries via BridgeAdapter.
   */
  getRunningPages?(): Record<string, { running: boolean; version: string | null }>;
}

// ---------------------------------------------------------------------------
// Observability – log capture
// ---------------------------------------------------------------------------

export type LogLevel = "log" | "info" | "warn" | "error" | "debug";

/**
 * A single log entry captured from a WebView's console.
 * Also used to record host-side SDK events.
 */
export interface LogEntry {
  /** Auto-incremented id (assigned by LogRegistry) */
  id: number;
  level: LogLevel;
  /** Log message (args joined with space, objects JSON-stringified) */
  message: string;
  /** Page that produced this log */
  pageId: string;
  /** ISO-8601 timestamp */
  ts: string;
}

/**
 * A named log trigger that watches for a pattern and stores matched entries.
 * Create via the `set_log_trigger` tool; query hits via `get_log_trigger_hits`.
 */
export interface LogTrigger {
  /** Developer-defined id */
  id: string;
  /** Regex pattern string (case-insensitive) */
  pattern: string;
  /** If true, the trigger auto-removes itself after the first match */
  once: boolean;
  /** ISO-8601 timestamp when the trigger was created */
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Dependency scanning
// ---------------------------------------------------------------------------

export type DepType = "js-module" | "js-script" | "css-link" | "css-import" | "html-ref";

/** A single dependency detected in an HTML page */
export interface Dep {
  /** Original import path or URL string as written in the source */
  source: string;
  type: DepType;
  /** 1-based line number in the HTML where this import was found */
  line: number;
  /** Whether the source looks like a remote URL (http/https/cdn) */
  isRemote: boolean;
  /**
   * If the source matches a module in the registry, this is its name.
   * AI can use this to understand which registry modules a page is using.
   */
  registryModule?: string;
  /** Preview of the module header if found in registry */
  preview?: string;
}

export interface DepScanResult {
  pageName: string;
  total: number;
  local: number;
  remote: number;
  registryMatched: number;
  deps: Dep[];
}

// ---------------------------------------------------------------------------
// Tool system (MCP / OpenAI function-calling compatible)
// ---------------------------------------------------------------------------

/** JSON Schema subset for tool input parameters */
export interface JsonSchemaProperty {
  type: "string" | "number" | "boolean" | "array" | "object";
  description?: string;
  enum?: string[];
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

/** MCP-compatible tool definition */
export interface ApTool {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, JsonSchemaProperty>;
    required?: string[];
  };
}

/** Result of executing a tool */
export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

// ---------------------------------------------------------------------------
// Navigation layout (nav slots + page templates)
// ---------------------------------------------------------------------------

/**
 * A named location inside the App's navigation structure where a WebView
 * page can be rendered.
 *
 * Examples:
 *   { id: "home-tab",   label: "Home",   type: "tab",    order: 0 }
 *   { id: "modal",      label: "Modal",  type: "modal"          }
 *   { id: "side-panel", label: "Panel",  type: "drawer"         }
 */
export interface NavSlot {
  /** Unique identifier used in create_page / show_page */
  id: string;
  /** Human-readable name shown in AI summaries */
  label: string;
  /** Visual placement pattern */
  type: "tab" | "modal" | "drawer" | "overlay" | "inline" | "fullscreen";
  /** Display order for tab-type slots (0 = leftmost) */
  order?: number;
  /** Short description surfaced to the AI */
  description?: string;
}

/**
 * A named UI pattern that the AI can choose when creating a new page.
 * Carries a boilerplate HTML scaffold so the AI starts from a known structure.
 *
 * Examples:
 *   { id: "weather-card",  ... }
 *   { id: "list-detail",   ... }
 *   { id: "dashboard-grid",... }
 *   { id: "3d-canvas",     ... }
 */
export interface PageTemplate {
  /** Unique identifier, e.g. "weather-card" */
  id: string;
  /** One-line description of the layout pattern */
  description: string;
  /**
   * Category tags for AI discoverability.
   * e.g. ["data", "chart"], ["form"], ["game", "canvas"]
   */
  tags: string[];
  /**
   * Minimal HTML scaffold.
   * AI fills in {{TITLE}} and {{CONTENT}} placeholders.
   */
  scaffold: string;
}

// ---------------------------------------------------------------------------
// ApHtml configuration
// ---------------------------------------------------------------------------

export interface ApHtmlOptions {
  storage: StorageAdapter;
  bridge?: BridgeAdapter;
  /** Pre-registered navigation slots (optional, can also be added via tools) */
  navSlots?: NavSlot[];
  /** Pre-registered page templates (optional) */
  pageTemplates?: PageTemplate[];

  // ---- Custom config / skill docs ----------------------------------------

  /**
   * Global markdown document describing the app context.
   * Returned by `ap.getSkillDoc()` for injection into the AI system prompt.
   * Also prepended to every tool description in `ap.getTools()`.
   *
   * Example:
   *   skillDoc: "# MyApp\nThis is a weather app. Use warm colour palettes."
   */
  skillDoc?: string;

  /**
   * Per-tool markdown documentation appended to each tool's description.
   * Lets developers customise what the AI sees for specific tools.
   *
   * Example:
   *   toolDocs: {
   *     create_page: "Always use the card-hero template for single-stat pages.",
   *     eval_script:  "The page exposes `window.myApp` with state helpers.",
   *   }
   */
  toolDocs?: Record<string, string>;

  /**
   * Maximum number of log entries to keep in the in-memory buffer.
   * Oldest entries are evicted when the buffer is full. Default: 10000.
   */
  maxLogEntries?: number;
}

// ---------------------------------------------------------------------------
// Transport layer – JSON-RPC 2.0 over WebSocket
// ---------------------------------------------------------------------------

export type ConnectionState = "connecting" | "open" | "closing" | "closed";

/** A queued RPC call waiting for the connection to become available */
export interface QueuedCall {
  method: string;
  params?: unknown;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** Options for configuring DaemonTransport */
export interface TransportOptions {
  /** WebSocket endpoint, e.g. "ws://10.0.2.2:9000/rpc" */
  url: string;
  /** Auto-reconnect on disconnect (default: true) */
  autoReconnect?: boolean;
  /** Max reconnect attempts before giving up (default: Infinity) */
  maxReconnectAttempts?: number;
  /** Base delay for exponential back-off in ms (default: 1000) */
  reconnectBaseDelay?: number;
  /** Maximum back-off delay in ms (default: 30000) */
  reconnectMaxDelay?: number;
  /** Per-call timeout in ms (default: 30000) */
  callTimeout?: number;
  /** Heartbeat ping interval in ms (default: 25000, 0 = disabled) */
  heartbeatInterval?: number;
  /** Auth token factory — called before each connection */
  getToken?: () => Promise<string>;
}

/**
 * Transport adapter — abstracts over the communication layer to a daemon.
 * Primary implementation: DaemonTransport (JSON-RPC 2.0 over WebSocket).
 */
export interface TransportAdapter {
  readonly state: ConnectionState;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  /**
   * Send a JSON-RPC 2.0 call and await the result.
   * Automatically queued if the connection is not yet open.
   */
  call<T = unknown>(method: string, params?: unknown): Promise<T>;
  /** Subscribe to connection state changes */
  onStateChange(handler: (state: ConnectionState) => void): () => void;
  /** Subscribe to server-initiated notifications (JSON-RPC 2.0 notifications) */
  onNotification(handler: (method: string, params: unknown) => void): () => void;
}

// ---------------------------------------------------------------------------
// Auth – pluggable authentication provider
// ---------------------------------------------------------------------------

export interface AuthUser {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
}

export interface AuthAdapter {
  /** Get the current user, or null if not signed in */
  currentUser(): AuthUser | null;
  /** Retrieve a fresh auth token (e.g. Firebase ID token) */
  getToken(): Promise<string>;
  /** Sign in with email and password */
  signInWithEmail(email: string, password: string): Promise<AuthUser>;
  /** Sign out */
  signOut(): Promise<void>;
  /** Subscribe to auth state changes */
  onAuthStateChanged(handler: (user: AuthUser | null) => void): () => void;
}

// ---------------------------------------------------------------------------
// Cloud – machine lifecycle management
// ---------------------------------------------------------------------------

export type MachineStatus = "creating" | "running" | "stopped" | "error" | "deleted";

export interface CloudMachine {
  id: string;
  name: string;
  status: MachineStatus;
  host?: string;
  /** WebSocket port for daemon transport */
  wsPort?: number;
  /** VNC port for desktop streaming */
  vncPort?: number;
  createdAt: string;
  updatedAt: string;
  meta?: Record<string, unknown>;
}

export interface CreateMachineOptions {
  name: string;
  /** Machine specification key, e.g. "small", "gpu" */
  spec?: string;
  meta?: Record<string, unknown>;
}

/**
 * Cloud adapter — manages cloud machine lifecycle.
 * Implementations can target Firebase + Contabo, AWS, GCP, or other providers.
 */
export interface CloudAdapter {
  create(opts: CreateMachineOptions): Promise<CloudMachine>;
  start(machineId: string): Promise<CloudMachine>;
  stop(machineId: string): Promise<CloudMachine>;
  delete(machineId: string): Promise<void>;
  get(machineId: string): Promise<CloudMachine | null>;
  list(): Promise<CloudMachine[]>;
  /** Subscribe to status changes for a specific machine */
  onStatusChange(
    machineId: string,
    handler: (machine: CloudMachine) => void,
  ): () => void;
}

// ---------------------------------------------------------------------------
// LLM tool definitions – used by ToolRegistry for OpenAI function-calling format
// ---------------------------------------------------------------------------

export interface LLMToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface LLMToolDef {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

// ---------------------------------------------------------------------------
// File processing – multi-provider extraction chain
// ---------------------------------------------------------------------------

export interface FileChunk {
  /** Source file path or URL */
  source: string;
  /** Extracted plain text content */
  text: string;
  /** MIME type of the original file */
  mimeType?: string;
  /** Provider that produced this extraction */
  provider: string;
  /** Metadata from the extraction process */
  meta?: Record<string, unknown>;
}

/**
 * A single extraction provider in the FileProcessor chain.
 * Return null to pass to the next provider.
 */
export interface FileProvider {
  name: string;
  /** Return supported MIME types or file extensions (e.g. [".pdf", "application/pdf"]) */
  supports: string[];
  extract(source: string, mimeType?: string): Promise<FileChunk | null>;
}

export interface FileProcessorAdapter {
  /** Extract text from a file, trying providers in priority order */
  extract(source: string, mimeType?: string): Promise<FileChunk>;
  /** Register a new provider at a given priority (lower = higher priority) */
  addProvider(provider: FileProvider, priority?: number): void;
}

// ---------------------------------------------------------------------------
// VNC – desktop streaming bridge
// ---------------------------------------------------------------------------

export interface VncOptions {
  /** WebSocket URL to the VNC server, e.g. "ws://host:5900" */
  url: string;
  password?: string;
}

export interface VncAdapter {
  connect(opts: VncOptions): Promise<void>;
  disconnect(): Promise<void>;
  /** Send keyboard input (key name or raw keyCode) */
  sendKey(key: string, down: boolean): Promise<void>;
  /** Send a key combination, e.g. ["ctrl", "c"] */
  sendKeyCombination(keys: string[]): Promise<void>;
  /** Type a string character by character */
  typeText(text: string): Promise<void>;
  /** Set clipboard content on the remote machine */
  setClipboard(text: string): Promise<void>;
  /** Get clipboard content from the remote machine */
  getClipboard(): Promise<string>;
  /** Send a file to the remote machine */
  sendFile(name: string, data: Uint8Array): Promise<void>;
  /** Subscribe to frame updates */
  onFrame(handler: (frame: { width: number; height: number; data: Uint8Array }) => void): () => void;
}

// ---------------------------------------------------------------------------
// Dynamic tool registry
// ---------------------------------------------------------------------------

/**
 * A dynamic tool definition with its executor.
 * Used by ToolRegistry for runtime tool registration.
 */
export interface DynamicTool {
  schema: ApTool;
  execute: (args: Record<string, unknown>) => Promise<ToolResult>;
}

/**
 * Enhanced tool registry that supports dynamic tool registration,
 * system prompt building, and middleware.
 */
export interface ToolRegistryAdapter {
  /** Get all registered tool schemas (static + dynamic) */
  allTools(): ApTool[];
  /** Register a dynamic tool at runtime */
  register(tool: DynamicTool): void;
  /** Unregister a dynamic tool by name */
  unregister(name: string): boolean;
  /** Execute a tool call by name */
  execute(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  /**
   * Build a system prompt fragment listing all available tools,
   * their descriptions, and any injected skill/tool docs.
   */
  buildSystemPrompt(skillDoc?: string, toolDocs?: Record<string, string>): string;
}

// ---------------------------------------------------------------------------
// Group Chat – multi-instance coordination via coordinator
// ---------------------------------------------------------------------------

/** A member instance in a group chat */
export interface GroupMember {
  /** Role identifier, e.g. "finance", "editor", "search" */
  role: string;
  /** WebSocket host or IP of this instance */
  host: string;
  /** WebSocket port of this instance's daemon */
  wsPort: number;
  /** Optional metadata for the coordinator to use */
  meta?: Record<string, unknown>;
}

/** Configuration sent to the coordinator via group.init RPC */
export interface GroupConfig {
  /** The coordinator instance role (must match one member, or is implicit) */
  coordinator: string;
  /** All members of the group (including the coordinator) */
  members: GroupMember[];
  /** The user's prompt / task description */
  prompt: string;
  /** Output requirements for the coordinator */
  output?: GroupOutputConfig;
}

/** How the coordinator should deliver results to the frontend */
export interface GroupOutputConfig {
  /** Page names the coordinator should manage */
  pages?: string[];
  /** Output format hint (default: "html") */
  format?: "html" | "json" | "text";
  /** Whether to push incremental updates via page.update (default: true) */
  streaming?: boolean;
}

/** Result returned by group.init — the coordinator's acknowledgement */
export interface GroupInitResult {
  /** Whether the group was successfully initialized */
  ok: boolean;
  /** Group session id assigned by the coordinator */
  groupId?: string;
  /** Number of members the coordinator connected to */
  connectedMembers?: number;
  /** Error message if ok is false */
  error?: string;
}


