// An over-window 2.x detail keeps head and tail and reports partial
// (read-opencode-v2-sessions 2_4; design.md D3).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeDetail } from "./opencodeReader";

// Mirrors DETAIL_MESSAGE_HEAD + DETAIL_MESSAGE_TAIL and CHILD_LIMIT in opencodeReader.ts.
const MESSAGE_WINDOWS = 100 + 2000;
const CHILD_LIMIT = 100;

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

function userTurns(store: OpenCodeStoreFixture, sessionId: string, count: number, firstSeq = 1) {
  store.exec("BEGIN");
  for (let i = 0; i < count; i++) {
    const seq = firstSeq + i * 2;
    store.v2Message({
      id: `${sessionId}_u${String(i).padStart(5, "0")}`,
      sessionId,
      type: "user",
      seq,
      timeCreated: seq,
      // Only the ends carry text, as in the 1.x long-session test: the timeline's own
      // bound then keeps both, so the gap between the windows is visible.
      data: { text: i === 0 ? "the first prompt" : i === count - 1 ? "the last prompt" : "" },
    });
  }
  store.exec("COMMIT");
}

describe("readOpenCodeDetail bounds a long 2.x session", () => {
  it("keeps head and tail of an over-window session and marks it partial", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_long", title: "long", timeUpdated: 1 });
    userTurns(s, "ses_long", MESSAGE_WINDOWS + 1);

    const detail = await readOpenCodeDetail("ses_long", { dataDir: s.dataDir });

    expect(detail?.firstPrompt).toBe("the first prompt");
    expect(detail?.latestMessage).toMatchObject({ role: "user", text: "the last prompt" });
    expect(detail?.partial).toBe(true);
    expect(detail?.timeline.some((item) => item.kind === "gap")).toBe(true);
  });

  it("orders part windows by message seq, not by forked message ids (review F007)", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_f", title: "forked", timeUpdated: 1 });
    s.exec("BEGIN");
    // A fork names messages `<id>_<seq>` unpadded, so _10 and _11 sort before _2.
    for (let seq = 1; seq <= 11; seq++) {
      const id = `msg_fork_${seq}`;
      s.v2Message({ id, sessionId: "ses_f", type: "assistant", seq, data: { agent: "build", content: [] } });
      for (let ordinal = 0; ordinal < 500; ordinal++) {
        const text = ordinal === 499 ? `reply ${seq}` : "";
        s.v2Part({
          messageId: id,
          sessionId: "ses_f",
          ordinal,
          type: "text",
          timeCreated: seq,
          data: { type: "text", text },
        });
      }
    }
    s.exec("COMMIT");

    const detail = await readOpenCodeDetail("ses_f", { dataDir: s.dataDir });

    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "reply 11" });
    expect(detail?.partial).toBe(true);
  });

  it("does not count non-turn markers against the windows", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_full", title: "full", timeUpdated: 1 });
    userTurns(s, "ses_full", MESSAGE_WINDOWS);
    s.exec("BEGIN");
    for (let i = 0; i < 50; i++) {
      s.v2Message({ id: `ses_full_idle${i}`, sessionId: "ses_full", type: "idle", seq: 2 * i + 2, data: {} });
    }
    s.exec("COMMIT");

    const detail = await readOpenCodeDetail("ses_full", { dataDir: s.dataDir });

    expect(detail?.firstPrompt).toBe("the first prompt");
    expect(detail?.partial).toBeFalsy();
  });

  it("marks partial when the session has more children than the child bound", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_p", title: "parent", timeUpdated: 1 });
    userTurns(s, "ses_p", 1);
    s.exec("BEGIN");
    for (let i = 0; i <= CHILD_LIMIT; i++) {
      s.v2Session({
        id: `ses_c${i}`,
        title: `child ${i}`,
        parentId: "ses_p",
        timeCreated: 10 + i,
        timeUpdated: 10 + i,
      });
    }
    s.exec("COMMIT");

    const detail = await readOpenCodeDetail("ses_p", { dataDir: s.dataDir });

    expect(detail?.partial).toBe(true);
    expect(detail?.stats.subagentCount).toBe(CHILD_LIMIT + 1);
  });
});
