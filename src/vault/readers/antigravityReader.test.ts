// src/vault/readers/antigravityReader.test.ts — Unit tests for the Antigravity vault reader.

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SqliteResult, SqliteSnapshot, withSqliteSnapshot } from "../sqlite";
import {
  antigravityStoreDirs,
  classifyAntigravityRecords,
  cleanAntigravityUserText,
  lookupAntigravityEntry,
  parseAntigravitySessionId,
  parseAntigravityTimestamp,
  parseAntigravityWorkspaceCwd,
  readAntigravityDetail,
  readAntigravityMessageRecord,
  readAntigravitySessions,
  resolveAntigravityTranscriptPath,
} from "./antigravityReader";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "at-antigravity-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

async function writeTranscript(
  storeDir: string,
  conversationId: string,
  lines: Array<Record<string, unknown> | string>,
  fileName: "transcript_full.jsonl" | "transcript.jsonl" = "transcript_full.jsonl",
): Promise<string> {
  const logsDir = path.join(storeDir, "brain", conversationId, ".system_generated", "logs");
  await fs.mkdir(logsDir, { recursive: true });
  const filePath = path.join(logsDir, fileName);
  const body = lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n");
  await fs.writeFile(filePath, `${body}\n`, "utf8");
  return filePath;
}

describe("parseAntigravityWorkspaceCwd", () => {
  it("decodes percent-encoded file:// URIs into filesystem paths", () => {
    const target = path.resolve(os.tmpdir(), "Data Science", "AnywhereTerminal");
    const uri = pathToFileURL(target).href;
    expect(parseAntigravityWorkspaceCwd(JSON.stringify([uri]))).toBe(target);
  });

  it("returns empty string for empty, malformed, or relative workspace payloads", () => {
    expect(parseAntigravityWorkspaceCwd("[]")).toBe("");
    expect(parseAntigravityWorkspaceCwd("{bad json")).toBe("");
    expect(parseAntigravityWorkspaceCwd(JSON.stringify(["relative/path"]))).toBe("");
    expect(parseAntigravityWorkspaceCwd(null)).toBe("");
  });
});

describe("parseAntigravityTimestamp", () => {
  it("parses SQLite space-separated timestamps with microsecond precision and offsets", () => {
    const ts = parseAntigravityTimestamp("2026-12-03 09:28:37.678288+00:00");
    expect(ts).toBe(Date.parse("2026-12-03T09:28:37.678288+00:00"));
  });

  it("parses ISO-8601 transcript timestamps and bare UTC SQLite timestamps", () => {
    expect(parseAntigravityTimestamp("2026-12-03T09:15:20Z")).toBe(Date.parse("2026-12-03T09:15:20Z"));
    expect(parseAntigravityTimestamp("2026-12-03 09:15:20")).toBe(Date.parse("2026-12-03T09:15:20Z"));
  });

  it("rejects impossible calendar dates", () => {
    expect(parseAntigravityTimestamp("2026-02-30 12:00:00+00:00")).toBeUndefined();
  });
});

describe("cleanAntigravityUserText", () => {
  it("extracts the inner <USER_REQUEST> prompt and drops trailing system metadata blocks", () => {
    const raw = [
      "<USER_REQUEST>",
      "Why is Antigravity missing from the Sessions panel?",
      "</USER_REQUEST>",
      "<ADDITIONAL_METADATA>",
      "The current local time is: 2026-12-03T12:15:20+03:00.",
      "</ADDITIONAL_METADATA>",
      "<USER_SETTINGS_CHANGE>",
      "Model changed.",
      "</USER_SETTINGS_CHANGE>",
    ].join("\n");
    expect(cleanAntigravityUserText(raw)).toBe("Why is Antigravity missing from the Sessions panel?");
  });

  it("preserves plain text prompts without wrapper tags", () => {
    expect(cleanAntigravityUserText("  Explain vault readers  ")).toBe("Explain vault readers");
  });
});

describe("parseAntigravitySessionId", () => {
  it("distinguishes CLI and IDE session domains and rejects traversal ids", () => {
    expect(parseAntigravitySessionId("conv-123")).toEqual({ source: "cli", conversationId: "conv-123" });
    expect(parseAntigravitySessionId("ide:conv-456")).toEqual({ source: "ide", conversationId: "conv-456" });
    expect(parseAntigravitySessionId("../escape")).toBeNull();
    expect(parseAntigravitySessionId("ide:../escape")).toBeNull();
    expect(parseAntigravitySessionId("ide:")).toBeNull();
  });
});

describe("readAntigravitySessions", () => {
  it("merges CLI and IDE sessions sorted by modified desc, deduplicating shared ids in favor of CLI", async () => {
    const root = await makeTempDir();
    const cliDir = path.join(root, "antigravity-cli");
    const ideDir = path.join(root, "antigravity");
    await fs.mkdir(cliDir, { recursive: true });
    await fs.mkdir(ideDir, { recursive: true });
    await fs.writeFile(path.join(cliDir, "conversation_summaries.db"), "stub");
    await fs.writeFile(path.join(ideDir, "conversation_summaries.db"), "stub");

    const cliTranscript = await writeTranscript(cliDir, "shared-id", [
      { type: "USER_INPUT", created_at: "2026-12-03T09:00:00Z", content: "Hello CLI" },
    ]);

    const workspacePath = path.join(root, "My Project");
    const workspaceUri = JSON.stringify([pathToFileURL(workspacePath).href]);

    const readSqliteFn = vi.fn(async (dbPath: string): Promise<SqliteResult> => {
      if (dbPath.includes("antigravity-cli")) {
        return {
          status: "ok",
          rows: [
            {
              conversation_id: "shared-id",
              title: "CLI Session",
              preview: "Preview",
              last_modified_time: "2026-12-03 10:00:00+00:00",
              workspace_uris: workspaceUri,
              status: "CASCADE_RUN_STATUS_IDLE",
              agent_name: "",
              parent_conversation_id: "",
              nesting_depth: 0,
            },
          ],
        };
      }
      return {
        status: "ok",
        rows: [
          {
            conversation_id: "shared-id",
            title: "Duplicate IDE Copy",
            preview: "",
            last_modified_time: "2026-12-03 11:00:00+00:00",
            workspace_uris: workspaceUri,
            status: "CASCADE_RUN_STATUS_IDLE",
            agent_name: "",
            parent_conversation_id: "",
            nesting_depth: 0,
          },
          {
            conversation_id: "ide-only-id",
            title: "IDE Session",
            preview: "",
            last_modified_time: "2026-12-03 12:00:00+00:00",
            workspace_uris: workspaceUri,
            status: "CASCADE_RUN_STATUS_IDLE",
            agent_name: "research",
            parent_conversation_id: "",
            nesting_depth: 0,
          },
        ],
      };
    });

    const first = await readAntigravitySessions({ cliDir, ideDir, readSqliteFn });
    expect(first.unreadable).toBe(0);
    expect(first.entries.map((e) => e.id)).toEqual(["antigravity:ide:ide-only-id", "antigravity:shared-id"]);

    const ideEntry = first.entries[0];
    expect(ideEntry.source).toBe("ide");
    expect(ideEntry.canResume).toBe(false);
    expect(ideEntry.cwd).toBe(workspacePath);
    expect(ideEntry.flags).toEqual({ agent: "research" });
    expect(ideEntry.sessionPath).toBeUndefined();

    const cliEntry = first.entries[1];
    expect(cliEntry.source).toBe("cli");
    expect(cliEntry.canResume).toBe(true);
    expect(cliEntry.sessionPath).toBe(cliTranscript);

    // Incremental cache reuse when SQLite stamps are unchanged.
    readSqliteFn.mockClear();
    const cached = await readAntigravitySessions({ cliDir, ideDir, readSqliteFn }, first.cache);
    expect(readSqliteFn).not.toHaveBeenCalled();
    expect(cached.entries).toEqual(first.entries);
  });

  it("reports unreadable and skips caching stamps when a SQLite query errors", async () => {
    const root = await makeTempDir();
    const cliDir = path.join(root, "antigravity-cli");
    const ideDir = path.join(root, "antigravity");
    const readSqliteFn = vi.fn(
      async (dbPath: string): Promise<SqliteResult> =>
        dbPath.includes("antigravity-cli") ? { status: "query-error", rows: [] } : { status: "no-db", rows: [] },
    );

    const res = await readAntigravitySessions({ cliDir, ideDir, readSqliteFn });
    expect(res.unreadable).toBe(1);
    expect(res.entries).toEqual([]);
    expect(res.cache.kind === "store" && res.cache.sources).toEqual({});
  });
});

describe("resolveAntigravityTranscriptPath", () => {
  it("refuses a transcript symlink that escapes <storeDir>/brain", async () => {
    const root = await makeTempDir();
    const storeDir = path.join(root, "antigravity-cli");
    const outsideFile = path.join(root, "outside-secret.jsonl");
    await fs.writeFile(outsideFile, "{}\n", "utf8");

    const logsDir = path.join(storeDir, "brain", "conv-symlink", ".system_generated", "logs");
    await fs.mkdir(logsDir, { recursive: true });
    await fs.symlink(outsideFile, path.join(logsDir, "transcript_full.jsonl"));

    expect(await resolveAntigravityTranscriptPath(storeDir, "conv-symlink")).toBeUndefined();
  });
});

describe("lookupAntigravityEntry", () => {
  it("resolves point lookups by source domain and distinguishes absent from unknown", async () => {
    const root = await makeTempDir();
    const cliDir = path.join(root, "antigravity-cli");
    const ideDir = path.join(root, "antigravity");

    const readSqliteFn = vi.fn(async (dbPath: string, sql: string): Promise<SqliteResult> => {
      if (dbPath.includes("antigravity") && !dbPath.includes("antigravity-cli") && sql.includes("'ide-1'")) {
        return {
          status: "ok",
          rows: [
            {
              conversation_id: "ide-1",
              title: "IDE Lookup",
              preview: "",
              last_modified_time: "2026-12-03 10:00:00+00:00",
              workspace_uris: "[]",
              status: "",
              agent_name: "",
              parent_conversation_id: "",
              nesting_depth: 0,
            },
          ],
        };
      }
      if (sql.includes("'missing'")) {
        return { status: "ok", rows: [] };
      }
      return { status: "db-unreachable", rows: [] };
    });

    const found = await lookupAntigravityEntry("ide:ide-1", { cliDir, ideDir, readSqliteFn });
    expect(found.status).toBe("found");
    if (found.status === "found") {
      expect(found.entry.id).toBe("antigravity:ide:ide-1");
      expect(found.entry.canResume).toBe(false);
    }

    expect(await lookupAntigravityEntry("missing", { cliDir, ideDir, readSqliteFn })).toEqual({ status: "absent" });
    expect(await lookupAntigravityEntry("../bad", { cliDir, ideDir, readSqliteFn })).toEqual({ status: "absent" });
    expect(await lookupAntigravityEntry("transient", { cliDir, ideDir, readSqliteFn })).toEqual({ status: "unknown" });
  });
});

describe("classifyAntigravityRecords & readAntigravityDetail", () => {
  it("decodes user prompts, thinking, assistant tokens, tools, questions, and correlated child subagents", () => {
    const parts = classifyAntigravityRecords(
      [
        {
          __vault_line_no__: 1,
          type: "USER_INPUT",
          created_at: "2026-12-03T09:15:20Z",
          content:
            "<USER_REQUEST>\nInspect vault adapters\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>",
        },
        {
          __vault_line_no__: 2,
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-03T09:15:25Z",
          model: "gemini-4-carbon-high",
          input_tokens: 1000,
          cache_read_tokens: 500,
          output_tokens: 250,
          thinking: "Checking vault adapter layout.",
          tool_calls: [
            {
              name: "edit_file",
              args: { Path: "src/vault/types.ts", Target: "a", Replacement: "a\nb\nc" },
            },
            {
              name: "ask_question",
              args: {
                questions: [{ question: "Which mode?", options: ["CLI only", "CLI + IDE"] }],
              },
            },
            {
              name: "invoke_subagent",
              args: {
                TypeName: "research",
                Role: "Vault Researcher",
                Prompt: "Audit SQLite stores",
              },
            },
          ],
          content: "Implemented the adapter and tests.",
        },
        {
          __vault_line_no__: 3,
          type: "GENERIC",
          created_at: "2026-12-03T09:15:26Z",
          content: "Tool stdout ignored",
        },
      ],
      {
        childStubs: [
          {
            entryId: "antigravity:child-1",
            conversationId: "child-1",
            title: "Child Summary",
            firstMessage: "Audit SQLite stores",
            agent: "research",
            status: "completed",
            timestamp: 100,
          },
        ],
      },
    );

    expect(parts.firstPrompt).toBe("Inspect vault adapters");
    expect(parts.latestMessage?.role).toBe("assistant");
    expect(parts.latestMessage?.text).toBe("Implemented the adapter and tests.");
    expect(parts.stats).toEqual({
      messageCount: 2,
      toolCount: 2,
      subagentCount: 1,
      tokenCount: 1750,
    });

    expect(parts.timeline.map((item) => item.kind)).toEqual([
      "message",
      "thinking",
      "message",
      "tool",
      "question",
      "subagentSession",
    ]);

    const assistantMsg = parts.timeline[2];
    expect(assistantMsg.kind === "message" && assistantMsg.tokens).toEqual({ input: 1500, output: 250 });
    expect(assistantMsg.kind === "message" && assistantMsg.msgRef).toBe("2");

    const editStep = parts.timeline[3];
    expect(editStep).toEqual({
      kind: "tool",
      tool: "Edit",
      detail: "src/vault/types.ts",
      diff: { added: 2, removed: 0 },
    });

    const subagentItem = parts.timeline[5];
    expect(subagentItem).toMatchObject({
      kind: "subagentSession",
      entryId: "antigravity:child-1",
      title: "Vault Researcher",
      agent: "research",
      status: "completed",
    });
  });

  it("falls back to metadata-only detail when an indexed session has no local transcript file", async () => {
    const root = await makeTempDir();
    const cliDir = path.join(root, "antigravity-cli");
    const ideDir = path.join(root, "antigravity");

    const withSqliteSnapshotFn: typeof withSqliteSnapshot = async (_dbPath, fn) => {
      const snap: SqliteSnapshot = {
        query: async (sql: string): Promise<SqliteResult> => {
          if (sql.includes("LIMIT 1 OFFSET")) {
            return { status: "ok", rows: [] };
          }
          if (sql.includes("parent_conversation_id =")) {
            return { status: "ok", rows: [] };
          }
          return { status: "ok", rows: [{ conversation_id: "ide-summary-only" }] };
        },
      };
      return { status: "ok", value: await fn(snap) };
    };

    const detail = await readAntigravityDetail("ide:ide-summary-only", {
      cliDir,
      ideDir,
      withSqliteSnapshotFn,
    });
    expect(detail?.contentKind).toBe("metadata-only");
    expect(detail?.partial).toBe(true);
  });

  it("reads raw JSONL records by 1-based physical line number", async () => {
    const root = await makeTempDir();
    const cliDir = path.join(root, "antigravity-cli");
    const ideDir = path.join(root, "antigravity");
    const rawLine = '{"step_index":0,"type":"USER_INPUT","content":"hello"}';
    await writeTranscript(cliDir, "conv-raw", [rawLine, '{"step_index":1,"type":"PLANNER_RESPONSE","content":"hi"}']);

    const record = await readAntigravityMessageRecord("conv-raw", "1", { cliDir, ideDir });
    expect(record).toEqual({ ok: true, line: rawLine });

    const missing = await readAntigravityMessageRecord("conv-raw", "99", { cliDir, ideDir });
    expect(missing).toEqual({ ok: false, reason: "not-found" });
  });

  it("exposes both CLI and IDE store paths for watcher registration", () => {
    const dirs = antigravityStoreDirs({ home: "/tmp/fake-home" });
    expect(dirs.cliDbPath).toBe(path.join("/tmp/fake-home", ".gemini", "antigravity-cli", "conversation_summaries.db"));
    expect(dirs.ideDbPath).toBe(path.join("/tmp/fake-home", ".gemini", "antigravity", "conversation_summaries.db"));
  });
});
