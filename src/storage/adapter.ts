/**
 * aphtml – Storage Adapter Interface
 *
 * Lower-level contract that storage implementations must satisfy.
 * Re-exported from types.ts; this file just re-exports for convenience
 * and documents usage patterns.
 *
 * Built-in adapters:
 *   import { MemoryStorage } from "aphtml/storage/memory";
 *
 * How to write your own adapter (e.g. Capacitor Filesystem):
 *
 *   import type { StorageAdapter, ApPage, ApModule, PageMeta, ModuleMeta } from "aphtml";
 *
 *   export class CapacitorStorage implements StorageAdapter {
 *     async getPage(name: string) { ... }
 *     // ... implement remaining 7 methods
 *   }
 */

export type { StorageAdapter } from "../types";
