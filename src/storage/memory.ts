/**
 * aphtml – In-Memory Storage
 *
 * Default volatile storage backend. Suitable for:
 *   - Unit tests
 *   - Development and prototyping
 *   - Ephemeral sessions where persistence is not needed
 *
 * For production mobile apps supply a persistent adapter
 * (e.g. React Native MMKV, Capacitor Filesystem, SQLite).
 */

import type {
  StorageAdapter,
  ApPage,
  ApModule,
  PageMeta,
  ModuleMeta,
} from "../types";

export class MemoryStorage implements StorageAdapter {
  private pages = new Map<string, ApPage>();
  private modules = new Map<string, ApModule>();

  // -------------------------------------------------------------------------
  // Pages
  // -------------------------------------------------------------------------

  async getPage(name: string): Promise<ApPage | null> {
    return this.pages.get(name) ?? null;
  }

  async savePage(page: ApPage): Promise<void> {
    this.pages.set(page.name, { ...page });
  }

  async deletePage(name: string): Promise<boolean> {
    return this.pages.delete(name);
  }

  async listPages(): Promise<PageMeta[]> {
    return Array.from(this.pages.values()).map((p) => ({ ...p.meta }));
  }

  // -------------------------------------------------------------------------
  // Modules
  // -------------------------------------------------------------------------

  async getModule(name: string): Promise<ApModule | null> {
    return this.modules.get(name) ?? null;
  }

  async saveModule(mod: ApModule): Promise<void> {
    this.modules.set(mod.name, { ...mod });
  }

  async deleteModule(name: string): Promise<boolean> {
    return this.modules.delete(name);
  }

  async listModules(): Promise<ModuleMeta[]> {
    return Array.from(this.modules.values()).map((m) => ({ ...m.meta }));
  }

  // -------------------------------------------------------------------------
  // Test helpers (not part of the StorageAdapter interface)
  // -------------------------------------------------------------------------

  /** Clear everything – useful between test cases */
  clear(): void {
    this.pages.clear();
    this.modules.clear();
  }

  get pageCount(): number {
    return this.pages.size;
  }

  get moduleCount(): number {
    return this.modules.size;
  }
}
