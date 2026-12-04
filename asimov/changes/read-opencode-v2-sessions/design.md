# Design: read-opencode-v2-sessions

Evidence: opencode `a0a2acde0` (2.4.4 line): `packages/core/src/session/sql.ts:28-128` (tables), `packages/schema/src/session-message.ts` (row shapes), `packages/core/src/session/projector.ts:502-721` (parts), `packages/core/src/database/v1-migration.bun.ts:611-684` (copy). Cross-check: [docs/research/20261204-opencode-v2-terminal-integration.md](../../../docs/research/20261204-opencode-v2-terminal-integration.md) Q6. Orca lists both stores without dedupe, and its reader still assumes inline content.

## Decisions

### D1: One entry per session id; the 1.x copy wins only when strictly newer

#### Contract

The 2.x store is in play exactly when `session_v2` exists in the snapshot (`sqlite_master`). The installed CLI version is not consulted.

- **Two copies of one id:** the vault serves the 2.x copy unless the 1.x copy's `time_updated` is strictly greater. That case means the user went back to 1.x after upgrading.
- **Exclusion is pushed into SQL:** the 1.x list query skips rows that a 2.x copy supersedes (`NOT EXISTS (SELECT 1 FROM session_v2 v WHERE v.id = s.id AND v.time_updated >= s.time_updated)`), and the 2.x query applies the converse. The two result sets are disjoint before merging.
- **Other filters:** both queries keep the root filter (`parent_id IS NULL OR ''`) and `time_archived IS NULL`.
- **Merge:** merged by `time_updated DESC` and capped at the existing `ROW_LIMIT`.
- **Same rule everywhere:** point lookup, detail, message record and rename resolve the serving store for an id by this rule.

#### Rationale

The migration copies rows with their ids and `time_updated` and never deletes 1.x rows (`v1-migration.bun.ts:611-684`). A 2.x copy can only move forward from the copied value. So "1.x strictly newer" identifies post-downgrade use and nothing else. Archiving in 2.x never resurrects the frozen 1.x copy.

Resolving the winner before the archive filter is required. Filtering archived rows first would let an archived 2.x session fall back to its stale, unarchived 1.x copy.

Store presence beats a CLI probe here. The data is what we display, and a downgraded user's 2.x table stays behind.

### D2: Mapping a 2.x session row to an entry

#### Contract

- `title` is nullable. A null, empty or `New session…` title falls back to the earliest `session_message` of `type = 'user'` (`data.text`), as 1.x does.
- `model` is the JSON column `{providerID, id, variant?}` → `providerID/id`. When it is absent, the latest `type = 'assistant'` message's `data.model` is used.
- `agent` is the `agent` column, else that assistant message's `data.agent`.
- `cwd` = `directory`, `modified` = `time_updated`.
- A 2.x subagent child's title is the subagent `description` with no `(@agent subagent)` suffix (`core/src/tool/plugin/subagent.ts:145-149`). Its agent is the `agent` column.

#### Rationale

Column shapes come from `core/src/session/sql.ts:31-77`. The role lives in `session_message.type`, not in the JSON.

### D3: Reading 2.x detail and message records

#### Contract

- **Messages:** `session_message` rows ordered by `seq`, using the same head ∪ tail windows and the same one-row-past-capacity omission probes as 1.x, all inside one snapshot.
- **Assistant content:** `session_part` rows ordered by `(message_id, ordinal)`. A legacy assistant row with no parts falls back to its inline `data.content`.
- **Counted types:** only `user` (`data.text`) and `assistant` (`text`, `reasoning`, `tool` content) count toward messages, `firstPrompt` and `latestMessage`. `synthetic`, `system`, `compaction`, `idle`, `skill`, `shell` and the `*-switched` markers are excluded.
- **Tools:** a tool's label and input come from `state.input`. Question answers come from its `metadata` as in 1.x. The `subagent` tool's `description` matches a child stub by exact title.
- **Tokens:** `input + output + reasoning + cache.read + cache.write` from assistant `data.tokens`.
- **Children:** `session_v2` rows with `parent_id = id`, bounded by `CHILD_LIMIT` with its probe.
- **Message refs:** `session_message.id` values.

The 2.x mapper lives beside the 1.x mapper and produces the same `DetailParts`/record types. The 1.x mapper stays unchanged.

#### Rationale

Since migration `20261029002625_session_part`, each assistant part is its own row. The message keeps `content: []` (`projector.ts:562,618-694`), but legacy inline rows can remain (`projector.ts:621`). Orca reads only the inline content, which current 2.x leaves empty.

### D4: Renaming a 2.x-served session uses the sidecar

#### Contract

The native title write targets only the 1.x `session` table, and only when D1 serves the 1.x copy. For a 2.x-served id it reports "not written", so the existing sidecar fallback applies. Nothing writes to any 2.x table.

#### Rationale

2.x is event-sourced. A title is a projection of `session.renamed` (`core/src/session/projector.ts:1049`), so a raw UPDATE is outside the event log and can be overwritten or never reach other 2.x clients. The sidecar path already exists for failed native writes (specs/vault-session-rename).

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| 2.x shape drift | A later 2.x release changes JSON fields or tables; no 2.x store on this machine | Fixture built from `a0a2acde0` DDL; malformed rows are counted unreadable, as in 1.x; `session_v2` absence → 1.x-only path |
| List query growth | The `NOT EXISTS` probe runs per 1.x row on large DBs (2447 sessions locally) | `session_v2.id` is the primary key → indexed point probe; both queries stay `LIMIT ROW_LIMIT` |
| Detail cost | Parts are now per-row on 2.x; long sessions have many | Same head/tail part windows and omission probes as 1.x (D3) |
| Duplicates | Both copies listed (Orca's behaviour) | D1 disjoint queries + test |
