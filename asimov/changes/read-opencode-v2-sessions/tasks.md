## 1. List

- [x] 1_1 List 2.x sessions from `session_v2` — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2list.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers exit 0
  - **Deps**: none
  - **Refs**: specs/agent-session-index/spec.md#read-opencode-sessions, design.md#d2-mapping-a-2-x-session-row-to-an-entry
  - **Acceptance**:
    - Outcome: A 2.x-schema store lists its root sessions with title fallback, model and agent mapped.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2list.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeV2.ts`, `src/vault/readers/__fixtures__/opencodeV2Store.ts` (store built from opencode `a0a2acde0` DDL), `src/vault/readers/opencodeReader.v2list.test.ts`, `src/vault/readers/opencodeReader.test.ts` (its stub answers the new table probe as a 1.x store).

- [x] 1_2 List each session id once across both stores — verified: pnpm exec vitest run src/vault/readers/opencodeReader.dedupe.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers exit 0
  - **Deps**: 1_1
  - **Refs**: specs/agent-session-index/spec.md#one-opencode-entry-per-session-id, design.md#d1-one-entry-per-session-id-the-1-x-copy-wins-only-when-strictly-newer
  - **Acceptance**:
    - Outcome: A migrated id appears once, from 2.x unless the 1.x copy is strictly newer.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.dedupe.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeReader.dedupe.test.ts`.

- [x] 1_3 Hide archived sessions — verified: pnpm exec vitest run src/vault/readers/opencodeReader.archived.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers exit 0
  - **Deps**: 1_2
  - **Refs**: specs/agent-session-index/spec.md#archived-opencode-sessions-are-not-listed, design.md#d1-one-entry-per-session-id-the-1-x-copy-wins-only-when-strictly-newer
  - **Acceptance**:
    - Outcome: Sessions archived in their serving store are absent from the list on 1.x and 2.x.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.archived.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeReader.archived.test.ts`.

- [x] 1_4 Read this machine's real OpenCode store — verified: OPENCODE_REAL_DB=1 pnpm exec vitest run src/vault/readers/opencodeReader.installed.test.ts && pnpm exec biome check src/vault/readers/opencodeReader.installed.test.ts exit 0
  - **Deps**: 1_3
  - **Refs**: specs/agent-session-index/spec.md#{read-opencode-sessions, archived-opencode-sessions-are-not-listed}
  - **Acceptance**:
    - Outcome: The real local opencode.db lists sessions and none of its archived ids.
    - Verify: command OPENCODE_REAL_DB=1 pnpm exec vitest run src/vault/readers/opencodeReader.installed.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.installed.test.ts` is skipped unless `OPENCODE_REAL_DB=1`.

- [x] 1_5 Resolve a 2.x session by id — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2lookup.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers exit 0
  - **Deps**: 1_3
  - **Refs**: design.md#d1-one-entry-per-session-id-the-1-x-copy-wins-only-when-strictly-newer
  - **Acceptance**:
    - Outcome: Point lookup by id returns the entry from its serving store.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2lookup.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeReader.v2lookup.test.ts`, `src/vault/readers/opencodeReader.test.ts` (lookup now probes the store tables first).

## 2. Detail

- [x] 2_1 Preview a 2.x session's messages and tools — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2detail.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers && pnpm exec vitest run src/vault/readers/opencodeReader.detail.test.ts src/vault/readers/opencodeReader.test.ts exit 0
  - **Deps**: 3_1
  - **Refs**: specs/vault-session-preview/spec.md#opencode-2-session-detail, design.md#d3-reading-2-x-detail-and-message-records
  - **Acceptance**:
    - Outcome: A 2.x detail shows first prompt, latest reply, tool steps and tokens from part rows.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2detail.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeV2.ts`, `src/vault/readers/opencodeReader.v2detail.test.ts`, `src/vault/readers/opencodeReader.detail.test.ts` (its snapshot shim answers the new table probe as a 1.x store).

- [x] 2_2 Read legacy inline assistant content — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2inline.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers && pnpm exec vitest run src/vault/readers/opencodeReader.v2detail.test.ts exit 0
  - **Deps**: 2_1
  - **Refs**: specs/vault-session-preview/spec.md#opencode-2-session-detail, design.md#d3-reading-2-x-detail-and-message-records
  - **Acceptance**:
    - Outcome: An assistant message with no part rows previews its inline content.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2inline.test.ts
  - **Plan**: `src/vault/readers/opencodeV2.ts`, `src/vault/readers/opencodeReader.v2inline.test.ts`.

- [x] 2_3 Embed 2.x subagent children — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2children.test.ts && pnpm exec biome check src/vault/readers/opencodeReader.v2children.test.ts exit 0
  - **Deps**: 2_2
  - **Refs**: specs/vault-session-preview/spec.md#opencode-2-session-detail, design.md#d2-mapping-a-2-x-session-row-to-an-entry
  - **Acceptance**:
    - Outcome: Direct `session_v2` children appear as subagent stubs matched to their subagent tool call.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2children.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeV2.ts`, `src/vault/readers/opencodeReader.v2children.test.ts`.

- [x] 2_4 Mark an over-window 2.x detail partial — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2window.test.ts && pnpm exec biome check src/vault/readers/opencodeReader.v2window.test.ts exit 0
  - **Deps**: 2_3
  - **Refs**: specs/vault-session-preview/spec.md#opencode-2-session-detail, design.md#d3-reading-2-x-detail-and-message-records
  - **Acceptance**:
    - Outcome: A 2.x session exceeding the windows keeps head and tail and reports partial.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2window.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeReader.v2window.test.ts`.

- [x] 2_5 Open a 2.x message record — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2record.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers && pnpm exec vitest run src/vault/readers/opencodeReader.detail.test.ts src/vault/readers/opencodeReader.v2detail.test.ts exit 0
  - **Deps**: 2_4
  - **Refs**: design.md#d3-reading-2-x-detail-and-message-records
  - **Acceptance**:
    - Outcome: A 2.x message ref returns that message's full record.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2record.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeReader.v2record.test.ts`, `src/vault/readers/opencodeReader.detail.test.ts` (its record stubs answer the new table probe as a 1.x store).

## 3. Rename

- [x] 3_1 Rename a 2.x session through the sidecar — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2rename.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers && pnpm exec vitest run src/vault/readers/opencodeReader.rename.test.ts exit 0
  - **Deps**: 1_5
  - **Refs**: specs/vault-session-rename/spec.md#opencode-2-sessions-rename-through-the-sidecar, design.md#d4-renaming-a-2-x-served-session-uses-the-sidecar
  - **Acceptance**:
    - Outcome: Renaming a 2.x-served session writes no OpenCode table and reports not written.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2rename.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeReader.v2rename.test.ts`.

## 4. Review remediation

- [x] 4_1 Close round-1 findings — verified: pnpm exec vitest run src/vault/readers/opencodeReader.snapshot.test.ts src/vault/readers/opencodeReader.v2rename.test.ts src/vault/readers/opencodeReader.rename.test.ts src/vault/readers/opencodeReader.v2inline.test.ts src/vault/readers/opencodeReader.v2children.test.ts src/vault/readers/opencodeReader.v2window.test.ts src/vault/messageText.test.ts src/vault/VaultCacheStore.test.ts && pnpm run check-types && pnpm exec biome check src/vault && pnpm exec vitest run src/vault src/providers exit 0
  - **Deps**: 2_5
  - **Refs**: .reviews/round-1.md#F001-F007, design.md#d1-one-entry-per-session-id-the-1-x-copy-wins-only-when-strictly-newer, design.md#d3-reading-2-x-detail-and-message-records
  - **Acceptance**:
    - Outcome: F001-F007 are fixed: store selection is atomic with each read or write, cached pre-change entries are rebuilt, 2.x records continue and hand off, mixed content, exact-only correlation, D1 children and seq-ordered part windows.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.snapshot.test.ts src/vault/readers/opencodeReader.v2rename.test.ts src/vault/readers/opencodeReader.rename.test.ts src/vault/readers/opencodeReader.v2inline.test.ts src/vault/readers/opencodeReader.v2children.test.ts src/vault/readers/opencodeReader.v2window.test.ts src/vault/messageText.test.ts src/vault/VaultCacheStore.test.ts
  - **Plan**: `src/vault/readers/opencodeReader.ts`, `src/vault/readers/opencodeV2.ts`, `src/vault/sqlite.ts`, `src/vault/cacheTypes.ts`, `src/vault/messageText.ts`, `src/vault/readers/opencodeReader.snapshot.test.ts`, `src/vault/readers/opencodeReader.v2rename.test.ts`, `src/vault/readers/opencodeReader.rename.test.ts`, `src/vault/readers/opencodeReader.v2inline.test.ts`, `src/vault/readers/opencodeReader.v2children.test.ts`, `src/vault/readers/opencodeReader.v2window.test.ts`, `src/vault/messageText.test.ts`, `src/vault/VaultCacheStore.test.ts`.

- [x] 4_2 Close round-2 findings — verified: pnpm exec vitest run src/vault/readers/opencodeReader.v2inline.test.ts && pnpm run check-types && pnpm exec biome check src/vault/readers && pnpm exec vitest run src/vault/readers exit 0
  - **Deps**: 4_1
  - **Refs**: .reviews/round-2.md#F004, design.md#d3-reading-2-x-detail-and-message-records
  - **Acceptance**:
    - Outcome: A 2.x message's parts preview in ordinal order even when a carried part is timestamped earlier.
    - Verify: command pnpm exec vitest run src/vault/readers/opencodeReader.v2inline.test.ts
  - **Plan**: `src/vault/readers/opencodeV2.ts`, `src/vault/readers/opencodeReader.v2inline.test.ts`.
