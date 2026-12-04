// src/vault/readers/antigravityReader.ts — Read Antigravity CLI and Antigravity IDE sessions.
//
// Antigravity persists a SQLite summary index (`conversation_summaries.db`) alongside
// per-conversation step logs under `brain/<conversationId>/.system_generated/logs/`:
//   - CLI store (`~/.gemini/antigravity-cli`): resumable via `agy --resume <id>` (`source: "cli"`).
//   - IDE store (`~/.gemini/antigravity`): previewable and continuable in a new CLI session,
//     prefixed as `ide:<id>` and marked non-resumable (`source: "ide"`, `canResume: false`).

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { provesAbsence } from "../../utils/fsPresence";
import { asRecord } from "../../utils/record";
import { isResolvedPathInside } from "../../utils/resolvedPathBoundary";
import type { ReaderListCache, ReaderResultWithState } from "../cacheTypes";
import { boundedPreview } from "../preview";
import { readPrimarySqlite, type readSqlite, withPrimarySqliteSnapshot, type withSqliteSnapshot } from "../sqlite";
import { sameStamps, stampStoreFiles, storeFilePaths } from "../storeStamp";
import {
  formatEntryId,
  type VaultActivityStep,
  type VaultEntryLookup,
  type VaultMessageTokens,
  type VaultSessionDetail,
  type VaultSessionEntry,
  type VaultTimelineItem,
} from "../types";
import {
  boundActivity,
  boundTimeline,
  buildQuestionOptions,
  createBoundedRecordBuffer,
  type DetailParts,
  finalizeDetail,
  finiteNumberOrZero,
  limitedDetail,
  MAX_MESSAGE_TEXT,
  normalizeRich,
  type QuestionPair,
  sourceVerdict,
  truncate,
  truncateRich,
} from "./detail";
import { streamJsonlObjects } from "./jsonlStream";
import { findRecordLine, MAX_RECORD_BYTES, type RecordLineResult } from "./recordLine";
import { parseStoredTimestamp } from "./timestamp";

/** Bound the per-store list query so Vault indexing stays fast. */
const ROW_LIMIT = 500;
/** Bound direct child subagent sessions queried per parent detail view. */
const CHILD_LIMIT = 100;

const IDE_SESSION_PREFIX = "ide:";
const TRANSCRIPT_MISSING_REASON =
  "Antigravity transcript logs are unavailable on disk; showing indexed summary metadata only.";

const SUMMARY_COLUMNS = `conversation_id, title, preview, last_modified_time, workspace_uris,
  status, agent_name, parent_conversation_id, nesting_depth`;

/** `onlyIds` must already pass `isSafeAntigravityConversationId`: they are interpolated. */
function listSummariesSql(onlyIds?: readonly string[]): string {
  // Restricting in SQL, not after: the CLI store mirrors IDE rows, which would
  // otherwise fill the LIMIT and push the CLI's own conversations out of it.
  const idFilter = onlyIds ? `\n  AND conversation_id IN (${onlyIds.map((id) => `'${id}'`).join(", ")})` : "";
  return `SELECT ${SUMMARY_COLUMNS}
FROM conversation_summaries
WHERE (parent_conversation_id IS NULL OR parent_conversation_id = '')
  AND COALESCE(nesting_depth, 0) = 0${idFilter}
ORDER BY last_modified_time DESC
LIMIT ${ROW_LIMIT}`;
}

export interface AntigravityReaderOptions {
  home?: string;
  /** Override `~/.gemini/antigravity-cli`. */
  cliDir?: string;
  /** Override `~/.gemini/antigravity`. */
  ideDir?: string;
  /** Injectable for tests; defaults to the WAL-safe primary SQLite reader. */
  readSqliteFn?: typeof readSqlite;
  /** Injectable for tests; defaults to the single-copy SQLite snapshot reader. */
  withSqliteSnapshotFn?: typeof withSqliteSnapshot;
}

export interface AntigravityChildStub {
  entryId: string;
  conversationId: string;
  title: string;
  firstMessage?: string;
  agent?: string;
  status?: "running" | "completed" | "failed";
  timestamp: number;
}

interface ParsedAntigravitySessionId {
  source: "cli" | "ide";
  conversationId: string;
}

/** Safe UUID / slug check before interpolating into SQL or filesystem paths. */
export function isSafeAntigravityConversationId(id: string): boolean {
  return id.length > 0 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id) && !id.includes("..");
}

export function parseAntigravitySessionId(sessionId: string): ParsedAntigravitySessionId | null {
  if (sessionId.startsWith(IDE_SESSION_PREFIX)) {
    const conversationId = sessionId.slice(IDE_SESSION_PREFIX.length);
    return isSafeAntigravityConversationId(conversationId) ? { source: "ide", conversationId } : null;
  }
  return isSafeAntigravityConversationId(sessionId) ? { source: "cli", conversationId: sessionId } : null;
}

export function formatAntigravitySessionId(source: "cli" | "ide", conversationId: string): string {
  return source === "ide" ? `${IDE_SESSION_PREFIX}${conversationId}` : conversationId;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value || undefined;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return undefined;
}

function strField(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Antigravity SQLite timestamps use a space separator (`2026-12-03 09:28:37.678288+00:00`),
 * whereas transcript records use ISO-8601 (`2026-12-03T09:15:20Z`). Normalize the SQLite
 * space separator (and bare UTC strings without an offset) before delegating to the
 * strict calendar-validating `parseStoredTimestamp`.
 */
export function parseAntigravityTimestamp(value: unknown): number | undefined {
  if (typeof value === "number") {
    return notBeforeEpoch(parseStoredTimestamp(value));
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  let normalized = trimmed.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})/, "$1T$2");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(normalized)) {
    normalized = `${normalized}Z`;
  }
  return notBeforeEpoch(parseStoredTimestamp(normalized));
}

// Antigravity writes Go's zero time (`0001-01-01 00:00:00+00:00`) for rows it never stamped.
function notBeforeEpoch(ms: number | undefined): number | undefined {
  return ms !== undefined && ms >= 0 ? ms : undefined;
}

/**
 * Decode the primary workspace directory from `conversation_summaries.workspace_uris`
 * (stored as a JSON array of `file://` URIs, e.g. `["file:///Users/me/My%20Repo"]`).
 */
export function parseAntigravityWorkspaceCwd(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    return "";
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "";
  }
  if (!Array.isArray(parsed)) {
    return "";
  }
  for (const item of parsed) {
    if (typeof item !== "string" || !item.trim()) {
      continue;
    }
    const candidate = item.trim();
    if (candidate.startsWith("file://")) {
      try {
        return fileURLToPath(candidate);
      } catch {
        continue;
      }
    }
    if (path.isAbsolute(candidate)) {
      return candidate;
    }
  }
  return "";
}

function stripXmlEnvelopeBlock(text: string, openTag: string, closeTag: string): string {
  if (!text.includes(openTag)) {
    return text;
  }
  let out = "";
  let cursor = 0;
  for (;;) {
    const start = text.indexOf(openTag, cursor);
    if (start < 0) {
      break;
    }
    const end = text.indexOf(closeTag, start + openTag.length);
    if (end < 0) {
      break;
    }
    out += text.slice(cursor, start);
    cursor = end + closeTag.length;
  }
  return `${out}${text.slice(cursor)}`;
}

/**
 * Extract the human-authored prompt from an Antigravity `USER_INPUT` payload.
 * Antigravity wraps explicit prompts in `<USER_REQUEST>…</USER_REQUEST>` and appends
 * `<ADDITIONAL_METADATA>…</ADDITIONAL_METADATA>` and `<USER_SETTINGS_CHANGE>…</USER_SETTINGS_CHANGE>`.
 */
export function cleanAntigravityUserText(raw: string): string | undefined {
  const openTag = "<USER_REQUEST>";
  const closeTag = "</USER_REQUEST>";
  const openIdx = raw.indexOf(openTag);
  if (openIdx >= 0) {
    const bodyStart = openIdx + openTag.length;
    const closeIdx = raw.indexOf(closeTag, bodyStart);
    const extracted = (closeIdx >= 0 ? raw.slice(bodyStart, closeIdx) : raw.slice(bodyStart)).trim();
    return extracted || undefined;
  }
  let cleaned = stripXmlEnvelopeBlock(raw, "<ADDITIONAL_METADATA>", "</ADDITIONAL_METADATA>");
  cleaned = stripXmlEnvelopeBlock(cleaned, "<USER_SETTINGS_CHANGE>", "</USER_SETTINGS_CHANGE>");
  cleaned = stripXmlEnvelopeBlock(cleaned, "<SYSTEM_MESSAGE>", "</SYSTEM_MESSAGE>").trim();
  return cleaned || undefined;
}

function resolvePaths(options: AntigravityReaderOptions): {
  cliDir: string;
  cliDbPath: string;
  ideDir: string;
  ideDbPath: string;
  readSqliteFn: typeof readSqlite;
} {
  const home = options.home ?? os.homedir();
  const geminiRoot = path.join(home, ".gemini");
  const cliDir = options.cliDir ?? path.join(geminiRoot, "antigravity-cli");
  const ideDir = options.ideDir ?? path.join(geminiRoot, "antigravity");
  return {
    cliDir,
    cliDbPath: path.join(cliDir, "conversation_summaries.db"),
    ideDir,
    ideDbPath: path.join(ideDir, "conversation_summaries.db"),
    readSqliteFn: options.readSqliteFn ?? readPrimarySqlite,
  };
}

/** Public store paths for FS-watch registration in `VaultService`. */
export function antigravityStoreDirs(options: AntigravityReaderOptions = {}): {
  cliDir: string;
  cliDbPath: string;
  ideDir: string;
  ideDbPath: string;
} {
  const { cliDir, cliDbPath, ideDir, ideDbPath } = resolvePaths(options);
  return { cliDir, cliDbPath, ideDir, ideDbPath };
}

/**
 * Locate the containment-checked transcript file for one conversation inside `<storeDir>/brain`.
 * Prefers `transcript_full.jsonl` (untruncated bodies and typed tool args) and falls back to
 * `transcript.jsonl` when only the compact log exists.
 */
export async function resolveAntigravityTranscriptPath(
  storeDir: string,
  conversationId: string,
): Promise<string | undefined> {
  if (!isSafeAntigravityConversationId(conversationId)) {
    return undefined;
  }
  const brainDir = path.join(storeDir, "brain");
  const logsDir = path.join(brainDir, conversationId, ".system_generated", "logs");
  for (const fileName of ["transcript_full.jsonl", "transcript.jsonl"]) {
    const candidate = path.join(logsDir, fileName);
    try {
      const st = await fs.stat(candidate);
      if (!st.isFile()) {
        continue;
      }
      if (await isResolvedPathInside(candidate, brainDir)) {
        return candidate;
      }
    } catch {
      // Missing or inaccessible candidate — try fallback.
    }
  }
  return undefined;
}

/** Per-session FS-watch paths for live-follow preview updates. */
export async function resolveAntigravitySessionWatchPaths(
  sessionId: string,
  options: AntigravityReaderOptions = {},
): Promise<string[]> {
  const parsed = parseAntigravitySessionId(sessionId);
  if (!parsed) {
    return [];
  }
  const { cliDir, cliDbPath, ideDir, ideDbPath } = resolvePaths(options);
  const storeDir = parsed.source === "ide" ? ideDir : cliDir;
  const dbPath = parsed.source === "ide" ? ideDbPath : cliDbPath;
  const targets = [dbPath];
  const transcript = await resolveAntigravityTranscriptPath(storeDir, parsed.conversationId);
  if (transcript) {
    targets.unshift(transcript);
  }
  return targets;
}

/**
 * The CLI summary DB also indexes the IDE's conversations, but `agy --resume` only
 * knows the ones it saved itself under `conversations/<id>.db`.
 *   - `legacy`: that directory provably does not exist, so ownership cannot be told
 *     apart and every CLI row is kept (older store layout);
 *   - `unknown`: it exists but could not be read — fail closed, never guess CLI.
 */
type CliOwnership = { kind: "known"; ids: Set<string> } | { kind: "legacy" } | { kind: "unknown" };

function cliConversationsDir(cliDir: string): string {
  return path.join(cliDir, "conversations");
}

async function readCliOwnership(cliDir: string): Promise<CliOwnership> {
  try {
    const names = await fs.readdir(cliConversationsDir(cliDir));
    const ids = names.filter((name) => name.endsWith(".db")).map((name) => name.slice(0, -".db".length));
    return { kind: "known", ids: new Set(ids.filter(isSafeAntigravityConversationId)) };
  } catch (err) {
    return provesAbsence(err) ? { kind: "legacy" } : { kind: "unknown" };
  }
}

async function cliOwnershipReadable(cliDir: string): Promise<boolean> {
  try {
    await (await fs.opendir(cliConversationsDir(cliDir))).close();
    return true;
  } catch (err) {
    return provesAbsence(err);
  }
}

/** Point check for one id, without enumerating the whole directory. */
async function cliOwnsConversation(
  cliDir: string,
  conversationId: string,
): Promise<"owned" | "not-owned" | "legacy" | "unknown"> {
  const dir = cliConversationsDir(cliDir);
  try {
    await fs.stat(path.join(dir, `${conversationId}.db`));
    return "owned";
  } catch (err) {
    if (!provesAbsence(err)) {
      return "unknown";
    }
  }
  try {
    await fs.stat(dir);
    return "not-owned";
  } catch (err) {
    return provesAbsence(err) ? "legacy" : "unknown";
  }
}

// Bounds the literal IN (...) list: SQL travels as an execFile argument, which has an OS size cap.
const OWNED_ID_BATCH = 400;

/**
 * Each batch carries its own LIMIT, so several batches can return more rows than the
 * list shows. Rows without a usable timestamp are kept: their recency is only known
 * once `mapSummaryRow` reads the conversation file's mtime.
 */
function newestRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  if (rows.length <= ROW_LIMIT) {
    return rows;
  }
  const stamped = rows
    .map((row) => ({ row, ts: parseAntigravityTimestamp(row.last_modified_time) }))
    .filter((item): item is { row: Record<string, unknown>; ts: number } => item.ts !== undefined)
    .sort((a, b) => b.ts - a.ts)
    .slice(0, ROW_LIMIT)
    .map((item) => item.row);
  const unstamped = rows.filter((row) => parseAntigravityTimestamp(row.last_modified_time) === undefined);
  return [...stamped, ...unstamped];
}

async function queryOwnedCliSummaries(
  dbPath: string,
  ownership: CliOwnership,
  readSqliteFn: typeof readSqlite,
): Promise<StoreReadOutcome> {
  if (ownership.kind === "unknown") {
    return { ok: false, failed: true, rows: [] };
  }
  if (ownership.kind === "legacy") {
    return querySummaryStore(dbPath, listSummariesSql(), readSqliteFn);
  }
  const ids = [...ownership.ids];
  if (ids.length === 0) {
    return { ok: true, failed: false, rows: [] };
  }
  const rows: Record<string, unknown>[] = [];
  let ok = false;
  // Sequential: each batch may spawn a sqlite3 process or clone a snapshot.
  for (let i = 0; i < ids.length; i += OWNED_ID_BATCH) {
    const outcome = await querySummaryStore(dbPath, listSummariesSql(ids.slice(i, i + OWNED_ID_BATCH)), readSqliteFn);
    if (outcome.failed) {
      return outcome;
    }
    ok ||= outcome.ok;
    rows.push(...outcome.rows);
  }
  return { ok, failed: false, rows: newestRows(rows) };
}

// Fallback for unstamped rows; `agy conversations list` reports this same mtime. Not part of
// the list cache stamp, so a rewrite of the file alone reorders the row only after the next
// summary-DB change (display order only).
async function conversationFileMtime(
  storeDir: string,
  source: "cli" | "ide",
  conversationId: string,
): Promise<number | undefined> {
  const fileName = `${conversationId}.${source === "cli" ? "db" : "pb"}`;
  try {
    return (await fs.stat(path.join(storeDir, "conversations", fileName))).mtimeMs;
  } catch {
    return undefined;
  }
}

async function mapSummaryRow(
  row: Record<string, unknown>,
  source: "cli" | "ide",
  storeDir: string,
): Promise<{ conversationId: string; entry: VaultSessionEntry } | null> {
  const conversationId = asString(row.conversation_id);
  if (!conversationId || !isSafeAntigravityConversationId(conversationId)) {
    return null;
  }
  const rawTitle = strField(row.title) ?? strField(row.preview) ?? "";
  const cleanedTitle = cleanAntigravityUserText(rawTitle) ?? rawTitle;
  const sessionId = formatAntigravitySessionId(source, conversationId);
  const agent = strField(row.agent_name);
  const sessionPath = await resolveAntigravityTranscriptPath(storeDir, conversationId);

  return {
    conversationId,
    entry: {
      id: formatEntryId("antigravity", sessionId),
      agent: "antigravity",
      sessionId,
      title: boundedPreview(cleanedTitle),
      cwd: parseAntigravityWorkspaceCwd(row.workspace_uris),
      modified:
        parseAntigravityTimestamp(row.last_modified_time) ??
        (await conversationFileMtime(storeDir, source, conversationId)) ??
        0,
      flags: {
        ...(agent ? { agent } : {}),
      },
      source,
      canResume: source === "cli",
      ...(sessionPath ? { sessionPath } : {}),
    },
  };
}

interface StoreReadOutcome {
  ok: boolean;
  failed: boolean;
  rows: Record<string, unknown>[];
}

async function querySummaryStore(
  dbPath: string,
  sql: string,
  readSqliteFn: typeof readSqlite,
): Promise<StoreReadOutcome> {
  const res = await readSqliteFn(dbPath, sql);
  if (res.status === "ok") {
    return { ok: true, failed: false, rows: res.rows };
  }
  if (res.status === "query-error" || res.status === "db-unreachable") {
    return { ok: false, failed: true, rows: [] };
  }
  // `no-db` or `no-sqlite3`: store simply not present on this machine.
  return { ok: false, failed: false, rows: [] };
}

export async function readAntigravitySessions(
  options: AntigravityReaderOptions = {},
  prev?: ReaderListCache,
): Promise<ReaderResultWithState> {
  const { cliDir, cliDbPath, ideDir, ideDbPath, readSqliteFn } = resolvePaths(options);

  // The conversations dir mtime moves when a CLI conversation is added or removed,
  // which changes ownership without necessarily touching either summary DB.
  const sources = await stampStoreFiles([
    ...storeFilePaths(cliDbPath),
    ...storeFilePaths(ideDbPath),
    cliConversationsDir(cliDir),
  ]);
  if (
    prev?.kind === "store" &&
    Object.keys(sources).length > 0 &&
    sameStamps(prev.sources, sources) &&
    // Losing read access changes no stamp; reusing the list would keep offering Resume.
    (await cliOwnershipReadable(cliDir))
  ) {
    const u = prev.unreadable ?? 0;
    return {
      entries: prev.entries,
      unreadable: u,
      cache: { kind: "store", sources, entries: prev.entries, unreadable: u },
    };
  }

  const [cliOutcome, ideOutcome] = await Promise.all([
    readCliOwnership(cliDir).then((ownership) => queryOwnedCliSummaries(cliDbPath, ownership, readSqliteFn)),
    querySummaryStore(ideDbPath, listSummariesSql(), readSqliteFn),
  ]);

  const failed = cliOutcome.failed || ideOutcome.failed;
  const entries: VaultSessionEntry[] = [];
  const seenCliIds = new Set<string>();
  let unreadable = (cliOutcome.failed ? 1 : 0) + (ideOutcome.failed ? 1 : 0);

  const cliMapped = await Promise.all(cliOutcome.rows.map((r) => mapSummaryRow(r, "cli", cliDir)));
  for (const item of cliMapped) {
    if (item) {
      seenCliIds.add(item.conversationId);
      entries.push(item.entry);
    } else {
      unreadable++;
    }
  }

  const ideMapped = await Promise.all(ideOutcome.rows.map((r) => mapSummaryRow(r, "ide", ideDir)));
  for (const item of ideMapped) {
    if (!item) {
      unreadable++;
    } else if (!seenCliIds.has(item.conversationId)) {
      entries.push(item.entry);
    }
  }

  entries.sort((a, b) => b.modified - a.modified);
  const bounded = entries.slice(0, ROW_LIMIT);
  // Empty `sources` ensures a failed store is retried on the next refresh cycle.
  const cacheSources = !failed && (cliOutcome.ok || ideOutcome.ok) ? sources : {};
  return {
    entries: bounded,
    unreadable,
    cache: { kind: "store", sources: cacheSources, entries: bounded, unreadable },
  };
}

export async function lookupAntigravityEntry(
  sessionId: string,
  options: AntigravityReaderOptions = {},
): Promise<VaultEntryLookup> {
  const parsed = parseAntigravitySessionId(sessionId);
  if (!parsed) {
    return { status: "absent" };
  }
  const { cliDir, cliDbPath, ideDir, ideDbPath, readSqliteFn } = resolvePaths(options);
  const storeDir = parsed.source === "ide" ? ideDir : cliDir;
  const dbPath = parsed.source === "ide" ? ideDbPath : cliDbPath;

  if (parsed.source === "cli") {
    const owned = await cliOwnsConversation(cliDir, parsed.conversationId);
    if (owned === "not-owned") {
      return { status: "absent" };
    }
    if (owned === "unknown") {
      return { status: "unknown" };
    }
  }
  const sql = `SELECT ${SUMMARY_COLUMNS} FROM conversation_summaries WHERE conversation_id = '${parsed.conversationId}' LIMIT 1`;
  const result = await readSqliteFn(dbPath, sql);
  if (result.status === "ok") {
    if (result.rows.length === 0) {
      return { status: "absent" };
    }
    const mapped = await mapSummaryRow(result.rows[0], parsed.source, storeDir);
    return mapped ? { status: "found", entry: mapped.entry } : { status: "unknown" };
  }
  return result.status === "no-db" ? { status: "absent" } : { status: "unknown" };
}

// ── Transcript detail & raw-record decoding ──────────────────────────────────

function unwrapCompactArgValue(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") {
        return parsed;
      }
    } catch {
      // Keep raw string when it is not a JSON-encoded string literal.
    }
  }
  return value;
}

function normalizeToolArgs(rawArgs: unknown): Record<string, unknown> {
  const rec = asRecord(rawArgs);
  if (!rec) {
    return {};
  }
  const normalized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    normalized[k] = unwrapCompactArgValue(v);
  }
  return normalized;
}

function lineDelta(oldStr: unknown, newStr: unknown): { added: number; removed: number } | undefined {
  if (typeof oldStr !== "string" || typeof newStr !== "string") {
    return undefined;
  }
  const oldLines = oldStr === "" ? 0 : oldStr.split("\n").length;
  const newLines = newStr === "" ? 0 : newStr.split("\n").length;
  const added = Math.max(0, newLines - oldLines);
  const removed = Math.max(0, oldLines - newLines);
  return added === 0 && removed === 0 ? undefined : { added, removed };
}

function formatAntigravityToolName(name: string): string {
  switch (name) {
    case "read_file":
      return "Read";
    case "edit_file":
      return "Edit";
    case "write_file":
      return "Write";
    case "run_command":
      return "Bash";
    case "search_web":
      return "WebSearch";
    case "update_steps":
      return "Steps";
    default:
      return name;
  }
}

function antigravityToolLabel(name: string, args: Record<string, unknown>): string | undefined {
  switch (name) {
    case "read_file":
    case "edit_file":
    case "write_file":
      return strField(args.Path) ?? strField(args.file_path);
    case "run_command":
      return strField(args.CommandLine) ?? strField(args.toolSummary);
    case "search_web":
      return strField(args.query);
    default: {
      for (const value of Object.values(args)) {
        const s = strField(value);
        if (s) {
          return s;
        }
      }
      return undefined;
    }
  }
}

function antigravityQuestionItem(
  args: Record<string, unknown>,
  timestamp: number,
): Extract<VaultTimelineItem, { kind: "question" }> | null {
  const rawQuestions = Array.isArray(args.questions) ? args.questions : [];
  const pairs: QuestionPair[] = [];
  for (const item of rawQuestions) {
    const q = asRecord(item);
    const prompt = strField(q?.question);
    if (!prompt) {
      continue;
    }
    const rawOpts = Array.isArray(q?.options)
      ? q.options.map((opt) => (typeof opt === "string" ? { label: opt } : opt))
      : [];
    const options = buildQuestionOptions(rawOpts, new Set());
    pairs.push({
      prompt: truncate(prompt),
      ...(options.length > 0 ? { options } : {}),
    });
  }
  return pairs.length > 0 ? { kind: "question", questions: pairs, timestamp } : null;
}

function mapChildStatus(raw: unknown): "running" | "completed" | "failed" | undefined {
  const status = strField(raw);
  if (!status) {
    return undefined;
  }
  if (status.includes("RUNNING")) {
    return "running";
  }
  if (status.includes("IDLE") || status.includes("DONE") || status.includes("COMPLETED")) {
    return "completed";
  }
  if (status.includes("ERROR") || status.includes("FAILED") || status.includes("KILLED")) {
    return "failed";
  }
  return undefined;
}

/**
 * Pure classifier: decode retained Antigravity JSONL step records into bounded
 * `DetailParts` (messages, thinking, tool calls, questions, and correlated subagents).
 */
function subagentTypeName(rawArgs: unknown): string {
  return strField(normalizeToolArgs(rawArgs).TypeName) ?? "subagent";
}

/**
 * No stable spawn id links an `invoke_subagent` call to its child row, so a type is
 * linked only when the whole transcript has exactly one call and one child of it; any
 * other pairing could open another invocation's transcript.
 */
function uniqueSubagentPairs(
  records: Record<string, unknown>[],
  children: AntigravityChildStub[],
): Map<string, AntigravityChildStub> {
  const calls = new Map<string, number>();
  for (const rec of records) {
    if (rec?.type !== "PLANNER_RESPONSE" || !Array.isArray(rec.tool_calls)) {
      continue;
    }
    for (const rawCall of rec.tool_calls) {
      const call = asRecord(rawCall);
      if (call && strField(call.name) === "invoke_subagent") {
        const type = subagentTypeName(call.args);
        calls.set(type, (calls.get(type) ?? 0) + 1);
      }
    }
  }
  const pairs = new Map<string, AntigravityChildStub>();
  for (const [type, count] of calls) {
    const matching = children.filter((child) => child.agent === type);
    if (count === 1 && matching.length === 1) {
      pairs.set(type, matching[0]);
    }
  }
  return pairs;
}

export function classifyAntigravityRecords(
  records: Record<string, unknown>[],
  opts: { limit?: number; childStubs?: AntigravityChildStub[]; recordsTruncated?: boolean } = {},
): DetailParts {
  const unclaimedChildren = [...(opts.childStubs ?? [])];
  const childForType = opts.recordsTruncated ? new Map() : uniqueSubagentPairs(records, unclaimedChildren);
  let firstPrompt: string | undefined;
  let latestMessage: VaultSessionDetail["latestMessage"];
  const activity: VaultActivityStep[] = [];
  const timeline: VaultTimelineItem[] = [];
  let messageCount = 0;
  let toolCount = 0;
  let subagentCount = 0;
  let tokenCount = 0;
  let sawTokens = false;

  for (const rec of records) {
    if (!rec || typeof rec !== "object") {
      continue;
    }
    if (rec.type === "__vault_gap__") {
      timeline.push({ kind: "gap" });
      continue;
    }
    const type = strField(rec.type);
    const ts = parseAntigravityTimestamp(rec.created_at) ?? 0;
    const lineRef =
      typeof rec.__vault_line_no__ === "number" && Number.isSafeInteger(rec.__vault_line_no__)
        ? String(rec.__vault_line_no__)
        : undefined;

    if (type === "USER_INPUT") {
      const rawContent = typeof rec.content === "string" ? rec.content : "";
      const cleaned = cleanAntigravityUserText(rawContent);
      if (!cleaned) {
        continue;
      }
      messageCount++;
      if (firstPrompt === undefined) {
        firstPrompt = truncate(cleaned);
      }
      latestMessage = { role: "user", text: truncate(cleaned), timestamp: ts };
      timeline.push({
        kind: "message",
        role: "user",
        text: truncateRich(cleaned, MAX_MESSAGE_TEXT),
        timestamp: ts,
        ...(lineRef ? { msgRef: lineRef } : {}),
      });
      continue;
    }

    if (type !== "PLANNER_RESPONSE") {
      continue;
    }

    messageCount++;
    const model = strField(rec.model);
    const inputTokens = finiteNumberOrZero(rec.input_tokens) + finiteNumberOrZero(rec.cache_read_tokens);
    const outputTokens = finiteNumberOrZero(rec.output_tokens);
    let msgTokens: VaultMessageTokens | undefined;
    if (inputTokens > 0 || outputTokens > 0) {
      sawTokens = true;
      tokenCount += inputTokens + outputTokens;
      msgTokens = { input: inputTokens, output: outputTokens };
    }

    const thinking = typeof rec.thinking === "string" ? rec.thinking.trim() : "";
    if (thinking) {
      timeline.push({
        kind: "thinking",
        text: truncateRich(thinking, MAX_MESSAGE_TEXT),
        timestamp: ts,
      });
    }

    const content = typeof rec.content === "string" ? rec.content.trim() : "";
    if (content) {
      latestMessage = { role: "assistant", text: truncate(content), timestamp: ts };
      timeline.push({
        kind: "message",
        role: "assistant",
        text: normalizeRich(content),
        timestamp: ts,
        ...(model ? { model } : {}),
        ...(msgTokens ? { tokens: msgTokens } : {}),
        ...(lineRef ? { msgRef: lineRef } : {}),
      });
    }

    const toolCalls = Array.isArray(rec.tool_calls) ? rec.tool_calls : [];
    for (const rawCall of toolCalls) {
      const call = asRecord(rawCall);
      if (!call) {
        continue;
      }
      const toolName = strField(call.name) ?? "tool";
      const args = normalizeToolArgs(call.args);

      if (toolName === "invoke_subagent") {
        subagentCount++;
        const agentType = subagentTypeName(call.args);
        const role = strField(args.Role);
        const prompt = strField(args.Prompt);
        const step: VaultActivityStep = {
          kind: "subagent",
          name: agentType,
          ...(role ? { title: truncate(role) } : {}),
          ...(prompt ? { prompt: truncate(prompt) } : {}),
        };
        activity.push(step);

        const matched = childForType.get(agentType);
        if (matched) {
          childForType.delete(agentType);
          unclaimedChildren.splice(unclaimedChildren.indexOf(matched), 1);
        }
        if (matched) {
          timeline.push({
            kind: "subagentSession",
            entryId: matched.entryId,
            title: role ? truncate(role) : matched.title,
            ...(matched.firstMessage ? { firstMessage: matched.firstMessage } : {}),
            agent: matched.agent ?? agentType,
            ...(prompt ? { prompt: truncate(prompt) } : {}),
            ...(matched.status ? { status: matched.status } : {}),
            timestamp: ts || matched.timestamp,
          });
        } else {
          timeline.push(step);
        }
        continue;
      }

      toolCount++;
      if (toolName === "ask_question") {
        const question = antigravityQuestionItem(args, ts);
        if (question) {
          timeline.push(question);
          continue;
        }
      }

      const label = antigravityToolLabel(toolName, args);
      const diff = toolName === "edit_file" ? lineDelta(args.Target, args.Replacement) : undefined;
      const step: VaultActivityStep = {
        kind: "tool",
        tool: formatAntigravityToolName(toolName),
        ...(label ? { detail: truncate(label) } : {}),
        ...(diff ? { diff } : {}),
      };
      activity.push(step);
      timeline.push(step);
    }
  }

  for (const leftover of unclaimedChildren) {
    subagentCount++;
    timeline.push({
      kind: "subagentSession",
      entryId: leftover.entryId,
      title: leftover.title,
      ...(leftover.firstMessage ? { firstMessage: leftover.firstMessage } : {}),
      ...(leftover.agent ? { agent: leftover.agent } : {}),
      ...(leftover.status ? { status: leftover.status } : {}),
      timestamp: leftover.timestamp,
    });
  }

  const bounded = boundTimeline(timeline, opts.limit);
  return {
    firstPrompt,
    recentActivity: boundActivity(activity),
    latestMessage,
    timeline: bounded.timeline,
    ...(bounded.truncated ? { truncated: true } : {}),
    stats: {
      messageCount,
      toolCount,
      subagentCount,
      ...(sawTokens && tokenCount > 0 ? { tokenCount } : {}),
    },
  };
}

async function querySessionAndChildren(
  dbPath: string,
  source: "cli" | "ide",
  conversationId: string,
  withSnapshotFn: typeof withSqliteSnapshot,
): Promise<{ exists: boolean; children: AntigravityChildStub[]; childrenOmitted: boolean } | null> {
  const rowSql = `SELECT conversation_id FROM conversation_summaries WHERE conversation_id = '${conversationId}' LIMIT 1`;
  const childrenSql = `SELECT ${SUMMARY_COLUMNS}
    FROM conversation_summaries
    WHERE parent_conversation_id = '${conversationId}'
    ORDER BY last_modified_time ASC
    LIMIT ${CHILD_LIMIT}`;
  const childProbeSql = `SELECT conversation_id
    FROM conversation_summaries
    WHERE parent_conversation_id = '${conversationId}'
    LIMIT 1 OFFSET ${CHILD_LIMIT}`;

  const snap = await withSnapshotFn(dbPath, async (s) => {
    const [rowRes, childRes, probeRes] = await Promise.all([
      s.query(rowSql),
      s.query(childrenSql),
      s.query(childProbeSql),
    ]);
    return { rowRes, childRes, probeRes };
  });

  if (snap.status === "no-db") {
    return { exists: false, children: [], childrenOmitted: false };
  }
  if (snap.status !== "ok") {
    return null;
  }
  const { rowRes, childRes, probeRes } = snap.value;
  if (rowRes.status !== "ok" || childRes.status !== "ok" || probeRes.status !== "ok") {
    return null;
  }

  const children: AntigravityChildStub[] = [];
  for (const row of childRes.rows) {
    const childId = asString(row.conversation_id);
    if (!childId || !isSafeAntigravityConversationId(childId)) {
      continue;
    }
    const childSessionId = formatAntigravitySessionId(source, childId);
    const rawTitle = strField(row.title) ?? strField(row.preview) ?? childId;
    const rawPreview = strField(row.preview);
    children.push({
      entryId: formatEntryId("antigravity", childSessionId),
      conversationId: childId,
      title: truncate(cleanAntigravityUserText(rawTitle) ?? rawTitle),
      ...(rawPreview ? { firstMessage: truncate(cleanAntigravityUserText(rawPreview) ?? rawPreview) } : {}),
      ...(strField(row.agent_name) ? { agent: strField(row.agent_name) } : {}),
      ...(mapChildStatus(row.status) ? { status: mapChildStatus(row.status) } : {}),
      timestamp: parseAntigravityTimestamp(row.last_modified_time) ?? 0,
    });
  }

  return {
    exists: rowRes.rows.length > 0,
    children,
    childrenOmitted: probeRes.rows.length > 0,
  };
}

export async function readAntigravityDetail(
  sessionId: string,
  options: AntigravityReaderOptions = {},
  limit?: number,
): Promise<VaultSessionDetail | null> {
  const parsed = parseAntigravitySessionId(sessionId);
  if (!parsed) {
    return null;
  }
  const { cliDir, cliDbPath, ideDir, ideDbPath } = resolvePaths(options);
  const storeDir = parsed.source === "ide" ? ideDir : cliDir;
  const dbPath = parsed.source === "ide" ? ideDbPath : cliDbPath;
  const entryId = formatEntryId("antigravity", sessionId);
  const withSnapshotFn = options.withSqliteSnapshotFn ?? withPrimarySqliteSnapshot;

  const [transcriptPath, dbMeta] = await Promise.all([
    resolveAntigravityTranscriptPath(storeDir, parsed.conversationId),
    querySessionAndChildren(dbPath, parsed.source, parsed.conversationId, withSnapshotFn),
  ]);

  if (!transcriptPath) {
    if (dbMeta?.exists) {
      return limitedDetail(entryId, TRANSCRIPT_MISSING_REASON);
    }
    return null;
  }

  const buffer = createBoundedRecordBuffer();
  try {
    for await (const { record, lineNo } of streamJsonlObjects(transcriptPath)) {
      buffer.push({ ...record, __vault_line_no__: lineNo });
    }
  } catch {
    return dbMeta?.exists ? limitedDetail(entryId, TRANSCRIPT_MISSING_REASON) : null;
  }

  const { records, truncated } = buffer.result();
  const parts = classifyAntigravityRecords(records, {
    limit,
    childStubs: dbMeta?.children ?? [],
    recordsTruncated: truncated,
  });
  const omitted = truncated || dbMeta?.childrenOmitted === true;
  return finalizeDetail(entryId, parts, sourceVerdict(omitted));
}

export async function readAntigravityMessageRecord(
  sessionId: string,
  msgRef: string,
  options: AntigravityReaderOptions = {},
  maxBytes = MAX_RECORD_BYTES,
): Promise<RecordLineResult> {
  const parsed = parseAntigravitySessionId(sessionId);
  if (!parsed || !/^[1-9]\d*$/.test(msgRef)) {
    return { ok: false, reason: "not-found" };
  }
  const targetLine = Number(msgRef);
  if (!Number.isSafeInteger(targetLine)) {
    return { ok: false, reason: "not-found" };
  }
  const { cliDir, ideDir } = resolvePaths(options);
  const storeDir = parsed.source === "ide" ? ideDir : cliDir;
  const transcriptPath = await resolveAntigravityTranscriptPath(storeDir, parsed.conversationId);
  if (!transcriptPath) {
    return { ok: false, reason: "not-found" };
  }
  return findRecordLine(transcriptPath, (_rec, lineNo) => lineNo === targetLine, maxBytes, { lineNo: targetLine });
}
