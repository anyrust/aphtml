/**
 * ToolRegistry – Dynamic tool management with system prompt builder
 *
 * Extends the existing static AP_TOOLS with:
 *   - Runtime registration/deregistration of tools
 *   - Unified tool execution (static + dynamic)
 *   - System prompt generation that lists all tools
 */

import type {
  ApTool,
  ToolResult,
  ToolRegistryAdapter,
  DynamicTool,
  LLMToolDef,
} from "../types";
import { AP_TOOLS, executeToolCall, type RawArgs } from "../tools";
import type { PageRegistry } from "../registry/page-registry";
import type { ModuleRegistry } from "../registry/module-registry";
import type { NavRegistry } from "../registry/nav-registry";
import type { LogRegistry } from "../registry/log-registry";

export class ToolRegistry implements ToolRegistryAdapter {
  private dynamicTools = new Map<string, DynamicTool>();

  constructor(
    private pages: PageRegistry,
    private modules: ModuleRegistry,
    private nav: NavRegistry,
    private logs: LogRegistry,
  ) {}

  /** Returns all tool schemas: built-in AP_TOOLS + dynamically registered tools */
  allTools(): ApTool[] {
    return [
      ...AP_TOOLS,
      ...[...this.dynamicTools.values()].map((t) => t.schema),
    ];
  }

  /** Convert all tools to OpenAI function-calling format */
  toLLMToolDefs(): LLMToolDef[] {
    return this.allTools().map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      },
    }));
  }

  register(tool: DynamicTool): void {
    // Prevent overriding built-in tools
    if (AP_TOOLS.some((t) => t.name === tool.schema.name)) {
      throw new Error(`Cannot override built-in tool: ${tool.schema.name}`);
    }
    this.dynamicTools.set(tool.schema.name, tool);
  }

  unregister(name: string): boolean {
    return this.dynamicTools.delete(name);
  }

  async execute(
    name: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult> {
    // Dynamic tools take priority for non-built-in names
    const dyn = this.dynamicTools.get(name);
    if (dyn) return dyn.execute(args);

    // Fall back to built-in tools
    return executeToolCall(
      name,
      args as RawArgs,
      this.pages,
      this.modules,
      this.nav,
      this.logs,
    );
  }

  /**
   * Build a system prompt fragment listing all available tools.
   * Useful for injecting into the LLM system message.
   */
  buildSystemPrompt(
    skillDoc?: string,
    toolDocs?: Record<string, string>,
  ): string {
    const parts: string[] = [];

    if (skillDoc) {
      parts.push(skillDoc);
      parts.push("");
    }

    parts.push("## Available Tools\n");

    for (const tool of this.allTools()) {
      const extra = toolDocs?.[tool.name];
      const desc = extra
        ? `${tool.description}\n${extra}`
        : tool.description;
      parts.push(`### ${tool.name}`);
      parts.push(desc);

      const params = tool.inputSchema.properties;
      if (Object.keys(params).length > 0) {
        parts.push("**Parameters:**");
        for (const [key, prop] of Object.entries(params)) {
          const req = tool.inputSchema.required?.includes(key) ? " *(required)*" : "";
          parts.push(`- \`${key}\` (${prop.type})${req}: ${prop.description ?? ""}`);
        }
      }
      parts.push("");
    }

    return parts.join("\n");
  }
}
