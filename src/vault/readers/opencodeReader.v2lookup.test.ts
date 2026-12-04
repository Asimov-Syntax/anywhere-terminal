// Point lookup of an OpenCode session from its serving store
// (read-opencode-v2-sessions 1_5; design.md D1).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { lookupOpenCodeEntry } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

async function lookup(id: string) {
  if (!s) {
    throw new Error("no store");
  }
  return lookupOpenCodeEntry(id, { dataDir: s.dataDir });
}

describe("lookupOpenCodeEntry on a 2.x store", () => {
  it("resolves a 2.x-only session, child sessions included", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({
      id: "ses_root",
      title: "root",
      directory: "/repo",
      model: { id: "claude-opus-5-5", providerID: "anthropic" },
      agent: "build",
      timeUpdated: 1000,
    });
    s.v2Session({
      id: "ses_child",
      title: "review the diff",
      parentId: "ses_root",
      agent: "explore",
      timeUpdated: 900,
    });

    const root = await lookup("ses_root");
    const child = await lookup("ses_child");

    expect(root).toMatchObject({
      status: "found",
      entry: { id: "opencode:ses_root", cwd: "/repo", flags: { model: "anthropic/claude-opus-5-5", agent: "build" } },
    });
    expect(child).toMatchObject({ status: "found", entry: { title: "review the diff", flags: { agent: "explore" } } });
  });

  it("returns the 2.x copy of a migrated session, and the 1.x copy when it is strictly newer", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_same", title: "1.x same", timeUpdated: 1000 });
    s.v2Session({ id: "ses_same", title: "2.x same", timeUpdated: 1000 });
    s.v1Session({ id: "ses_down", title: "1.x newer", timeUpdated: 3000 });
    s.v2Session({ id: "ses_down", title: "2.x older", timeUpdated: 2000 });

    expect(await lookup("ses_same")).toMatchObject({ status: "found", entry: { title: "2.x same" } });
    expect(await lookup("ses_down")).toMatchObject({ status: "found", entry: { title: "1.x newer" } });
  });

  it("resolves a 1.x-only id in a store that has both tables", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_v1", title: "never migrated", timeUpdated: 1000 });

    expect(await lookup("ses_v1")).toMatchObject({ status: "found", entry: { title: "never migrated" } });
  });

  it("reports an id neither store holds as absent", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    expect(await lookup("ses_ghost")).toEqual({ status: "absent" });
  });
});
