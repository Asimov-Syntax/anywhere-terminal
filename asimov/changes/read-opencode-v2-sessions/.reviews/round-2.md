# Review round 2
- Date: 2026-12-04
- Cycle: 1
- Mode: verification
- Head: 71b868df0230b974759b6b2ff564ba07406f0637
- Dirty: yes; tracked analytics.json and unrelated untracked docs were outside the committed remediation review; production fix content was committed
- Reviewable-lines: 199
- Specialists: 4; data-security verified F001, contracts verified F002/F003 and write compatibility, logic verified F004-F007, performance checked remediation bounds; frontend and reuse remained outside the remediation cone
- Coverage: Verified cae77214..71b868df against accepted F001-F007 and the author impact manifest. Inspected list/lookup/detail/record snapshot paths, transactional rename and string write callers, cache v10 invalidation, 1.x/2.x message consumers, mixed-content transitions, child correlation/winner selection, and seq-ordered part windows. Focused remediation witnesses passed 8 files / 85 tests. Recorded re-verify passed check-types, Biome, 370 files / 8442 unit tests, and the real 1.x store; broad gates were not rerun. No real 2.x store exists locally. An isolated carried-row witness reproduced the remaining F004 transition and was removed.
- Verdict: BLOCK
- Blocking: 1
- Warnings: 0
- Suggestions: 0

### F001
- Status: fixed
- Evidence: opencodeReader.ts:173-185 binds production list, lookup, record and detail dependencies to one snapshot; sqlite.ts:639-671 chooses and executes rename under BEGIN IMMEDIATE, while string writeSqlite callers retain their prior branch.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.snapshot.test.ts src/vault/readers/opencodeReader.v2rename.test.ts src/vault/readers/opencodeReader.rename.test.ts — passed in the focused 85-test run; independent WAL probes also held reads to one snapshot and blocked competing writers

### F002
- Status: fixed
- Evidence: cacheTypes.ts:180-182 bumps VAULT_CACHE_VERSION to 11; VaultCacheStore.ts:226 rejects version 10 before cached entries can reach the unchanged-stamp fast path.
- Witness: pnpm exec vitest run src/vault/VaultCacheStore.test.ts — passed, including version 10 as a cache miss

### F003
- Status: fixed
- Evidence: messageText.ts:49-52 and 78-104 resolve 2.x role from message.type and user text from message.data.text while retaining 1.x data.role and part parsing.
- Witness: pnpm exec vitest run src/vault/messageText.test.ts — passed the 2.x assistant anchor, user text and non-human rejection cases

### F004
- Severity: BLOCK
- Confidence: HIGH
- Priority: P2
- Agent: asm-review-logic; chair
- Class: feature
- File: src/vault/readers/opencodeV2.ts:210
- Title: Carried mixed content is reordered by timestamp after re-upgrade
- Evidence: The immediate mixed row now appends inline content after ordinal-ordered stored rows, but v2DetailRows retains each stored row's time_created. mapOpencodeRows re-sorts those rows by timestamp at opencodeReader.ts:637. Pinned upstream projector.ts:653-674 appends downgrade-written inline content at later ordinals while assigning the message's original time_created; normal stored rows use their later event time at projector.ts:713-735. The carried tail therefore sorts before the earlier ordinal head.
- Impact: After downgrade and re-upgrade, valid assistant text, tools and reasoning are displayed in the wrong order without a partial marker.
- Reach: 1. A 2.x message has stored parts. 2. An older build appends inline content. 3. A newer build carries that content into later-ordinal rows with the message's older creation time. 4. The vault sorts by time and renders the carried tail before the original head, breaking the primary preview.
- Adjudicated-by: chair
- Adjudication: An isolated pinned-schema fixture used ordinal 0 at time 30 and upstream-style carried ordinal 1 at message time 20. The detail returned “carried tail stored head” instead of “stored head carried tail,” independently establishing Reach.
- Witness: none — the committed mixed-row test covers the inline state but not the subsequent upstream carry; the isolated failing carried-row witness was removed under the scratch rule
- SuggestedFix: Preserve 2.x ordinal order through the shared mapper, either with an explicit order key or by normalizing per-message part timestamps to a nondecreasing sequence in ordinal order; add the carried-row regression case.
- Status: accepted
- Triage: accepted — within each 2.x message, part times are raised to a running maximum in ordinal order (stored, then inline), so the time-sorting shared mapper keeps ordinal order; regression case with a carried ordinal older than its predecessor.
- Provenance: same-change

### F005
- Status: fixed
- Evidence: mapOpencodeRows defaults agentFallback to true for 1.x, while the 2.x detail call passes false at opencodeReader.ts:1081-1083; unmatched same-agent calls remain distinct from unrelated children.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2children.test.ts — passed the same-agent mismatched-title case

### F006
- Status: fixed
- Evidence: servedChildrenSql at opencodeReader.ts:192-210 applies D1 to each child before union, parent filtering, limit and probe; dual-store detail uses it for either served parent store at lines 983-1003.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2children.test.ts — passed the strictly-newer 1.x child case

### F007
- Status: fixed
- Evidence: opencodeV2.ts:102-107 joins session_part to session_message and orders head/tail by message seq then ordinal; the omission probe and partial handling remain intact.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2window.test.ts — passed the 5,500-part fork-id boundary case with reply 11 retained as latest
