// A 2.x message ref opens that message's full record
// (read-opencode-v2-sessions 2_5; design.md D3).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeMessageRecord } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

function assistantWithParts(store: OpenCodeStoreFixture, sessionId: string) {
  store.v2Message({
    id: "msg_a",
    sessionId,
    type: "assistant",
    seq: 2,
    timeCreated: 20,
    data: { agent: "build", model: { id: "m", providerID: "p" }, content: [] },
  });
  store.v2Part({
    messageId: "msg_a",
    sessionId,
    ordinal: 1,
    type: "text",
    timeCreated: 22,
    data: { type: "text", text: "second" },
  });
  store.v2Part({
    messageId: "msg_a",
    sessionId,
    ordinal: 0,
    type: "reasoning",
    timeCreated: 21,
    data: { type: "reasoning", text: "first" },
  });
}

describe("readOpenCodeMessageRecord on a 2.x-served session", () => {
  it("returns the session_message row and its session_part rows in ordinal order", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_a", title: "t", timeUpdated: 100 });
    assistantWithParts(s, "ses_a");

    const res = await readOpenCodeMessageRecord("ses_a", "msg_a", { dataDir: s.dataDir });

    expect(res.ok).toBe(true);
    const record = res.ok ? JSON.parse(res.line) : undefined;
    // Row payloads stay the stored JSON text, as in a 1.x record.
    expect(record.message).toMatchObject({ id: "msg_a", type: "assistant", seq: 2 });
    expect(JSON.parse(record.message.data).agent).toBe("build");
    expect(record.parts.map((p: { ordinal: number; data: string }) => [p.ordinal, JSON.parse(p.data).text])).toEqual([
      [0, "first"],
      [1, "second"],
    ]);
  });

  it("reads the 2.x copy of a migrated message, not the frozen 1.x row", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_m", title: "t", timeUpdated: 100 });
    s.v1Message({ id: "msg_a", sessionId: "ses_m", timeCreated: 20, data: { role: "assistant", frozen: true } });
    s.v2Session({ id: "ses_m", title: "t", timeUpdated: 100 });
    assistantWithParts(s, "ses_m");

    const res = await readOpenCodeMessageRecord("ses_m", "msg_a", { dataDir: s.dataDir });

    expect(res.ok && JSON.parse(res.line).message.type).toBe("assistant");
    expect(res.ok && res.line).not.toContain("frozen");
  });

  it("reports not-found for a message of another session", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_a", title: "t", timeUpdated: 100 });
    s.v2Session({ id: "ses_b", title: "t", timeUpdated: 100 });
    assistantWithParts(s, "ses_a");

    expect(await readOpenCodeMessageRecord("ses_b", "msg_a", { dataDir: s.dataDir })).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});
