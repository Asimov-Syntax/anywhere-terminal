// One OpenCode entry per session id across the 1.x and 2.x stores
// (read-opencode-v2-sessions 1_2; design.md D1).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeSessions } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

async function migrated(v1Updated: number, v2Updated: number) {
  s = await createOpenCodeStore({ v1: true, v2: true });
  s.v1Session({ id: "ses_m", title: "1.x copy", directory: "/v1", timeUpdated: v1Updated });
  s.v2Session({ id: "ses_m", title: "2.x copy", directory: "/v2", timeUpdated: v2Updated });
  return (await readOpenCodeSessions({ dataDir: s.dataDir })).entries.filter((e) => e.sessionId === "ses_m");
}

describe("readOpenCodeSessions across both stores", () => {
  it("serves the 2.x copy of a freshly migrated session (equal time_updated)", async () => {
    const entries = await migrated(1000, 1000);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ title: "2.x copy", cwd: "/v2", modified: 1000 });
  });

  it("serves the 2.x copy once it has moved on", async () => {
    const entries = await migrated(1000, 2000);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ title: "2.x copy", modified: 2000 });
  });

  it("serves the 1.x copy when it is strictly newer (used again after a downgrade)", async () => {
    const entries = await migrated(3000, 2000);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ title: "1.x copy", cwd: "/v1", modified: 3000 });
  });

  it("keeps sessions that exist in only one store", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_m", title: "1.x copy", timeUpdated: 1000 });
    s.v2Session({ id: "ses_m", title: "2.x copy", timeUpdated: 1000 });
    s.v1Session({ id: "ses_only1", title: "only 1.x", timeUpdated: 500 });
    s.v2Session({ id: "ses_only2", title: "only 2.x", timeUpdated: 1500 });

    const { entries } = await readOpenCodeSessions({ dataDir: s.dataDir });

    expect(entries.map((e) => e.title)).toEqual(["only 2.x", "2.x copy", "only 1.x"]);
  });
});
