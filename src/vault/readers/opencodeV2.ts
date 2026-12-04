// src/vault/readers/opencodeV2.ts — The OpenCode 2.x store: `session_v2`,
// `session_message` and `session_part` in the same opencode.db as the 1.x tables.
// See: asimov/changes/read-opencode-v2-sessions/design.md D1-D3.

import { asRecord } from "../../utils/record";
import type { OcMessageRow, OcPartRow } from "./opencodeReader";

/** Which session tables the store holds. A fresh 2.x install has no 1.x `session`. */
export interface OpenCodeStoreTables {
  v1: boolean;
  v2: boolean;
}

export const STORE_TABLES_SQL =
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('session', 'session_v2')";

export function storeTablesOf(rows: Record<string, unknown>[]): OpenCodeStoreTables {
  const names = new Set(rows.map((r) => r.name));
  return { v1: names.has("session"), v2: names.has("session_v2") };
}

/**
 * The 2.x list columns, aligned with the 1.x list SELECT so one result set can
 * carry both. `first_user_part` is the first user message here (`data.text`),
 * which reads the same as a 1.x text part.
 */
export const V2_SESSION_SELECT = `SELECT 'v2' AS store, v.id, v.title, v.directory, v.time_updated, v.agent, v.model, (
    SELECT data FROM session_message
    WHERE session_id = v.id AND type = 'assistant'
    ORDER BY seq DESC LIMIT 1
) AS last_assistant, (
    SELECT data FROM session_message
    WHERE session_id = v.id AND type = 'user'
    ORDER BY seq ASC LIMIT 1
) AS first_user_part
FROM session_v2 v`;

function parseObject(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== "string") {
    return asRecord(raw) ?? undefined;
  }
  try {
    return asRecord(JSON.parse(raw)) ?? undefined;
  } catch {
    return undefined;
  }
}

function text(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** A 2.x model reference `{id, providerID, variant?}` as `provider/model`. */
export function v2ModelName(raw: unknown): string | undefined {
  const ref = parseObject(raw);
  const id = text(ref?.id);
  const providerID = text(ref?.providerID);
  return providerID && id ? `${providerID}/${id}` : (id ?? providerID);
}

/** Model and agent of a 2.x list row: the session's own columns, else its latest assistant message. */
export function v2ModelAndAgent(row: Record<string, unknown>): { model?: string; agent?: string } {
  const assistant = parseObject(row.last_assistant);
  return {
    model: v2ModelName(row.model) ?? v2ModelName(assistant?.model),
    agent: text(row.agent) ?? text(assistant?.agent),
  };
}

/** The eight detail reads, in the shape both stores share. */
export interface OpenCodeDetailSql {
  msgHead: string;
  msgTail: string;
  partHead: string;
  partTail: string;
  children: string;
  msgProbe: string;
  partProbe: string;
  childProbe: string;
}

export interface OpenCodeDetailLimits {
  messageHead: number;
  messageTail: number;
  partHead: number;
  partTail: number;
  child: number;
}

/**
 * 2.x detail reads for an id already validated to `[A-Za-z0-9_-]+`. Only
 * `user` and `assistant` rows are turns; the windows and probes count those
 * alone (design.md D3). Parts have no id column, so `message_id:ordinal` is
 * their row key.
 */
export function v2DetailSql(sessionId: string, limits: OpenCodeDetailLimits): OpenCodeDetailSql {
  const turns = `session_id = '${sessionId}' AND type IN ('user', 'assistant')`;
  const msgCols = "SELECT id, seq, time_created, type, data FROM session_message";
  // Ordered by the owning message's seq: message ids are not chronological once a
  // session is forked (`<id>_<seq>` sorts _10 before _9).
  const partCols = `SELECT p.message_id || ':' || p.ordinal AS id, p.message_id, p.ordinal, p.time_created, p.data
    FROM session_part p JOIN session_message m ON m.id = p.message_id`;
  return {
    msgHead: `${msgCols} WHERE ${turns} ORDER BY seq ASC LIMIT ${limits.messageHead}`,
    msgTail: `${msgCols} WHERE ${turns} ORDER BY seq DESC LIMIT ${limits.messageTail}`,
    partHead: `${partCols} WHERE p.session_id = '${sessionId}' ORDER BY m.seq ASC, p.ordinal ASC LIMIT ${limits.partHead}`,
    partTail: `${partCols} WHERE p.session_id = '${sessionId}' ORDER BY m.seq DESC, p.ordinal DESC LIMIT ${limits.partTail}`,
    children: `SELECT c.id, c.title, c.agent, c.time_created, (
      SELECT data FROM session_message
      WHERE session_id = c.id AND type = 'user'
      ORDER BY seq ASC LIMIT 1
    ) AS first_user_part
    FROM session_v2 c WHERE c.parent_id = '${sessionId}' ORDER BY c.time_created ASC LIMIT ${limits.child}`,
    msgProbe: `SELECT id FROM session_message WHERE ${turns} LIMIT 1 OFFSET ${limits.messageHead + limits.messageTail}`,
    partProbe: `SELECT message_id FROM session_part WHERE session_id = '${sessionId}' LIMIT 1 OFFSET ${limits.partHead + limits.partTail}`,
    childProbe: `SELECT id FROM session_v2 WHERE parent_id = '${sessionId}' LIMIT 1 OFFSET ${limits.child}`,
  };
}

function finite(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** One 2.x assistant content item in the 1.x part shape the shared mapper reads. */
function v1Part(content: Record<string, unknown>): Record<string, unknown> | undefined {
  switch (content.type) {
    case "text":
    case "reasoning":
      return { type: content.type, text: content.text };
    case "tool": {
      const state = parseObject(content.state) ?? {};
      const input = asRecord(state.input) ?? {};
      const name = text(content.name) ?? "tool";
      // The 2.x delegation is a tool call; the shared mapper correlates it with a
      // child session as the 1.x `subtask` part.
      if (name === "subagent") {
        return { type: "subtask", agent: input.agent, description: input.description, prompt: input.prompt };
      }
      return { type: "tool", tool: name, state: { status: state.status, input, metadata: state.metadata } };
    }
    default:
      return undefined;
  }
}

function inlineContent(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw) ? raw.map((c) => asRecord(c)).filter((c): c is Record<string, unknown> => !!c) : [];
}

/**
 * 2.x message and part rows as the 1.x rows `mapOpencodeRows` reads, so both
 * stores share one timeline mapper and its correlation rules (design.md D3).
 */
export function v2DetailRows(
  messageRows: Record<string, unknown>[],
  partRows: Record<string, unknown>[],
): { messages: OcMessageRow[]; parts: OcPartRow[] } {
  const stored = new Map<string, { ordinal: number; timeCreated: number; data: Record<string, unknown> }[]>();
  for (const row of partRows) {
    const messageId = text(row.message_id);
    const data = parseObject(row.data);
    if (!messageId || !data) {
      continue;
    }
    const list = stored.get(messageId) ?? [];
    list.push({ ordinal: finite(row.ordinal), timeCreated: finite(row.time_created), data });
    stored.set(messageId, list);
  }

  const turns = messageRows
    .map((row) => ({
      id: text(row.id),
      seq: finite(row.seq),
      type: row.type,
      timeCreated: finite(row.time_created),
      data: parseObject(row.data),
    }))
    .filter((m): m is typeof m & { id: string; data: Record<string, unknown> } => !!m.id && !!m.data)
    .sort((x, y) => x.seq - y.seq);

  const messages: OcMessageRow[] = [];
  const parts: OcPartRow[] = [];
  for (const m of turns) {
    if (m.type === "user") {
      messages.push({ id: m.id, timeCreated: m.timeCreated, data: { role: "user" } });
      const prompt = text(m.data.text);
      if (prompt) {
        parts.push({ messageId: m.id, timeCreated: m.timeCreated, data: { type: "text", text: prompt } });
      }
      continue;
    }
    if (m.type !== "assistant") {
      continue;
    }
    const model = parseObject(m.data.model);
    messages.push({
      id: m.id,
      timeCreated: m.timeCreated,
      data: {
        role: "assistant",
        providerID: model?.providerID,
        modelID: model?.id,
        agent: m.data.agent,
        tokens: m.data.tokens,
      },
    });
    // Stored parts first, then any inline content: rows written before parts moved
    // to `session_part`, or appended by an older 2.x build (upstream session/history.ts).
    const content = [
      ...(stored.get(m.id) ?? []).sort((x, y) => x.ordinal - y.ordinal),
      ...inlineContent(m.data.content).map((data) => ({ timeCreated: m.timeCreated, data })),
    ];
    // The shared mapper orders parts by time, but ordinal is the 2.x order: a part
    // carried from inline content keeps the message's older time at a later
    // ordinal (upstream projector.ts:653-674). A running maximum keeps both.
    let at = m.timeCreated;
    for (const c of content) {
      at = Math.max(at, c.timeCreated);
      const data = v1Part(c.data);
      if (data) {
        parts.push({ messageId: m.id, timeCreated: at, data });
      }
    }
  }
  return { messages, parts };
}
