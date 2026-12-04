// src/vault/readers/codexReader.drift.test.ts — codex-cli 0.174 store drift:
// paginated rollouts, compressed rollouts, reverted rollouts, thread names,
// attached forks and the narrowed approval/sandbox flag vocabulary.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import * as zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteResult } from "../sqlite";
import {
  classifyCodexRolloutEvents,
  lookupCodexEntry,
  readCodexDetail,
  readCodexMessageRecord,
  readCodexSessions,
  renameCodexThread,
} from "./codexReader";

const here = path.dirname(fileURLToPath(import.meta.url));
const PAGINATED_ID = "0199aaaa-1111-7222-8333-444455556666";
const PAGINATED_FIXTURE = path.join(
  here,
  "..",
  "__fixtures__",
  "codex",
  "paginated",
  `rollout-2026-11-29T14-40-39-${PAGINATED_ID}.jsonl`,
);

const noSqlite = async (): Promise<SqliteResult> => ({ rows: [], status: "no-sqlite3" });

let codexDir: string;

beforeEach(async () => {
  codexDir = await fs.mkdtemp(path.join(os.tmpdir(), "at-codex-drift-"));
});

afterEach(async () => {
  await fs.rm(codexDir, { recursive: true, force: true });
});

function rec(type: string, payload: Record<string, unknown>): Record<string, unknown> {
  return { timestamp: "2026-11-29T07:40:41.000Z", type, payload };
}

function item(itemPayload: Record<string, unknown>): Record<string, unknown> {
  return rec("event_msg", { type: "item_completed", thread_id: "t", turn_id: "turn-1", item: itemPayload });
}

async function fixtureRecords(): Promise<Record<string, unknown>[]> {
  const text = await fs.readFile(PAGINATED_FIXTURE, "utf8");
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

async function sessionDir(...parts: string[]): Promise<string> {
  const dir = path.join(codexDir, "sessions", ...parts);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

function jsonl(records: Record<string, unknown>[]): string {
  return `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;
}

function meta(id: string): Record<string, unknown> {
  return { timestamp: "2026-03-14T04:55:30.000Z", type: "session_meta", payload: { id, cwd: "/w" } };
}

function userMessage(text: string): Record<string, unknown> {
  return rec("event_msg", { type: "user_message", message: text });
}

describe("paginated rollouts: messages arrive as item_completed turn items", () => {
  it("reads user and agent messages, commentary included, and never the response_item copies", async () => {
    const out = classifyCodexRolloutEvents(await fixtureRecords());
    const messages = out.timeline.flatMap((t) => (t.kind === "message" ? [[t.role, t.text]] : []));
    expect(messages).toEqual([
      ["user", "1+1=?"],
      ["assistant", "Checking the arithmetic."],
      ["assistant", "2"],
    ]);
    expect(out.firstPrompt).toBe("1+1=?");
    expect(out.latestMessage).toMatchObject({ role: "assistant", text: "2" });
    expect(out.stats).toMatchObject({ messageCount: 3, toolCount: 1, tokenCount: 22648 });
  });

  it("backfills the turn's model and token usage onto the final answer", async () => {
    const out = classifyCodexRolloutEvents(await fixtureRecords());
    const assistants = out.timeline.filter((t) => t.kind === "message" && t.role === "assistant");
    const final = assistants[assistants.length - 1];
    expect(final).toMatchObject({ model: "gpt-5.5", tokens: { input: 22624, output: 24, contextWindow: 342000 } });
    expect(assistants[0]).not.toHaveProperty("tokens");
  });

  it("joins a UserMessage's text parts and skips its non-text inputs", () => {
    const out = classifyCodexRolloutEvents([
      item({
        type: "UserMessage",
        id: "u",
        content: [
          { type: "local_image", path: "/tmp/shot.png" },
          { type: "text", text: "look at ", text_elements: [] },
          { type: "text", text: "this", text_elements: [] },
        ],
      }),
    ]);
    expect(out.latestMessage).toMatchObject({ role: "user", text: "look at this" });
  });

  it("ignores turn items that carry no message text", () => {
    const out = classifyCodexRolloutEvents([
      item({ type: "AgentMessage", id: "a", content: [], phase: "final_answer" }),
      item({ type: "Reasoning", id: "r", summary_text: [], raw_content: [] }),
    ]);
    expect(out.stats.messageCount).toBe(0);
    expect(out.latestMessage).toBeUndefined();
  });

  it("stamps locators on item messages and resolves each as a Raw record", async () => {
    const dir = await sessionDir("2026", "11", "29");
    await fs.copyFile(PAGINATED_FIXTURE, path.join(dir, path.basename(PAGINATED_FIXTURE)));

    const detail = await readCodexDetail(PAGINATED_ID, { codexDir, readSqliteFn: noSqlite });
    const refs = detail?.timeline.flatMap((t) => (t.kind === "message" && t.msgRef ? [t.msgRef] : []));
    expect(refs).toEqual(["#6", "#9", "#13"]);

    for (const ref of refs ?? []) {
      const res = await readCodexMessageRecord(PAGINATED_ID, ref, { codexDir, readSqliteFn: noSqlite });
      expect(res.ok).toBe(true);
    }
    const tokenLine = await readCodexMessageRecord(PAGINATED_ID, "#14", { codexDir, readSqliteFn: noSqlite });
    expect(tokenLine.ok).toBe(false);
  });
});

describe("launch flags: only values the current CLI accepts", () => {
  async function flagsOf(row: Record<string, unknown>) {
    const { entries } = await readCodexSessions({
      codexDir: "/x/.codex",
      readSqliteFn: async (_db, sql) =>
        sql.includes("thread_spawn_edges")
          ? { status: "query-error", rows: [] }
          : { status: "ok", rows: [{ id: "t1", updated_at_ms: 1, ...row }] },
    });
    return entries[0]?.flags;
  }

  it.each([
    ["untrusted"],
    ["on-failure"],
    ['{"granular":{"sandbox_approval":true,"rules":false}}'],
  ])("drops approval %s, which -a no longer accepts", async (mode) => {
    expect((await flagsOf({ approval_mode: mode }))?.approval).toBeUndefined();
  });

  it.each([["on-request"], ["never"]])("keeps approval %s", async (mode) => {
    expect((await flagsOf({ approval_mode: mode }))?.approval).toBe(mode);
  });

  it("maps a disabled permission profile to danger-full-access", async () => {
    expect((await flagsOf({ sandbox_policy: '{"type":"disabled"}' }))?.sandbox).toBe("danger-full-access");
  });

  it("omits the sandbox flag for an externally sandboxed profile", async () => {
    expect((await flagsOf({ sandbox_policy: '{"type":"external","network":"restricted"}' }))?.sandbox).toBeUndefined();
  });
});

describe("compressed rollouts (.jsonl.zst)", () => {
  const id = "019ceab2-21cf-74d1-865a-c17622800003";
  const records = [meta(id), userMessage("build it"), rec("event_msg", { type: "agent_message", message: "built" })];

  async function writeCompressed(): Promise<string> {
    const dir = await sessionDir("2026", "03", "14");
    const plain = path.join(dir, `rollout-2026-03-14T11-54-28-${id}.jsonl`);
    await fs.writeFile(`${plain}.zst`, zlib.zstdCompressSync(Buffer.from(jsonl(records))));
    return plain;
  }

  function indexedAt(plain: string) {
    return async (_db: string, sql: string): Promise<SqliteResult> =>
      sql.includes(`WHERE id = '${id}'`)
        ? { status: "ok", rows: [{ rollout_path: plain, first_user_message: "index only" }] }
        : { status: "ok", rows: [] };
  }

  it("reads the detail from the .zst sibling of the plain path the index names", async () => {
    const plain = await writeCompressed();
    const detail = await readCodexDetail(id, { codexDir, readSqliteFn: indexedAt(plain) });
    expect(detail?.partial).toBeFalsy();
    expect(detail?.latestMessage).toMatchObject({ role: "assistant", text: "built" });
  });

  it("resolves a Raw record out of a compressed rollout", async () => {
    const plain = await writeCompressed();
    const res = await readCodexMessageRecord(id, "#2", { codexDir, readSqliteFn: indexedAt(plain) });
    expect(res).toEqual({ ok: true, line: JSON.stringify(records[1]) });
    const notMessage = await readCodexMessageRecord(id, "#1", { codexDir, readSqliteFn: indexedAt(plain) });
    expect(notMessage.ok).toBe(false);
  });

  it("refuses an oversized Raw record out of a compressed rollout", async () => {
    const plain = await writeCompressed();
    const res = await readCodexMessageRecord(id, "#2", { codexDir, readSqliteFn: indexedAt(plain) }, 16);
    expect(res).toEqual({ ok: false, reason: "too-large" });
  });

  it("finds a compressed rollout by filename when there is no index", async () => {
    await writeCompressed();
    const found = await lookupCodexEntry(id, { codexDir, readSqliteFn: noSqlite });
    expect(found.status).toBe("found");
    const detail = await readCodexDetail(id, { codexDir, readSqliteFn: noSqlite });
    expect(detail?.firstPrompt).toBe("build it");
  });

  it("lists a compressed rollout in the JSONL fallback", async () => {
    await writeCompressed();
    const { entries, unreadable } = await readCodexSessions({ codexDir, readSqliteFn: noSqlite });
    expect(entries.map((e) => e.sessionId)).toEqual([id]);
    expect(unreadable).toBe(0);
  });

  it("prefers the plain file while both representations exist", async () => {
    const plain = await writeCompressed();
    await fs.writeFile(plain, jsonl([meta(id), userMessage("plain copy")]));
    const detail = await readCodexDetail(id, { codexDir, readSqliteFn: noSqlite });
    expect(detail?.firstPrompt).toBe("plain copy");
    const { entries } = await readCodexSessions({ codexDir, readSqliteFn: noSqlite });
    expect(entries.map((e) => e.sessionPath)).toEqual([plain]);
  });
});

describe("reverted threads: rollout-<ts>-<thread>_<rollout>.jsonl", () => {
  const id = "019ceab2-21cf-74d1-865a-c17622800004";

  async function writeRevertedPair(): Promise<string> {
    const dir = await sessionDir("2026", "03", "14");
    await fs.writeFile(
      path.join(dir, `rollout-2026-03-14T11-54-28-${id}.jsonl`),
      jsonl([meta(id), userMessage("original")]),
    );
    const reverted = path.join(dir, `rollout-2026-03-14T12-00-00-${id}_019ceab2-9999-74d1-865a-c17622800005.jsonl`);
    await fs.writeFile(reverted, jsonl([meta(id), userMessage("reverted")]));
    return reverted;
  }

  it("locates the newest rollout of a reverted thread by filename", async () => {
    await writeRevertedPair();
    const detail = await readCodexDetail(id, { codexDir, readSqliteFn: noSqlite });
    expect(detail?.firstPrompt).toBe("reverted");
  });

  it("lists a reverted thread once in the JSONL fallback", async () => {
    const reverted = await writeRevertedPair();
    const { entries } = await readCodexSessions({ codexDir, readSqliteFn: noSqlite });
    expect(entries.map((e) => [e.sessionId, e.sessionPath])).toEqual([[id, reverted]]);
  });
});

// A real engine over real schemas, so a column an older store lacks fails the
// way it does in the field rather than the way a stub imagines.
const SCHEMA_PRE_NAME = `CREATE TABLE threads(
  id TEXT PRIMARY KEY, rollout_path TEXT, cwd TEXT, title TEXT, model TEXT, git_branch TEXT,
  approval_mode TEXT, sandbox_policy TEXT, reasoning_effort TEXT, first_user_message TEXT,
  updated_at_ms INTEGER, created_at_ms INTEGER, archived INTEGER NOT NULL DEFAULT 0, source TEXT)`;
const ADD_NAME = [
  "ALTER TABLE threads ADD COLUMN history_mode TEXT NOT NULL DEFAULT 'legacy'",
  "ALTER TABLE threads ADD COLUMN name TEXT",
];
const ADD_ATTACHED = ["ALTER TABLE threads ADD COLUMN attached_thread_parent_id TEXT"];

type Schema = "pre-name" | "named" | "current";

function createStore(schema: Schema, rows: Record<string, unknown>[]): string {
  const dbFile = path.join(codexDir, "state_5.sqlite");
  const db = new DatabaseSync(dbFile);
  try {
    db.exec(SCHEMA_PRE_NAME);
    for (const sql of [...(schema === "pre-name" ? [] : ADD_NAME), ...(schema === "current" ? ADD_ATTACHED : [])]) {
      db.exec(sql);
    }
    for (const row of rows) {
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO threads (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(
        ...(Object.values(row) as (string | number | null)[]),
      );
    }
  } finally {
    db.close();
  }
  return dbFile;
}

async function readStore(dbFile: string, sql: string): Promise<SqliteResult> {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    return { status: "ok", rows: db.prepare(sql).all() as Record<string, unknown>[] };
  } catch (err) {
    return { status: "query-error", rows: [], error: String(err) };
  } finally {
    db.close();
  }
}

function storeRow(row: Record<string, unknown>): Record<string, unknown> {
  return { cwd: "/w", updated_at_ms: 1000, ...row };
}

describe("thread names (threads.name, migration 0041)", () => {
  it("shows a paginated thread's name, and a legacy thread's title", async () => {
    const dbFile = createStore("current", [
      storeRow({ id: "p1", history_mode: "paginated", name: "Chosen name", title: "derived title", updated_at_ms: 3 }),
      storeRow({ id: "p2", history_mode: "paginated", name: null, title: "only a title", updated_at_ms: 2 }),
      storeRow({ id: "l1", history_mode: "legacy", name: "stale name", title: "legacy title", updated_at_ms: 1 }),
    ]);
    const { entries } = await readCodexSessions({ codexDir, readSqliteFn: (_db, sql) => readStore(dbFile, sql) });
    expect(entries.map((e) => [e.sessionId, e.title])).toEqual([
      ["p1", "Chosen name"],
      ["p2", "only a title"],
      ["l1", "legacy title"],
    ]);
  });

  it("names a single-entry lookup the same way", async () => {
    const dbFile = createStore("current", [
      storeRow({ id: "p1", history_mode: "paginated", name: "Chosen name", title: "derived title" }),
    ]);
    const found = await lookupCodexEntry("p1", { codexDir, readSqliteFn: (_db, sql) => readStore(dbFile, sql) });
    expect(found.status === "found" && found.entry.title).toBe("Chosen name");
  });

  it("still reads a store that predates names", async () => {
    const dbFile = createStore("pre-name", [storeRow({ id: "old", title: "old title" })]);
    const readSqliteFn = (_db: string, sql: string) => readStore(dbFile, sql);
    const { entries, unreadable } = await readCodexSessions({ codexDir, readSqliteFn });
    expect(entries.map((e) => e.title)).toEqual(["old title"]);
    expect(unreadable).toBe(0);
    const found = await lookupCodexEntry("old", { codexDir, readSqliteFn });
    expect(found.status === "found" && found.entry.title).toBe("old title");
  });
});

describe("attached forks (threads.attached_thread_parent_id, migration 0062)", () => {
  it("hides attached threads, as codex's own list does", async () => {
    const dbFile = createStore("current", [
      storeRow({ id: "root", title: "root", updated_at_ms: 2 }),
      storeRow({ id: "side", title: "attached side chat", attached_thread_parent_id: "root", updated_at_ms: 3 }),
    ]);
    const { entries } = await readCodexSessions({ codexDir, readSqliteFn: (_db, sql) => readStore(dbFile, sql) });
    expect(entries.map((e) => e.sessionId)).toEqual(["root"]);
  });

  it("still lists a named store that predates attached threads", async () => {
    const dbFile = createStore("named", [
      storeRow({ id: "p1", history_mode: "paginated", name: "Chosen name", title: "derived" }),
    ]);
    const { entries } = await readCodexSessions({ codexDir, readSqliteFn: (_db, sql) => readStore(dbFile, sql) });
    expect(entries.map((e) => e.title)).toEqual(["Chosen name"]);
  });
});

describe("renameCodexThread: the column the thread's history mode displays", () => {
  function readBack(dbFile: string, id: string): Record<string, unknown> {
    const db = new DatabaseSync(dbFile, { readOnly: true });
    try {
      return db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as Record<string, unknown>;
    } finally {
      db.close();
    }
  }

  it("writes name for a paginated thread and leaves its derived title", async () => {
    const dbFile = createStore("current", [
      storeRow({ id: "p1", history_mode: "paginated", name: null, title: "derived" }),
    ]);
    expect(await renameCodexThread("p1", "Renamed", { codexDir })).toBe(true);
    expect(readBack(dbFile, "p1")).toMatchObject({ name: "Renamed", title: "derived" });
  });

  it("writes title for a legacy thread", async () => {
    const dbFile = createStore("current", [storeRow({ id: "l1", history_mode: "legacy", name: null, title: "old" })]);
    expect(await renameCodexThread("l1", "Renamed", { codexDir })).toBe(true);
    expect(readBack(dbFile, "l1")).toMatchObject({ name: null, title: "Renamed" });
  });

  it("writes title on a store that predates names", async () => {
    const dbFile = createStore("pre-name", [storeRow({ id: "old", title: "old" })]);
    expect(await renameCodexThread("old", "Renamed", { codexDir })).toBe(true);
    expect(readBack(dbFile, "old")).toMatchObject({ title: "Renamed" });
  });

  it("never renames an archived thread", async () => {
    const dbFile = createStore("current", [
      storeRow({ id: "a1", history_mode: "paginated", name: "kept", title: "t", archived: 1 }),
    ]);
    expect(await renameCodexThread("a1", "Renamed", { codexDir })).toBe(false);
    expect(readBack(dbFile, "a1")).toMatchObject({ name: "kept" });
  });
});
