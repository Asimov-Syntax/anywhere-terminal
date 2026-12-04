// Renaming an OpenCode 2.x-served session falls back to the sidecar
// (read-opencode-v2-sessions 3_1; design.md D4).

import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { renameOpenCodeSession } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

function titles(store: OpenCodeStoreFixture, id: string): { v1?: unknown; v2?: unknown } {
  const db = new DatabaseSync(store.dbPath, { readOnly: true });
  try {
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((r) => r.name),
    );
    const title = (table: string) => db.prepare(`SELECT title FROM ${table} WHERE id = ?`).get(id)?.title;
    return {
      ...(tables.has("session") ? { v1: title("session") } : {}),
      ...(tables.has("session_v2") ? { v2: title("session_v2") } : {}),
    };
  } finally {
    db.close();
  }
}

describe("renameOpenCodeSession with a 2.x store", () => {
  it("reports not written for a migrated session the 2.x copy serves, and writes neither table", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_m", title: "old", timeUpdated: 1000 });
    s.v2Session({ id: "ses_m", title: "old", timeUpdated: 1000 });

    expect(await renameOpenCodeSession("ses_m", "New name", { dataDir: s.dataDir })).toBe(false);
    expect(titles(s, "ses_m")).toEqual({ v1: "old", v2: "old" });
  });

  it("reports not written on a store with no 1.x session table", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_a", title: "old", timeUpdated: 1000 });

    expect(await renameOpenCodeSession("ses_a", "New name", { dataDir: s.dataDir })).toBe(false);
    expect(titles(s, "ses_a")).toEqual({ v2: "old" });
  });

  it("writes the 1.x title when the 1.x copy is strictly newer, leaving 2.x untouched", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_d", title: "old", timeUpdated: 3000 });
    s.v2Session({ id: "ses_d", title: "old", timeUpdated: 2000 });

    expect(await renameOpenCodeSession("ses_d", "New name", { dataDir: s.dataDir })).toBe(true);
    expect(titles(s, "ses_d")).toEqual({ v1: "New name", v2: "old" });
  });

  it("still writes a 1.x-only store", async () => {
    s = await createOpenCodeStore({ v1: true });
    s.v1Session({ id: "ses_1", title: "old", timeUpdated: 1000 });

    expect(await renameOpenCodeSession("ses_1", "New name", { dataDir: s.dataDir })).toBe(true);
    expect(titles(s, "ses_1")).toEqual({ v1: "New name" });
  });
});
