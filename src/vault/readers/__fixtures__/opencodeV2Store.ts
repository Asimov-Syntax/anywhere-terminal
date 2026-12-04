// A real OpenCode store on disk with the 1.x tables (as created by 1.19.6) and/or
// the 2.x tables (opencode a0a2acde0, packages/core/src/session/sql.ts:28-128).
// A fresh 2.x install has no 1.x `session` table (v1-migration.bun.ts hasLegacySessions).

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";

const V1_DDL = `
CREATE TABLE \`session\` (
  \`id\` text PRIMARY KEY, \`project_id\` text NOT NULL, \`parent_id\` text, \`slug\` text NOT NULL,
  \`directory\` text NOT NULL, \`title\` text NOT NULL, \`version\` text NOT NULL, \`share_url\` text,
  \`summary_additions\` integer, \`summary_deletions\` integer, \`summary_files\` integer, \`summary_diffs\` text,
  \`revert\` text, \`permission\` text, \`time_created\` integer NOT NULL, \`time_updated\` integer NOT NULL,
  \`time_compacting\` integer, \`time_archived\` integer, \`workspace_id\` text, \`path\` text, \`agent\` text,
  \`model\` text, \`cost\` real DEFAULT 0 NOT NULL, \`tokens_input\` integer DEFAULT 0 NOT NULL,
  \`tokens_output\` integer DEFAULT 0 NOT NULL, \`tokens_reasoning\` integer DEFAULT 0 NOT NULL,
  \`tokens_cache_read\` integer DEFAULT 0 NOT NULL, \`tokens_cache_write\` integer DEFAULT 0 NOT NULL, \`metadata\` text
);
CREATE INDEX \`session_parent_idx\` ON \`session\` (\`parent_id\`);
CREATE TABLE \`message\` (
  \`id\` text PRIMARY KEY, \`session_id\` text NOT NULL, \`time_created\` integer NOT NULL,
  \`time_updated\` integer NOT NULL, \`data\` text NOT NULL
);
CREATE INDEX \`message_session_time_created_id_idx\` ON \`message\` (\`session_id\`,\`time_created\`,\`id\`);
CREATE TABLE \`part\` (
  \`id\` text PRIMARY KEY, \`message_id\` text NOT NULL, \`session_id\` text NOT NULL,
  \`time_created\` integer NOT NULL, \`time_updated\` integer NOT NULL, \`data\` text NOT NULL
);
CREATE INDEX \`part_session_idx\` ON \`part\` (\`session_id\`);
`;

const V2_DDL = `
CREATE TABLE \`session_v2\` (
  \`id\` text PRIMARY KEY, \`project_id\` text NOT NULL, \`workspace_id\` text, \`parent_id\` text,
  \`fork_session_id\` text, \`fork_boundary\` text, \`slug\` text NOT NULL, \`directory\` text NOT NULL,
  \`path\` text, \`title\` text, \`version\` text NOT NULL, \`share_url\` text, \`summary_additions\` integer,
  \`summary_deletions\` integer, \`summary_files\` integer, \`summary_diffs\` text, \`metadata\` text,
  \`cost\` real DEFAULT 0 NOT NULL, \`tokens_input\` integer DEFAULT 0 NOT NULL,
  \`tokens_output\` integer DEFAULT 0 NOT NULL, \`tokens_reasoning\` integer DEFAULT 0 NOT NULL,
  \`tokens_cache_read\` integer DEFAULT 0 NOT NULL, \`tokens_cache_write\` integer DEFAULT 0 NOT NULL,
  \`revert\` text, \`permission\` text, \`agent\` text, \`model\` text,
  \`time_created\` integer NOT NULL, \`time_updated\` integer NOT NULL, \`time_busy\` integer,
  \`time_idle\` integer, \`time_viewed\` integer, \`idle_outcome\` text, \`time_compacting\` integer,
  \`time_archived\` integer, \`time_suspended\` integer, \`resume_attempts\` integer DEFAULT 0 NOT NULL
);
CREATE INDEX \`session_v2_parent_time_updated_idx\` ON \`session_v2\` (\`parent_id\`,\`time_updated\`);
CREATE TABLE \`session_message\` (
  \`id\` text PRIMARY KEY, \`session_id\` text NOT NULL, \`type\` text NOT NULL, \`seq\` integer NOT NULL,
  \`time_created\` integer NOT NULL, \`time_updated\` integer NOT NULL, \`data\` text NOT NULL
);
CREATE UNIQUE INDEX \`session_message_session_seq_idx\` ON \`session_message\` (\`session_id\`,\`seq\`);
CREATE INDEX \`session_message_session_type_seq_idx\` ON \`session_message\` (\`session_id\`,\`type\`,\`seq\`);
CREATE TABLE \`session_part\` (
  \`message_id\` text NOT NULL, \`session_id\` text NOT NULL, \`ordinal\` integer NOT NULL,
  \`type\` text NOT NULL, \`call_id\` text, \`time_created\` integer NOT NULL, \`time_updated\` integer NOT NULL,
  \`data\` text NOT NULL, PRIMARY KEY(\`message_id\`, \`ordinal\`)
);
CREATE INDEX \`session_part_session_message_idx\` ON \`session_part\` (\`session_id\`,\`message_id\`,\`ordinal\`);
`;

export interface ModelRef {
  id: string;
  providerID: string;
  variant?: string;
}

export interface StoreSession {
  id: string;
  title?: string | null;
  directory?: string;
  parentId?: string | null;
  agent?: string | null;
  /** 2.x stores this as JSON; 1.19.6 has the column too. */
  model?: ModelRef | null;
  timeCreated?: number;
  timeUpdated: number;
  timeArchived?: number | null;
}

export interface V2Message {
  id: string;
  sessionId: string;
  type: string;
  seq: number;
  timeCreated?: number;
  data: Record<string, unknown>;
}

export interface V2Part {
  messageId: string;
  sessionId: string;
  ordinal: number;
  type: string;
  callId?: string;
  timeCreated?: number;
  data: Record<string, unknown>;
}

export interface V1Message {
  id: string;
  sessionId: string;
  timeCreated: number;
  data: Record<string, unknown>;
}

export interface V1Part {
  id: string;
  messageId: string;
  sessionId: string;
  timeCreated: number;
  data: Record<string, unknown>;
}

export interface OpenCodeStoreFixture {
  dataDir: string;
  dbPath: string;
  v1Session(s: StoreSession): void;
  v1Message(m: V1Message): void;
  v1Part(p: V1Part): void;
  v2Session(s: StoreSession): void;
  v2Message(m: V2Message): void;
  v2Part(p: V2Part): void;
  /** Run arbitrary SQL against the live store (e.g. an UPDATE between reads). */
  exec(sql: string): void;
  dispose(): Promise<void>;
}

const json = (v: unknown): string | null => (v === undefined || v === null ? null : JSON.stringify(v));

export async function createOpenCodeStore(tables: { v1?: boolean; v2?: boolean }): Promise<OpenCodeStoreFixture> {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "at-opencode-store-"));
  const dbPath = path.join(dataDir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  if (tables.v1) {
    db.exec(V1_DDL);
  }
  if (tables.v2) {
    db.exec(V2_DDL);
  }
  const session = (table: "session" | "session_v2", s: StoreSession) => {
    db.prepare(
      `INSERT INTO ${table} (id, project_id, parent_id, slug, directory, title, version, agent, model,
        time_created, time_updated, time_archived) VALUES (?, 'global', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      s.id,
      s.parentId ?? null,
      s.id,
      s.directory ?? "/work",
      // 1.x declares title NOT NULL.
      table === "session" ? (s.title ?? "") : (s.title ?? null),
      table === "session" ? "1.19.6" : "2.4.4",
      s.agent ?? null,
      json(s.model),
      s.timeCreated ?? s.timeUpdated,
      s.timeUpdated,
      s.timeArchived ?? null,
    );
  };
  return {
    dataDir,
    dbPath,
    v1Session: (s) => session("session", s),
    v2Session: (s) => session("session_v2", s),
    v1Message: (m) => {
      db.prepare("INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)").run(
        m.id,
        m.sessionId,
        m.timeCreated,
        m.timeCreated,
        JSON.stringify(m.data),
      );
    },
    v1Part: (p) => {
      db.prepare(
        "INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(p.id, p.messageId, p.sessionId, p.timeCreated, p.timeCreated, JSON.stringify(p.data));
    },
    v2Message: (m) => {
      const t = m.timeCreated ?? m.seq;
      db.prepare(
        "INSERT INTO session_message (id, session_id, type, seq, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(m.id, m.sessionId, m.type, m.seq, t, t, JSON.stringify(m.data));
    },
    v2Part: (p) => {
      const t = p.timeCreated ?? p.ordinal;
      db.prepare(
        `INSERT INTO session_part (message_id, session_id, ordinal, type, call_id, time_created, time_updated, data)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(p.messageId, p.sessionId, p.ordinal, p.type, p.callId ?? null, t, t, JSON.stringify(p.data));
    },
    exec: (sql) => db.exec(sql),
    dispose: async () => {
      db.close();
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}
