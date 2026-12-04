// A 2.x assistant message with no part rows keeps its content inline
// (read-opencode-v2-sessions 2_2; design.md D3).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeDetail } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

describe("readOpenCodeDetail with inline 2.x assistant content", () => {
  it("previews inline text and tools when the message has no part rows", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_l", title: "legacy", timeUpdated: 100 });
    s.v2Message({ id: "m1", sessionId: "ses_l", type: "user", seq: 1, timeCreated: 10, data: { text: "list files" } });
    s.v2Message({
      id: "m2",
      sessionId: "ses_l",
      type: "assistant",
      seq: 2,
      timeCreated: 20,
      data: {
        agent: "build",
        model: { id: "m", providerID: "p" },
        content: [
          {
            type: "tool",
            id: "call_1",
            name: "glob",
            state: {
              status: "completed",
              input: { pattern: "src/**/*.ts" },
              content: [{ type: "text", text: "a.ts" }],
            },
            time: { created: 21 },
          },
          { type: "text", text: "Found one file." },
        ],
      },
    });

    const detail = await readOpenCodeDetail("ses_l", { dataDir: s.dataDir });

    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "Found one file." });
    expect(detail?.timeline).toContainEqual(
      expect.objectContaining({ kind: "tool", tool: "Glob", detail: "src/**/*.ts" }),
    );
  });

  it("reads stored parts first, then inline content appended after them", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_p", title: "parts", timeUpdated: 100 });
    s.v2Message({ id: "m1", sessionId: "ses_p", type: "user", seq: 1, timeCreated: 10, data: { text: "hi" } });
    s.v2Message({
      id: "m2",
      sessionId: "ses_p",
      type: "assistant",
      seq: 2,
      timeCreated: 20,
      data: { agent: "build", model: { id: "m", providerID: "p" }, content: [{ type: "text", text: "inline tail" }] },
    });
    s.v2Part({
      messageId: "m2",
      sessionId: "ses_p",
      ordinal: 0,
      type: "text",
      timeCreated: 21,
      data: { type: "text", text: "from parts" },
    });

    const detail = await readOpenCodeDetail("ses_p", { dataDir: s.dataDir });

    // Upstream reads a mixed row the same way (opencode a0a2acde0 session/history.ts:90-123).
    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "from parts inline tail" });
  });

  it("keeps ordinal order when a carried part is timestamped before its predecessor (review round 2, F004)", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_c", title: "carried", timeUpdated: 100 });
    s.v2Message({ id: "m1", sessionId: "ses_c", type: "user", seq: 1, timeCreated: 10, data: { text: "hi" } });
    s.v2Message({
      id: "m2",
      sessionId: "ses_c",
      type: "assistant",
      seq: 2,
      timeCreated: 20,
      data: { agent: "build", model: { id: "m", providerID: "p" }, content: [] },
    });
    s.v2Part({
      messageId: "m2",
      sessionId: "ses_c",
      ordinal: 0,
      type: "text",
      timeCreated: 30,
      data: { type: "text", text: "stored head" },
    });
    // Carried from inline content after a re-upgrade: a later ordinal at the message's older time.
    s.v2Part({
      messageId: "m2",
      sessionId: "ses_c",
      ordinal: 1,
      type: "text",
      timeCreated: 20,
      data: { type: "text", text: "carried tail" },
    });

    const detail = await readOpenCodeDetail("ses_c", { dataDir: s.dataDir });

    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "stored head carried tail" });
  });
});
