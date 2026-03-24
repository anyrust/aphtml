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
  VersionInfo,
} from "../types";

export class MemoryStorage implements StorageAdapter {
  /** name → version → ApPage */
  private pages = new Map<string, Map<string, ApPage>>();
  /** name → latest version string (HEAD) */
  private heads = new Map<string, string>();
  private modules = new Map<string, ApModule>();

  // -------------------------------------------------------------------------
  // Pages
  // -------------------------------------------------------------------------

  async getPage(name: string): Promise<ApPage | null> {
    const versions = this.pages.get(name);
    if (!versions) return null;
    const head = this.heads.get(name);
    if (!head) return null;
    return versions.get(head) ?? null;
  }

  async savePage(page: ApPage): Promise<void> {
    let versions = this.pages.get(page.name);
    if (!versions) {
      versions = new Map();
      this.pages.set(page.name, versions);
    }
    versions.set(page.version, { ...page });
    // Update HEAD if this is a linear version (no dot) or first version
    const head = this.heads.get(page.name);
    if (!head || !page.version.includes(".")) {
      this.heads.set(page.name, page.version);
    }
  }

  async deletePage(name: string): Promise<boolean> {
    const had = this.pages.has(name);
    this.pages.delete(name);
    this.heads.delete(name);
    return had;
  }

  async listPages(): Promise<PageMeta[]> {
    const result: PageMeta[] = [];
    for (const [name, versions] of this.pages) {
      const head = this.heads.get(name);
      if (!head) continue;
      const page = versions.get(head);
      if (!page) continue;
      const versionInfos = this.buildVersionInfos(versions);
      result.push({ ...page.meta, versions: versionInfos });
    }
    return result;
  }

  // Version-aware methods
  async getPageVersion(name: string, version: string): Promise<ApPage | null> {
    const versions = this.pages.get(name);
    if (!versions) return null;
    return versions.get(version) ?? null;
  }

  async listPageVersions(name: string): Promise<VersionInfo[]> {
    const versions = this.pages.get(name);
    if (!versions) return [];
    return this.buildVersionInfos(versions);
  }

  private buildVersionInfos(versions: Map<string, ApPage>): VersionInfo[] {
    const infos: VersionInfo[] = [];
    for (const page of versions.values()) {
      infos.push({
        version: page.version,
        parentVersion: page.meta.parentVersion ?? null,
        updatedAt: page.meta.updatedAt,
        summary: page.meta.summary,
      });
    }
    // Sort: linear versions first (by numeric), then branches
    infos.sort((a, b) => {
      const aParts = a.version.split(".").map(Number);
      const bParts = b.version.split(".").map(Number);
      for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
        const av = aParts[i] ?? -1;
        const bv = bParts[i] ?? -1;
        if (av !== bv) return av - bv;
      }
      return 0;
    });
    return infos;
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
    this.heads.clear();
    this.modules.clear();
  }

  get pageCount(): number {
    return this.pages.size;
  }

  get moduleCount(): number {
    return this.modules.size;
  }
}
