/**
 * MockAuth – In-memory auth provider for testing
 */

import type { AuthAdapter, AuthUser } from "../types";

export class MockAuth implements AuthAdapter {
  private user: AuthUser | null = null;
  private handlers = new Set<(user: AuthUser | null) => void>();
  /** Token returned by getToken() */
  token = "mock-token-123";

  currentUser(): AuthUser | null {
    return this.user;
  }

  async getToken(): Promise<string> {
    if (!this.user) throw new Error("Not authenticated");
    return this.token;
  }

  async signInWithEmail(email: string, _password: string): Promise<AuthUser> {
    this.user = {
      uid: `uid-${email.split("@")[0]}`,
      email,
      displayName: email.split("@")[0],
    };
    for (const h of this.handlers) h(this.user);
    return this.user;
  }

  async signOut(): Promise<void> {
    this.user = null;
    for (const h of this.handlers) h(null);
  }

  onAuthStateChanged(handler: (user: AuthUser | null) => void): () => void {
    this.handlers.add(handler);
    return () => { this.handlers.delete(handler); };
  }

  /** Programmatically set the current user (for test setup) */
  setUser(user: AuthUser | null): void {
    this.user = user;
    for (const h of this.handlers) h(user);
  }
}
