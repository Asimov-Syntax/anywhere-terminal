// src/vault/antigravityCapabilities.ts — Canonical predicate for Antigravity CLI Resume entries.
//
// Shared by every host launch seam (LaunchBuilder, VaultLauncher) so the CLI-only
// Resume boundary cannot drift between them; see cursorCapabilities.ts.

import { isSafeAntigravityConversationId } from "./readers/antigravityReader";
import type { VaultSessionEntry } from "./types";

/**
 * True only for an entry `agy --resume <id>` can open: read from the CLI's own
 * conversations, addressed by the canonical `antigravity:<sessionId>` id, with a
 * bare safe conversation id (an `ide:` prefix fails the id check).
 */
export function isAntigravityCliResumableEntry(
  entry: Pick<VaultSessionEntry, "agent" | "source" | "canResume" | "id" | "sessionId">,
): boolean {
  return (
    entry.agent === "antigravity" &&
    entry.source === "cli" &&
    entry.canResume === true &&
    entry.id === `antigravity:${entry.sessionId}` &&
    isSafeAntigravityConversationId(entry.sessionId)
  );
}
