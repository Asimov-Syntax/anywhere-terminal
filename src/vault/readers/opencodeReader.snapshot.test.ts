// Each OpenCode read that probes the schema and then depends on it runs in one
// snapshot (read-opencode-v2-sessions review round 1, F001).

import { afterEach, describe, expect, it, vi } from "vitest";
import { type SqliteSnapshot, withSqliteSnapshot } from "../sqlite";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { lookupOpenCodeEntry, readOpenCodeMessageRecord, readOpenCodeSessions } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

/** The real snapshot seam, counting borrows and the queries each one served. */
function countingSnapshots() {
  const borrows: string[][] = [];
  const fn = vi.fn((dbPath: string, callback: (snapshot: SqliteSnapshot) => Promise<unknown>) =>
    withSqliteSnapshot(dbPath, (snapshot) => {
      const queries: string[] = [];
      borrows.push(queries);
      return callback({
        query: (sql) => {
          queries.push(sql);
          return snapshot.query(sql);
        },
      });
    }),
  ) as unknown as typeof withSqliteSnapshot;
  return { fn, borrows };
}

async function dualStore() {
  s = await createOpenCodeStore({ v1: true, v2: true });
  s.v1Session({ id: "ses_m", title: "1.x copy", timeUpdated: 100 });
  s.v2Session({ id: "ses_m", title: "2.x copy", timeUpdated: 100 });
  s.v2Message({ id: "msg_a", sessionId: "ses_m", type: "assistant", seq: 1, data: { content: [] } });
  return s;
}

describe("OpenCode reads bind the schema probe to the rows they read", () => {
  it("lists from one snapshot", async () => {
    const store = await dualStore();
    const { fn, borrows } = countingSnapshots();

    const { entries } = await readOpenCodeSessions({ dataDir: store.dataDir, withSqliteSnapshotFn: fn });

    expect(entries.map((e) => e.title)).toEqual(["2.x copy"]);
    expect(borrows).toHaveLength(1);
    expect(borrows[0][0]).toContain("sqlite_master");
    expect(borrows[0]).toHaveLength(2);
  });

  it("looks up from one snapshot", async () => {
    const store = await dualStore();
    const { fn, borrows } = countingSnapshots();

    const found = await lookupOpenCodeEntry("ses_m", { dataDir: store.dataDir, withSqliteSnapshotFn: fn });

    expect(found).toMatchObject({ status: "found", entry: { title: "2.x copy" } });
    expect(borrows).toHaveLength(1);
    expect(borrows[0][0]).toContain("sqlite_master");
  });

  it("resolves the serving store and reads the record from one snapshot", async () => {
    const store = await dualStore();
    const { fn, borrows } = countingSnapshots();

    const res = await readOpenCodeMessageRecord("ses_m", "msg_a", { dataDir: store.dataDir, withSqliteSnapshotFn: fn });

    expect(res.ok).toBe(true);
    expect(borrows).toHaveLength(1);
    expect(borrows[0]).toHaveLength(3); // tables, D1 winner, record
  });
});
