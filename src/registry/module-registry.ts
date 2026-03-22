/**
 * aphtml – Module Registry
 *
 * Manages reusable CSS/JS modules.  Every module has an AP-MODULE-HEADER comment
 * that LLMs can read to understand what the module provides before reusing it.
 *
 * Design mirrors sfhtml's module_deps scanner philosophy:
 *   → list_modules  tells the AI which reusable assets already exist
 *   → get_module    lets the AI read the code before referencing it
 *   → create_module lets the AI add new reusable assets to the registry
 */

import type { StorageAdapter, ApModule, ModuleMeta, ModuleType } from "../types";
import {
  parseModuleHeader,
  generateModuleHeader,
  hasModuleHeader,
  stripModuleHeader,
} from "../header";

export class ModuleRegistry {
  constructor(private storage: StorageAdapter) {}

  // -------------------------------------------------------------------------
  // Core CRUD
  // -------------------------------------------------------------------------

  /**
   * Create or overwrite a module.
   * If the code already includes an AP-MODULE-HEADER the header is parsed and
   * meta is derived from it.  Otherwise the provided `meta` is used and a
   * header is prepended to the code.
   */
  async create(
    name: string,
    code: string,
    type: ModuleType,
    meta: Partial<Omit<ModuleMeta, "name" | "type" | "createdAt" | "updatedAt">> = {}
  ): Promise<ApModule> {
    const now = new Date().toISOString();
    let finalCode = code;
    let finalMeta: ModuleMeta;

    const parsed = parseModuleHeader(code);
    if (parsed) {
      // The code already has a header – trust it
      finalMeta = {
        name: parsed.name || name,
        type: parsed.type,
        purpose: parsed.purpose,
        exports: parsed.exports,
        tags: parsed.tags,
        createdAt: now,
        updatedAt: now,
      };
    } else {
      // Prepend a header so AI can scan it later
      finalMeta = {
        name,
        type,
        purpose: meta.purpose,
        exports: meta.exports ?? [],
        tags: meta.tags ?? [],
        createdAt: now,
        updatedAt: now,
      };
      const header = generateModuleHeader(finalMeta);
      finalCode = `${header}\n\n${code}`;
    }

    const mod: ApModule = { name: finalMeta.name, code: finalCode, meta: finalMeta };
    await this.storage.saveModule(mod);
    return mod;
  }

  async get(name: string): Promise<ApModule | null> {
    return this.storage.getModule(name);
  }

  async delete(name: string): Promise<boolean> {
    return this.storage.deleteModule(name);
  }

  /**
   * Update the code of an existing module.
   * The AP-MODULE-HEADER in the new code is preserved; if absent, the
   * existing header is re-prepended and updatedAt is refreshed.
   */
  async update(name: string, newCode: string): Promise<ApModule> {
    const existing = await this.storage.getModule(name);
    if (!existing) throw new Error(`Module "${name}" not found`);

    const now = new Date().toISOString();
    let finalCode = newCode;
    let finalMeta: ModuleMeta;

    const parsed = parseModuleHeader(newCode);
    if (parsed) {
      finalMeta = {
        ...existing.meta,
        name: parsed.name || name,
        type: parsed.type,
        purpose: parsed.purpose,
        exports: parsed.exports,
        tags: parsed.tags,
        updatedAt: now,
      };
    } else {
      // Re-inject the old header with refreshed timestamp
      finalMeta = { ...existing.meta, updatedAt: now };
      const cleanNew = stripModuleHeader(newCode);
      const header = generateModuleHeader(finalMeta);
      finalCode = `${header}\n\n${cleanNew}`;
    }

    const mod: ApModule = { name, code: finalCode, meta: finalMeta };
    await this.storage.saveModule(mod);
    return mod;
  }

  // -------------------------------------------------------------------------
  // Query / discovery
  // -------------------------------------------------------------------------

  async list(): Promise<ModuleMeta[]> {
    return this.storage.listModules();
  }

  /**
   * Search modules by keyword.
   * Checks: name, purpose, exports, tags.
   * Returns summarized metadata – ideal for LLM context injection.
   */
  async search(query: string): Promise<ModuleMeta[]> {
    const all = await this.storage.listModules();
    const q = query.toLowerCase();
    return all.filter((m) => {
      return (
        m.name.toLowerCase().includes(q) ||
        (m.purpose?.toLowerCase().includes(q) ?? false) ||
        (m.exports ?? []).some((e) => e.toLowerCase().includes(q)) ||
        (m.tags ?? []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }

  /** Returns a compact summary string for each module – for AI context */
  async summarize(): Promise<string> {
    const all = await this.storage.listModules();
    if (all.length === 0) return "No modules registered yet.";
    return all
      .map(
        (m) =>
          `[${m.type}] ${m.name} – ${m.purpose ?? "no description"}` +
          ((m.exports ?? []).length ? `\n  exports: ${m.exports!.join(", ")}` : "") +
          ((m.tags ?? []).length ? `\n  tags: ${m.tags!.join(", ")}` : "")
      )
      .join("\n\n");
  }

  /** Returns true if the given source string looks like a reference to a known module */
  async matchSource(source: string): Promise<ModuleMeta | null> {
    const all = await this.storage.listModules();
    // Try exact match on name (with or without extension)
    const bare = source.replace(/\.(css|js)$/, "");
    return (
      all.find((m) => m.name === source || m.name === bare) ?? null
    );
  }

  hasHeader(code: string): boolean {
    return hasModuleHeader(code);
  }
}
