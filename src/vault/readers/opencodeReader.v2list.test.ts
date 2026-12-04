// Listing an OpenCode 2.x store (read-opencode-v2-sessions 1_1; design.md D2).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeSessions } from "./opencodeReader";

const stores: OpenCodeStoreFixture[] = [];
async function store(tables: { v1?: boolean; v2?: boolean }) {
  const s = await createOpenCodeStore(tables);
  stores.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(stores.splice(0).map((s) => s.dispose()));
});

async function list(s: OpenCodeStoreFixture) {
  return readOpenCodeSessions({ dataDir: s.dataDir });
}

describe("readOpenCodeSessions on a 2.x store", () => {
  it("lists root sessions of a store with no 1.x session table, newest first", async () => {
    const s = await store({ v2: true });
    s.v2Session({
      id: "ses_a",
      title: "fix the parser",
      directory: "/repo/a",
      agent: "build",
      model: { id: "claude-opus-5-5", providerID: "anthropic", variant: "high" },
      timeUpdated: 1000,
    });
    s.v2Session({ id: "ses_b", title: "newer", directory: "/repo/b", timeUpdated: 3000 });
    s.v2Session({ id: "ses_child", title: "review", parentId: "ses_a", agent: "explore", timeUpdated: 5000 });

    const { entries, unreadable } = await list(s);

    expect(unreadable).toBe(0);
    expect(entries.map((e) => e.sessionId)).toEqual(["ses_b", "ses_a"]);
    expect(entries[1]).toMatchObject({
      id: "opencode:ses_a",
      agent: "opencode",
      title: "fix the parser",
      cwd: "/repo/a",
      modified: 1000,
      flags: { model: "anthropic/claude-opus-5-5", agent: "build" },
    });
  });

  it("falls back to the first user message when the title is null or OpenCode's placeholder", async () => {
    const s = await store({ v2: true });
    s.v2Session({ id: "ses_null", title: null, timeUpdated: 2000 });
    s.v2Session({ id: "ses_placeholder", title: "New session - 2026-12-04T10:00:00.000Z", timeUpdated: 1000 });
    for (const id of ["ses_null", "ses_placeholder"]) {
      s.v2Message({ id: `${id}_m0`, sessionId: id, type: "system", seq: 0, data: { text: "system prompt" } });
      s.v2Message({ id: `${id}_m1`, sessionId: id, type: "user", seq: 1, data: { text: `first prompt of ${id}` } });
      s.v2Message({ id: `${id}_m2`, sessionId: id, type: "user", seq: 2, data: { text: "second prompt" } });
    }

    const { entries } = await list(s);

    expect(entries.map((e) => e.title)).toEqual(["first prompt of ses_null", "first prompt of ses_placeholder"]);
  });

  it("takes model and agent from the latest assistant message when the session columns are empty", async () => {
    const s = await store({ v2: true });
    s.v2Session({ id: "ses_a", title: "t", timeUpdated: 1000 });
    s.v2Message({
      id: "m1",
      sessionId: "ses_a",
      type: "assistant",
      seq: 1,
      data: { agent: "plan", model: { id: "gpt-old", providerID: "openai" }, content: [] },
    });
    s.v2Message({
      id: "m2",
      sessionId: "ses_a",
      type: "assistant",
      seq: 2,
      data: { agent: "build", model: { id: "claude-sonnet-5-5", providerID: "anthropic" }, content: [] },
    });

    const { entries } = await list(s);

    expect(entries[0].flags).toEqual({ model: "anthropic/claude-sonnet-5-5", agent: "build" });
  });

  it("lists 1.x and 2.x sessions together, newest first", async () => {
    const s = await store({ v1: true, v2: true });
    s.v1Session({ id: "ses_old", title: "from 1.x", directory: "/v1", timeUpdated: 2000 });
    s.v1Message({
      id: "msg_1",
      sessionId: "ses_old",
      timeCreated: 1,
      data: { role: "assistant", providerID: "anthropic", modelID: "claude-opus-4-7", agent: "build" },
    });
    s.v2Session({ id: "ses_new", title: "from 2.x", directory: "/v2", timeUpdated: 3000 });
    s.v2Session({ id: "ses_older", title: "older 2.x", directory: "/v2", timeUpdated: 1000 });

    const { entries } = await list(s);

    expect(entries.map((e) => [e.sessionId, e.title])).toEqual([
      ["ses_new", "from 2.x"],
      ["ses_old", "from 1.x"],
      ["ses_older", "older 2.x"],
    ]);
    expect(entries[1].flags).toEqual({ model: "anthropic/claude-opus-4-7", agent: "build" });
  });

  it("still lists a 1.x-only store", async () => {
    const s = await store({ v1: true });
    s.v1Session({ id: "ses_old", title: "from 1.x", timeUpdated: 2000 });
    s.v1Session({ id: "ses_kid", title: "child", parentId: "ses_old", timeUpdated: 3000 });

    const { entries } = await list(s);

    expect(entries.map((e) => e.sessionId)).toEqual(["ses_old"]);
  });
});
