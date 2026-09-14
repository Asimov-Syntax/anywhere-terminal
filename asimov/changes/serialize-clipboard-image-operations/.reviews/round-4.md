# Review round 4
- Date: 2026-09-15
- Cycle: 2
- Mode: verification
- Head: 572bd99a7972539b4d695517c72a9ab1c33abe5e
- Dirty: yes; tracked `asimov/changes/serialize-clipboard-image-operations/analytics.json` only, lifecycle telemetry outside reviewed production/source scope
- Reviewable-lines: 26
- Specialists: 2; performance reviewed host allocation/retention and frontend reviewed webview normalization/cache ordering
- Coverage: Reviewed remediation `5bd659df0120de12fc320df882b56df12c265e0d..HEAD`, especially production commit `41a8312ba75ededc5b0b3e35f6a44ee68b048913` and verification commit `572bd99a7972539b4d695517c72a9ab1c33abe5e`, against round-3 F006/F007 and the retained F004/F008 dispositions. Both specialists returned no candidate. Chair inspected all changed production lines and regression witnesses, reran task 8_1's 4 files / 66 tests successfully, and confirmed `asm change verify-status` reports every task exit 0. The recorded final gate reports type check passing, Biome exit 0 with seven pre-existing warnings, and 341 files / 8,246 unit tests passing. A chair inline production-helper probe confirmed a 20,971,521-byte normalized image settles drop before `arrayBuffer`, preparation, or cache. Real oversized macOS/Windows pasteboards were not exercised; the generated-file read bound is structurally enforced by `readFileBytesBounded(MAX + 1)`.
- Verdict: APPROVE
- Blocking: 0
- Warnings: 0
- Suggestions: 0

### F004
- Status: audit-backlog
- Evidence: No provider construction or dependency API changed in this remediation. Every shipped sidebar, panel, cold-editor, reopen, revive, and serializer route remains covered by the activation singleton assembly witness.
- Triage: Defer — owner: extension assembly; reactivate when adding a provider construction path or revising provider dependency APIs.

### F006
- Status: fixed
- Evidence: Both generated clipboard-PNG branches now call `readFileBytesBounded(tmpPath, MAX_PASTE_IMAGE_BYTES + 1)`, reject empty and over-cap reads, and check queue abort immediately before and after the awaited read. An abort during the uncancellable read cannot settle the helper early; provider preparation continues awaiting `readImageFromOsClipboard`, and queue `revoked-preparing` releases only when that Promise settles. The focused Windows generated-PNG witness holds the read across abort, and both platform-route witnesses assert the bounded helper and exact limit.
- Triage: Accept — the nominal 20 MiB guard now bounds extension-host file allocation while preserving physical queue ownership.

### F007
- Status: fixed
- Evidence: `forwardImagePaste` checks normalized PNG size before `blobToBase64`, so empty or over-20 MiB output settles drop without `arrayBuffer`, payload transmission, or preparation. Paste-event and non-native shortcut caches are populated only after `postPreparation` succeeds; native macOS Ctrl+V still caches its preview and settles `complete` without a second trigger. The host rejects raw and trimmed strings above `4 * ceil(MAX_PASTE_IMAGE_BYTES / 3)` before regex/decode, then retains the exact decoded-size check. Chair reproduced the former over-cap schedule and observed `{"posted":false,"arrayBufferCalls":0,"preparations":0,"settlements":["drop"],"normalizedBytes":20971521}`.
- Triage: Accept — normalized output and host decode allocations now remain within the approved byte contract, with no pixel-dimension or flow-scope expansion.

### F008
- Status: audit-backlog
- Evidence: This remediation intentionally did not add a client-work registry or change browser Promise lifecycle. Token currentness still prevents stale cache, payload, and settlement effects; no real repeatedly pending Clipboard/canvas operation or primary-flow failure was established.
- Triage: Defer — owner: webview clipboard lifecycle; reactivate when a real Clipboard/canvas operation remains pending through repeated leases, or when client work scheduling/cancellation is revised.
