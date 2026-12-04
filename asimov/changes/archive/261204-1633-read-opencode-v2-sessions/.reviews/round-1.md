# Review round 1
- Date: 2026-12-04
- Cycle: 1
- Mode: discovery
- Head: cae77214fc8b056f2911c82f155a738ee218b56f
- Dirty: yes; tracked analytics.json and unrelated untracked docs were outside the explicit commit-range review; no dirty production source was included
- Reviewable-lines: 428
- Specialists: 5; frontend skipped (no browser/UI change), reuse skipped (the funded adapter deliberately reuses the existing mapper and no material duplicate owner was found)
- Coverage: Full changed production diff, approved D1-D4/specs/tasks, support tests/fixture, exact OpenCode a0a2acde0 DDL/migration sources, cache/continuation consumers, recorded verify-status, and list/lookup/detail/record/rename boundaries. Recorded Verify Gate passed check-types, Biome, unit tests, and the real 1.x store; broad gates were not rerun. No real 2.x store exists locally. Isolated scratch fixtures reproduced F002-F007 and were removed; the live-migration interleaving for F001 has no retained executable witness. Frontend and reuse had no material risk assignment.
- Verdict: REJECT
- Blocking: 7
- Warnings: 0
- Suggestions: 0

### F001
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-data-security; asm-review-logic; chair
- Class: feature
- File: src/vault/readers/opencodeReader.ts:340
- Title: Serving-store selection is not atomic with dependent reads and writes
- Evidence: Invariant: schema and D1 winner selection must be bound to the operation that consumes it. List probes at 374 then reads at 380, lookup probes at 424 then reads at 432, record resolves through separate reads at 810 then reads payload at 820, and rename probes at 340 then writes at 350. A migration or competing store write between those calls can change the available table or winner. The rename path omits the NOT EXISTS guard when the first probe saw only 1.x; upstream migration then creates/copies a tied 2.x winner, yet the later UPDATE still changes the losing 1.x row and reports success. TerminalViewProvider.ts:644-648 clears the sidecar on that success. Boundary inventory: affected list, lookup, record, rename; detail is verified-safe because lines 923-939 keep selection and reads in one snapshot.
- Impact: A refresh/lookup can serve the frozen copy, Raw copy can return a record from the losing store, and a rename can mutate the losing 1.x table, clear the sidecar, and leave the visible 2.x title unchanged.
- Reach: 1. A user renames a legacy root session. 2. The probe sees only 1.x. 3. OpenCode commits session_v2 and copies the same id with a tied timestamp. 4. The unguarded UPDATE changes only the now-losing 1.x row and returns success. 5. The caller clears the sidecar, so the requested name is lost from the served session.
- Adjudicated-by: chair
- Adjudication: Walked the production probe/write path, pinned migration copy/tie rule, and caller success branch; the dependent action has no transaction or revalidation, while the detail path demonstrates the available one-snapshot pattern. Independent logic review also confirmed the split-snapshot record path.
- Witness: none — deterministic migration/store-flip coverage needs a connection/transaction interleaving seam; the specialist scratch WAL probe reproduced it and was removed under the scratch rule
- SuggestedFix: Bind table detection, D1 winner resolution, and each dependent read to one snapshot; bind rename detection and guarded write to one live transaction that fails closed if the winner cannot be established.
- Status: accepted
- Triage: accepted — list, lookup and record run the table probe, the D1 winner and the dependent read in one snapshot (the default path borrows withPrimarySqliteSnapshot once); rename decides from the live schema inside the same BEGIN IMMEDIATE transaction as its guarded UPDATE, failing closed when no 1.x table exists.
- Provenance: same-change

### F002
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-data-security; chair
- Class: feature
- File: src/vault/readers/opencodeReader.ts:363
- Title: The unchanged cache version preserves pre-change OpenCode entries
- Evidence: The new reader returns prev.entries verbatim when source stamps match at lines 363-369. cacheTypes.ts:172-181 explicitly requires a version bump whenever entry derivation changes, but VAULT_CACHE_VERSION remains 10. Before this change, cached OpenCode entries were derived without archive filtering or cross-store D1 selection.
- Impact: After extension upgrade, an unchanged store can keep archived sessions visible and keep a legacy-only list for a dual store indefinitely, bypassing the feature until the database changes.
- Reach: 1. The prior extension persists an OpenCode cache containing an archived or losing 1.x entry. 2. The extension upgrades while opencode.db and its WAL are unchanged. 3. Version 10 is accepted and the source stamps match. 4. The new reader returns the stale entry without executing archive or winner SQL, breaking the primary session list.
- Adjudicated-by: chair
- Adjudication: An isolated fixture produced a fresh empty result for an archived row, then reused the same source stamps with a legacy cached entry; the second read returned that archived entry and failed the expected empty-list assertion.
- Witness: none — no persisted pre-change OpenCode cache regression exists; the isolated scratch witness was removed after reproducing the stale entry
- SuggestedFix: Bump VAULT_CACHE_VERSION, or explicitly invalidate/rebuild the OpenCode agent cache before cached rendering and incremental reuse.
- Status: accepted
- Triage: accepted — bump VAULT_CACHE_VERSION 10 → 11 with a history line, so pre-change OpenCode entries are rebuilt.
- Provenance: same-change

### F003
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-data-security; chair
- Class: feature
- File: src/vault/readers/opencodeReader.ts:175
- Title: 2.x message records remain incompatible with OpenCode record consumers
- Evidence: V2_RECORD_SOURCE emits the role as message.type and preserves data without a role field. messageText.ts:49-52 validates assistant anchors only through message.data.role, while lines 78-94 require data.role=user and 1.x text parts for user text. Valid 2.x user rows instead hold text in message.data.text. The change adds 2.x record production but does not adapt either consumer.
- Impact: Continue-from on a valid 2.x assistant fails with “Continuation anchor is not an assistant message,” and user-message handoff text cannot be recovered from a 2.x record.
- Reach: 1. A 2.x timeline exposes a valid assistant msgRef. 2. The user continues from that turn. 3. Record resolution succeeds with message.type=assistant. 4. The 1.x-only consumer reads data.role, gets undefined, and rejects the primary continuation flow.
- Adjudicated-by: chair
- Adjudication: An isolated 2.x fixture returned a valid assistant record, but resolveAssistantMessageRef returned null; the focused witness failed expecting msg_a.
- Witness: pnpm exec vitest run src/vault/messageText.test.ts src/providers/TerminalViewProvider.vaultContinue.test.ts — catches 2.x assistant-anchor and user-text record shapes once those missing cases are added
- SuggestedFix: Teach the shared record consumers to recognize 2.x message.type and read 2.x user data.text, while retaining the current 1.x data.role/part behavior.
- Status: accepted
- Triage: accepted — messageText reads the 2.x role from message.type and 2.x user text from message.data.text; the 1.x parsing is unchanged.
- Provenance: same-change

### F004
- Severity: BLOCK
- Confidence: HIGH
- Priority: P2
- Agent: asm-review-contracts; asm-review-logic; chair
- Class: feature
- File: src/vault/readers/opencodeV2.ts:207
- Title: Mixed stored and inline assistant content is silently dropped
- Evidence: v2DetailRows chooses stored rows when any exist and reads inline content only otherwise. At pinned upstream history.ts:90-123 and projector.ts:653-674, OpenCode explicitly supports an older build appending inline content after parts were split and reads it as stored parts followed by inline content. The changed v2inline test currently asserts the inverse for a mixed row.
- Impact: Valid text, reasoning, tools, and delegations written during downgrade are omitted from the preview and counts without a partial marker.
- Reach: 1. A message already has session_part rows. 2. An older 2.x build appends inline content. 3. The vault sees rows.length and discards the inline tail. 4. The primary preview appears complete while omitting valid content.
- Adjudicated-by: chair
- Adjudication: Pinned upstream explicitly defines the mixed state and append order. An isolated fixture with stored head plus inline tail returned only stored head and failed containment of inline tail.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2inline.test.ts — catches the omission after replacing the current inverse mixed-state assertion with upstream append semantics
- SuggestedFix: Emit stored parts in ordinal order followed by inline content, matching upstream withParts behavior and preserving omission accounting.
- Status: accepted
- Triage: accepted — append inline content after the ordinal-ordered stored parts (upstream history.ts:90-123); the inverse assertion in v2inline.test.ts changes to match.
- Provenance: same-change

### F005
- Severity: BLOCK
- Confidence: HIGH
- Priority: P2
- Agent: asm-review-contracts; chair
- Class: feature
- File: src/vault/readers/opencodeReader.ts:752
- Title: Agent fallback consumes an unrelated 2.x child
- Evidence: D3 makes the 2.x subagent description an exact child-title key. After exact matches, lines 752-756 consume any remaining child with the same agent, even when its title differs. The unmatched delegation is then suppressed because the unrelated child was treated as its stub.
- Impact: The timeline hides the real unmatched delegation and presents a different child as if it were that call; opening it targets the wrong delegation.
- Reach: 1. A parent has an unmatched subagent call and a different child with the same agent. 2. Exact-title matching fails. 3. matchAgent consumes the unrelated child. 4. The unmatched step disappears and the displayed child opens the wrong target.
- Adjudicated-by: chair
- Adjudication: An isolated fixture with description “No child” and same-agent child “Different child” returned zero plain subagent steps instead of one, reproducing the wrong correlation.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2children.test.ts — catches the mutation after adding the unmatched same-agent child case
- SuggestedFix: Make 2.x correlation exact-title-only, or carry a stronger 2.x child/session correlation key into the shared mapper; keep any legacy 1.x fallback explicitly separate.
- Status: accepted
- Triage: accepted — 2.x correlation is exact-title only (D3); mapOpencodeRows gains an option that disables the agent fallback, and the 1.x default is unchanged.
- Provenance: same-change

### F006
- Severity: BLOCK
- Confidence: HIGH
- Priority: P2
- Agent: asm-review-logic; chair
- Class: feature
- File: src/vault/readers/opencodeV2.ts:106
- Title: Child enumeration bypasses the D1 serving-store rule
- Evidence: A 2.x parent reads children directly from session_v2 at lines 106-114, without resolving each child's 1.x/2.x winner. lookupOpenCodeEntry and direct child detail later resolve that same id through D1. D1 states the same strict-newer rule applies to detail.
- Impact: A parent preview can show a stale 2.x child title/prompt or omit a child that only exists in the serving store, then opening the stub shows a different 1.x-served transcript.
- Reach: 1. A migrated parent remains 2.x-served. 2. One child is continued on 1.x and becomes strictly newer. 3. Parent detail renders its stale 2.x child row. 4. Opening the same id resolves to the newer 1.x copy, so displayed context and opened target differ.
- Adjudicated-by: chair
- Adjudication: An isolated dual-store fixture rendered child title “stale 2.x child” while lookup of the same id returned “new 1.x child,” directly reproducing the mismatch.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2children.test.ts — catches the mutation after adding a strictly-newer 1.x child case
- SuggestedFix: Resolve child winners across both stores before applying parent filtering, CHILD_LIMIT, and the omission probe; ensure the stub and direct-open path use the same served copy.
- Status: accepted
- Triage: accepted — when both tables exist, the children list and its probe take each child id's D1 winner across both stores, for 1.x and 2.x parents.
- Provenance: same-change

### F007
- Severity: BLOCK
- Confidence: HIGH
- Priority: P2
- Agent: asm-review-logic; chair
- Class: feature
- File: src/vault/readers/opencodeV2.ts:104
- Title: Part windows use lexical message ids instead of message sequence
- Evidence: Message windows use seq, but part windows order by message_id and ordinal at lines 104-105. Pinned upstream creates forked ids as one event-derived prefix plus an unpadded _seq suffix, so lexical order places _10 before _9. Above the 5,000-part capacity, the selected part head/tail no longer correspond to the selected message head/tail, violating D3's seq-ordered head-and-tail retention.
- Impact: A retained tail message can lose all of its text/tools while an older message's parts survive; the preview reports partial but presents the wrong latest reply.
- Reach: 1. A forked session has more than 5,000 parts. 2. Lexical fork ids diverge from seq order. 3. The part windows omit a retained tail message's rows. 4. The primary preview shows an older assistant reply as latest.
- Adjudicated-by: chair
- Adjudication: An isolated 5,500-part fork-style fixture retained all messages but returned “reply 10” as latest instead of seq-11 “reply 11”; the focused witness failed exactly on that value.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2window.test.ts — catches the mutation after adding fork-style ids across the part-window boundary
- SuggestedFix: Join session_part to session_message and order part windows by message seq plus ordinal in both directions, or restrict part selection to the retained message ids while preserving the omission probe.
- Status: accepted
- Triage: accepted — 2.x part windows join session_message and order by message seq, then ordinal.
- Provenance: same-change
