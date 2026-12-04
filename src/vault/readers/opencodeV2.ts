// src/vault/readers/opencodeV2.ts — The OpenCode 2.x store: `session_v2`,
// `session_message` and `session_part` in the same opencode.db as the 1.x tables.
// See: asimov/changes/read-opencode-v2-sessions/design.md D1-D3.

import { asRecord } from "../../utils/record";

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
