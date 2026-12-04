// 2.x subagent children embedded in the parent's detail
// (read-opencode-v2-sessions 2_3; design.md D2, D3).

import { afterEach, describe, expect, it } from "vitest";
import { createOpenCodeStore, type OpenCodeStoreFixture } from "./__fixtures__/opencodeV2Store";
import { readOpenCodeDetail } from "./opencodeReader";

let s: OpenCodeStoreFixture | undefined;
afterEach(async () => {
  await s?.dispose();
  s = undefined;
});

function delegate(store: OpenCodeStoreFixture, ordinal: number, agent: string, description: string) {
  store.v2Part({
    messageId: "m2",
    sessionId: "ses_p",
    ordinal,
    type: "tool",
    timeCreated: 30 + ordinal,
    data: {
      type: "tool",
      id: `call_${ordinal}`,
      name: "subagent",
      state: { status: "completed", input: { agent, description, prompt: `Please: ${description}` } },
      time: { created: 30 + ordinal },
    },
  });
}

describe("readOpenCodeDetail embeds 2.x children", () => {
  it("shows direct children as subagent stubs matched to their subagent calls", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_p", title: "parent", timeCreated: 1, timeUpdated: 100 });
    s.v2Message({ id: "m1", sessionId: "ses_p", type: "user", seq: 1, timeCreated: 10, data: { text: "go" } });
    s.v2Message({
      id: "m2",
      sessionId: "ses_p",
      type: "assistant",
      seq: 2,
      timeCreated: 20,
      data: { agent: "build", model: { id: "m", providerID: "p" }, content: [] },
    });
    delegate(s, 0, "explore", "Find the parser");
    delegate(s, 1, "review", "Review the diff");
    delegate(s, 2, "explore", "Never started a child");
    s.v2Session({
      id: "ses_c1",
      title: "Find the parser",
      parentId: "ses_p",
      agent: "explore",
      timeCreated: 31,
      timeUpdated: 40,
    });
    s.v2Message({
      id: "c1m1",
      sessionId: "ses_c1",
      type: "user",
      seq: 1,
      timeCreated: 31,
      data: { text: "Please: Find the parser" },
    });
    s.v2Session({
      id: "ses_c2",
      title: "Review the diff",
      parentId: "ses_p",
      agent: "review",
      timeCreated: 32,
      timeUpdated: 41,
    });
    s.v2Session({ id: "ses_other", title: "elsewhere", parentId: "ses_x", timeCreated: 33, timeUpdated: 42 });

    const detail = await readOpenCodeDetail("ses_p", { dataDir: s.dataDir });

    const stubs = detail?.timeline.filter((i) => i.kind === "subagentSession") ?? [];
    expect(stubs).toEqual([
      expect.objectContaining({
        entryId: "opencode:ses_c1",
        title: "Find the parser",
        agent: "explore",
        firstMessage: "Please: Find the parser",
      }),
      expect.objectContaining({ entryId: "opencode:ses_c2", title: "Review the diff", agent: "review" }),
    ]);
    const steps = detail?.timeline.filter((i) => i.kind === "subagent") ?? [];
    expect(steps).toEqual([expect.objectContaining({ name: "explore", prompt: "Please: Never started a child" })]);
    expect(detail?.stats.subagentCount).toBe(3);
    expect(detail?.partial).toBeFalsy();
  });

  it("does not hand an unmatched call a same-agent child with another title (review F005)", async () => {
    s = await createOpenCodeStore({ v2: true });
    s.v2Session({ id: "ses_p", title: "parent", timeCreated: 1, timeUpdated: 100 });
    s.v2Message({ id: "m1", sessionId: "ses_p", type: "user", seq: 1, timeCreated: 10, data: { text: "go" } });
    s.v2Message({
      id: "m2",
      sessionId: "ses_p",
      type: "assistant",
      seq: 2,
      timeCreated: 20,
      data: { agent: "build", model: { id: "m", providerID: "p" }, content: [] },
    });
    delegate(s, 0, "explore", "No child");
    s.v2Session({
      id: "ses_other",
      title: "Different child",
      parentId: "ses_p",
      agent: "explore",
      timeCreated: 31,
      timeUpdated: 40,
    });

    const detail = await readOpenCodeDetail("ses_p", { dataDir: s.dataDir });

    expect(detail?.timeline.filter((i) => i.kind === "subagent")).toEqual([
      expect.objectContaining({ name: "explore", prompt: "Please: No child" }),
    ]);
    expect(detail?.timeline.filter((i) => i.kind === "subagentSession")).toEqual([
      expect.objectContaining({ entryId: "opencode:ses_other", title: "Different child" }),
    ]);
    expect(detail?.stats.subagentCount).toBe(2);
  });

  it("shows each child from the store that serves it (review F006)", async () => {
    s = await createOpenCodeStore({ v1: true, v2: true });
    s.v2Session({ id: "ses_p", title: "parent", timeCreated: 1, timeUpdated: 100 });
    s.v2Message({ id: "m1", sessionId: "ses_p", type: "user", seq: 1, timeCreated: 10, data: { text: "go" } });
    s.v2Session({ id: "ses_c", title: "stale 2.x child", parentId: "ses_p", timeCreated: 20, timeUpdated: 30 });
    s.v1Session({ id: "ses_c", title: "new 1.x child", parentId: "ses_p", timeCreated: 20, timeUpdated: 50 });
    s.v1Session({ id: "ses_d", title: "migrated child", parentId: "ses_p", timeCreated: 21, timeUpdated: 30 });
    s.v2Session({ id: "ses_d", title: "migrated child", parentId: "ses_p", timeCreated: 21, timeUpdated: 30 });

    const detail = await readOpenCodeDetail("ses_p", { dataDir: s.dataDir });

    expect(
      detail?.timeline.filter((i) => i.kind === "subagentSession").map((i) => i.kind === "subagentSession" && i.title),
    ).toEqual(["new 1.x child", "migrated child"]);
  });
});
