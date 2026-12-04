// This machine's real OpenCode store (read-opencode-v2-sessions 1_4). Skipped
// unless OPENCODE_REAL_DB=1: it reads ~/.local/share/opencode/opencode.db.

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { opencodeStoreDirs, readOpenCodeSessions } from "./opencodeReader";

// Snapshotting a real store takes seconds; the default 5 s test timeout is too tight.
const REAL_STORE_TIMEOUT_MS = 60_000;

describe.skipIf(process.env.OPENCODE_REAL_DB !== "1")("readOpenCodeSessions on the installed store", () => {
  it("lists sessions and none of the archived ones", { timeout: REAL_STORE_TIMEOUT_MS }, async () => {
    const { dbPath } = opencodeStoreDirs();
    const db = new DatabaseSync(dbPath, { readOnly: true });
    let archived: Set<string>;
    try {
      const tables = new Set(
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session', 'session_v2')")
          .all()
          .map((r) => String(r.name)),
      );
      const ids = (table: string) =>
        db
          .prepare(`SELECT id FROM ${table} WHERE time_archived IS NOT NULL`)
          .all()
          .map((r) => String(r.id));
      archived = new Set([
        ...(tables.has("session") ? ids("session") : []),
        ...(tables.has("session_v2") ? ids("session_v2") : []),
      ]);
    } finally {
      db.close();
    }

    const { entries, unreadable } = await readOpenCodeSessions();

    expect(unreadable).toBe(0);
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((e) => e.sessionId)).size).toBe(entries.length);
    expect(entries.filter((e) => archived.has(e.sessionId))).toEqual([]);
  });
});
