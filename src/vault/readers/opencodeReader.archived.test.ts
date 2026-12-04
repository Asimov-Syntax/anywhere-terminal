// Archived OpenCode sessions are not listed (read-opencode-v2-sessions 1_3; design.md D1).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeSessions } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

async function ids(store: OpenCodeStoreFixture) {
  return (await readOpenCodeSessions({ dataDir: store.dataDir })).entries.map((e) => e.sessionId);
}

describe("readOpenCodeSessions hides archived sessions", () => {
  it("on a 1.x-only store", async () => {
    s = await createOpenCodeStore({ v1: true });
    s.v1Session({ id: "ses_live", title: "live", timeUpdated: 1000 });
    s.v1Session({ id: "ses_gone", title: "archived", timeUpdated: 2000, timeArchived: 2500 });
    expect(await ids(s)).toEqual(["ses_live"]);
  });

  it("on a 2.x-only store", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_live", title: "live", timeUpdated: 1000 });
    s.v2Session({ id: "ses_gone", title: "archived", timeUpdated: 2000, timeArchived: 2500 });
    expect(await ids(s)).toEqual(["ses_live"]);
  });

  it("archived in 2.x after migration: the frozen 1.x copy does not come back", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_m", title: "1.x copy", timeUpdated: 1000 });
    s.v2Session({ id: "ses_m", title: "2.x copy", timeUpdated: 2000, timeArchived: 2000 });
    s.v2Session({ id: "ses_live", title: "live", timeUpdated: 500 });
    expect(await ids(s)).toEqual(["ses_live"]);
  });

  it("archived in 1.x after a downgrade: the older 2.x copy does not come back", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_m", title: "1.x copy", timeUpdated: 3000, timeArchived: 3000 });
    s.v2Session({ id: "ses_m", title: "2.x copy", timeUpdated: 2000 });
    expect(await ids(s)).toEqual([]);
  });
});
