// Detail of an OpenCode session the 2.x store serves (read-opencode-v2-sessions 2_1;
// design.md D3; specs/vault-session-preview "OpenCode 2 session detail").

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeDetail } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

const MODEL = { id: "claude-opus-5-5", providerID: "anthropic" };
const TOKENS = { input: 100, output: 20, reasoning: 5, cache: { read: 1000, write: 10 } };

function conversation(store: OpenCodeStoreFixture, id: string) {
  store.v2Message({ id: `${id}_m0`, sessionId: id, type: "system", seq: 0, timeCreated: 10, data: { text: "sys" } });
  store.v2Message({
    id: `${id}_m1`,
    sessionId: id,
    type: "user",
    seq: 1,
    timeCreated: 20,
    data: { text: "build the parser" },
  });
  store.v2Message({
    id: `${id}_m2`,
    sessionId: id,
    type: "assistant",
    seq: 2,
    timeCreated: 30,
    data: { agent: "build", model: MODEL, content: [], tokens: TOKENS },
  });
  const tool = (name: string, input: Record<string, unknown>) => ({
    type: "tool",
    id: `call_${name}`,
    name,
    state: { status: "completed", input, content: [{ type: "text", text: "ok" }] },
    time: { created: 31 },
  });
  store.v2Part({
    messageId: `${id}_m2`,
    sessionId: id,
    ordinal: 0,
    type: "reasoning",
    timeCreated: 31,
    data: { type: "reasoning", text: "plan the grammar" },
  });
  store.v2Part({
    messageId: `${id}_m2`,
    sessionId: id,
    ordinal: 1,
    type: "tool",
    timeCreated: 32,
    data: tool("read", { path: "src/parser.ts" }),
  });
  store.v2Part({
    messageId: `${id}_m2`,
    sessionId: id,
    ordinal: 2,
    type: "tool",
    timeCreated: 33,
    data: tool("shell", { command: "pnpm test" }),
  });
  store.v2Part({
    messageId: `${id}_m2`,
    sessionId: id,
    ordinal: 3,
    type: "text",
    timeCreated: 34,
    data: { type: "text", text: "Parser built." },
  });
  store.v2Message({
    id: `${id}_m3`,
    sessionId: id,
    type: "compaction",
    seq: 3,
    timeCreated: 40,
    data: { status: "completed", reason: "auto", summary: "a summary that is not a turn" },
  });
  store.v2Message({ id: `${id}_m4`, sessionId: id, type: "user", seq: 4, timeCreated: 50, data: { text: "thanks" } });
  store.v2Message({
    id: `${id}_m5`,
    sessionId: id,
    type: "assistant",
    seq: 5,
    timeCreated: 60,
    data: { agent: "build", model: MODEL, content: [], tokens: TOKENS },
  });
  store.v2Part({
    messageId: `${id}_m5`,
    sessionId: id,
    ordinal: 0,
    type: "text",
    timeCreated: 61,
    data: { type: "text", text: "You're welcome." },
  });
  store.v2Message({ id: `${id}_m6`, sessionId: id, type: "idle", seq: 6, timeCreated: 70, data: {} });
}

describe("readOpenCodeDetail on a 2.x-served session", () => {
  it("reads messages in seq order and assistant content from part rows", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_a", title: "parser", timeUpdated: 100 });
    conversation(s, "ses_a");

    const detail = await readOpenCodeDetail("ses_a", { dataDir: s.dataDir });

    expect(detail).not.toBeNull();
    expect(detail?.entryId).toBe("opencode:ses_a");
    expect(detail?.firstPrompt).toBe("build the parser");
    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "You're welcome." });
    expect(detail?.stats).toMatchObject({ messageCount: 4, toolCount: 2, tokenCount: 2 * 1135 });
    // As on 1.x, an assistant message sits at its own timestamp, ahead of its tool steps.
    expect(detail?.timeline.map((item) => item.kind)).toEqual([
      "message",
      "message",
      "thinking",
      "tool",
      "tool",
      "message",
      "message",
    ]);
    expect(detail?.timeline).toContainEqual(
      expect.objectContaining({ kind: "tool", tool: "Read", detail: "src/parser.ts" }),
    );
    expect(detail?.timeline).toContainEqual(
      expect.objectContaining({ kind: "tool", tool: "Shell", detail: "pnpm test" }),
    );
    expect(detail?.timeline).toContainEqual(
      expect.objectContaining({
        kind: "message",
        role: "assistant",
        text: "Parser built.",
        model: "anthropic/claude-opus-5-5",
        msgRef: "ses_a_m2",
        tokens: { input: 1110, output: 25 },
      }),
    );
    expect(JSON.stringify(detail)).not.toContain("a summary that is not a turn");
  });

  it("reads the 2.x rows of a migrated session, not its frozen 1.x rows", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_m", title: "parser", timeUpdated: 100 });
    s.v1Message({ id: "msg_old", sessionId: "ses_m", timeCreated: 5, data: { role: "user" } });
    s.v1Part({
      id: "prt_old",
      messageId: "msg_old",
      sessionId: "ses_m",
      timeCreated: 5,
      data: { type: "text", text: "frozen 1.x prompt" },
    });
    s.v2Session({ id: "ses_m", title: "parser", timeUpdated: 100 });
    conversation(s, "ses_m");

    const detail = await readOpenCodeDetail("ses_m", { dataDir: s.dataDir });

    expect(detail?.firstPrompt).toBe("build the parser");
    expect(JSON.stringify(detail)).not.toContain("frozen 1.x prompt");
  });

  it("reads the 1.x rows when the 1.x copy is strictly newer", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v1Session({ id: "ses_d", title: "parser", timeUpdated: 300 });
    s.v1Message({ id: "msg_new", sessionId: "ses_d", timeCreated: 5, data: { role: "user" } });
    s.v1Part({
      id: "prt_new",
      messageId: "msg_new",
      sessionId: "ses_d",
      timeCreated: 5,
      data: { type: "text", text: "used again on 1.x" },
    });
    s.v2Session({ id: "ses_d", title: "parser", timeUpdated: 200 });
    conversation(s, "ses_d");

    const detail = await readOpenCodeDetail("ses_d", { dataDir: s.dataDir });

    expect(detail?.firstPrompt).toBe("used again on 1.x");
  });

  it("returns null for an id no store holds", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    expect(await readOpenCodeDetail("ses_ghost", { dataDir: s.dataDir })).toBeNull();
  });
});
