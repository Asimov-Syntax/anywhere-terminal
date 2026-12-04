// src/vault/readers/codexReader.nozstd.test.ts — a runtime without zstd (an
// Electron whose Node predates zlib's zstd) degrades a compressed rollout to the
// index-only detail instead of throwing.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SqliteResult } from "../sqlite";
import { lookupCodexEntry, readCodexDetail, readCodexMessageRecord, readCodexSessions } from "./codexReader";

vi.mock("node:zlib", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:zlib")>();
  return { ...actual, createZstdDecompress: undefined };
});

const id = "019ceab2-21cf-74d1-865a-c17622800006";
let codexDir: string;
let plain: string;

beforeEach(async () => {
  codexDir = await fs.mkdtemp(path.join(os.tmpdir(), "at-codex-nozstd-"));
  const dir = path.join(codexDir, "sessions", "2026", "03", "14");
  await fs.mkdir(dir, { recursive: true });
  plain = path.join(dir, `rollout-2026-03-14T11-54-28-${id}.jsonl`);
  const { zstdCompressSync } = await vi.importActual<typeof import("node:zlib")>("node:zlib");
  const text = `${JSON.stringify({ type: "session_meta", payload: { id } })}\n${JSON.stringify({
    type: "event_msg",
    payload: { type: "user_message", message: "compressed prompt" },
  })}\n`;
  await fs.writeFile(`${plain}.zst`, zstdCompressSync(Buffer.from(text)));
});

afterEach(async () => {
  await fs.rm(codexDir, { recursive: true, force: true });
});

describe("compressed rollouts without zstd", () => {
  const indexed = async (_db: string, sql: string): Promise<SqliteResult> =>
    sql.includes(`WHERE id = '${id}'`)
      ? { status: "ok", rows: [{ rollout_path: plain, first_user_message: "index prompt" }] }
      : { status: "ok", rows: [] };

  it("falls back to the index-only detail", async () => {
    const detail = await readCodexDetail(id, { codexDir, readSqliteFn: indexed });
    expect(detail?.partial).toBe(true);
    expect(detail?.firstPrompt).toBe("index prompt");
  });

  it("answers a Raw request as not-found", async () => {
    expect(await readCodexMessageRecord(id, "#2", { codexDir, readSqliteFn: indexed })).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("does not offer the unreadable rollout from the index-less paths", async () => {
    const noSqlite = async (): Promise<SqliteResult> => ({ rows: [], status: "no-sqlite3" });
    expect((await readCodexSessions({ codexDir, readSqliteFn: noSqlite })).entries).toEqual([]);
    expect((await lookupCodexEntry(id, { codexDir, readSqliteFn: noSqlite })).status).toBe("absent");
  });
});
