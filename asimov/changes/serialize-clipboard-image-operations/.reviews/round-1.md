# Review round 1
- Date: 2026-09-14
- Cycle: 1
- Mode: discovery
- Head: 7b3185e241dc91ece4ea0be89e7288550ef2ad6e
- Dirty: yes; tracked `asimov/changes/serialize-clipboard-image-operations/analytics.json` only, outside reviewed production/source scope
- Reviewable-lines: 1775
- Specialists: 6; contracts, data-security, logic, frontend, performance, and reuse all spawned
- Coverage: Reviewed `ff7263d3..HEAD`, all changed production seams, approved D1-D9/spec obligations, queue bounds (16 entries, 15,000 ms states, 20 MiB decoded payload), activation construction routes, provider origin/authority routing, webview grant/result lifecycle, and Linux child-close code. `asm change verify-status` reports every task exit 0 and the recorded full gate reports 340 files / 8,227 tests. Chair reran 13 focused files / 311 tests and 3 protocol/invariant files / 7 tests, all passing. A separate inline Bun probe reproduced host/client grant-expiry skew. Real Wayland/X11 children and real browser delivery suspension were not exercised; default background-owner semantics were checked against tool documentation. Pre-cap host allocation observations predate this range and were excluded as unchanged context. Unexecuted blocker witnesses are named below.
- Verdict: BLOCK
- Blocking: 2
- Warnings: 1
- Suggestions: 2

### F001
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-contracts; chair corroborated
- Class: feature
- File: src/providers/ClipboardImageOperationQueue.ts:560
- Title: Host expiry releases a lease before invalidating the delayed browser grant
- Evidence: The host starts the `granted` deadline before `postMessage`, but the coordinator starts its independent `granted` deadline only when the webview processes that grant. Host expiry calls `finish`/`release` without any correlated revocation message. During the delivery-skew window, the old grant remains locally current; `TerminalCaptureOwnership.ts:284-318` may therefore finish `navigator.clipboard.read()` and add the image to the old pane's cache after the host has released that lease. The chair's inline Bun probe delayed grant handling by 1,000 ms, fired host expiry at 15,000 ms, then resolved the probe: queue size was 0 while the stale cache effect changed from 0 to 1.
- Impact: An expired macOS preview can mutate its old pane's preview cache while a successor covered operation owns the FIFO; if the clipboard changed meanwhile, the old pane can show the successor's image.
- Reach: 1. Host posts a preview grant and starts its deadline. 2. The webview processes the grant later and starts a later local deadline. 3. Host expiry releases the entry and grants a successor without revoking the client grant. 4. The old browser read resolves before the later local deadline, so `grant.isCurrent()` remains true. 5. The old pane caches an expired or successor-owned image, producing a wrong-target preview and breaking the accepted one-at-a-time cache-effect flow.
- Adjudicated-by: chair
- Adjudication: Independently walked the host and client clocks and ran an inline Bun probe against the production queue/coordinator; observed `{"afterHostExpiry":{"queueSize":0,"cache":0}}` followed by `{"afterLateProbe":{"queueSize":0,"cache":1}}`.
- Witness: none — no checked-in test covers host grant expiry preceding the webview's later deadline; the chair reproduced it with an inline read-only Bun probe.
- SuggestedFix: Bind client currentness to the host grant's absolute expiry (or deliver a leased host revocation that atomically invalidates matching local work) before any post-probe normalization, cache, payload, or settlement effect.
- Status: accepted
- Triage: Accept — bind client currentness to the host grant's absolute expiry and add a checked expiry-skew witness.
- Provenance: same-change

### F002
- Severity: BLOCK
- Confidence: HIGH
- Priority: P2
- Agent: asm-review-logic; chair corroborated
- Class: feature
- File: src/providers/TerminalViewProvider.ts:907
- Title: Rejected terminal authority leaves the webview admission gate stuck for 15 seconds
- Evidence: Both providers call `captureTerminalInputAuthority` and send no response when it returns `null`. A naturally exited pane remains visible in the webview while its session is no longer live/registered, so an image paste can create a `provisional` coordinator entry whose admission is silently discarded. `ClipboardImageRequestCoordinator.request` refuses every later request while a provisional entry exists, and the captured-image caller discards the request id, leaving only the 15,000 ms timer to clear it.
- Impact: One image paste into an exited pane silently disables captured image paste, Windows OS-image paste, and macOS preview admission for every live pane in that same sidebar, panel, or editor webview for 15 seconds.
- Reach: 1. A pane's CLI exits while the pane remains visible and active. 2. The user pastes an image into that pane. 3. The coordinator retains a provisional request and posts admission. 4. Authority capture returns `null`; the provider sends neither accepted nor busy/rejected. 5. The user switches to a live pane, but its image request is refused by `hasProvisional()`. 6. Clipboard-image paste is a silent no-op across the webview until the timer fires, breaking the primary image-paste flow.
- Adjudicated-by: chair
- Adjudication: Independently traced natural exit through `SessionManager.cleanupSession`, provider admission's authority-null branch, and the coordinator's single-provisional guard; no alternate response or abandonment path exists.
- Witness: none — current focused tests do not exercise an admission from an exited-but-visible pane followed by a live-pane image paste.
- SuggestedFix: Always return a correlated terminal admission outcome when authority capture fails (reuse `busy` if its meaning is intentionally broadened, or add a distinct rejected/drop outcome) so the matching provisional entry clears immediately.
- Status: accepted
- Triage: Accept — add a distinct correlated rejected admission so capacity `busy` keeps its existing meaning.
- Provenance: same-change

### F003
- Severity: WARN
- Confidence: MEDIUM
- Priority: P2
- Agent: asm-review-logic; chair corroborated
- Class: feature
- File: src/providers/clipboardImageSync.ts:296
- Title: File-backed macOS clipboard reads can outlive revocation with no recovery bound
- Evidence: The Finder file-URL branch awaits `fs.stat(filePath)` and `fs.readFile(filePath)` without an abort signal or timeout. If either waits indefinitely on a stalled network filesystem, the queue's 15,000 ms preparation expiry moves the head to `revoked-preparing`; that state intentionally has no deadline and exits only when the preparation Promise settles.
- Impact: A stalled file-backed clipboard read can retain the activation-wide head and eventually fill the 16-entry queue, leaving all image operations busy until the filesystem call returns or the window reloads.
- Reach: none — the structural unbounded wait is present, but this review did not reproduce a supported macOS clipboard file path whose Node filesystem Promise remained non-settling after revocation.
- Adjudicated-by: chair
- Adjudication: Confirmed the file path is clipboard-derived, both filesystem awaits ignore the queue signal, and `revoked-preparing` has no timer or external retirement path; runtime reach on a stalled mount remains unverified.
- Witness: none — requires a controllably stalled macOS filesystem/clipboard mount not available in the read-only review environment.
- SuggestedFix: Make the file-backed read abortable/bounded, or classify this post-process stage as read-only so logical revocation can release the FIFO while token checks discard its late completion.
- Status: accepted
- Triage: Accept — use the existing bounded file reader and race the read-only stage against queue abort so revocation can release safely.
- Provenance: same-change

### F004
- Severity: SUGGEST
- Confidence: HIGH
- Priority: P4
- Agent: asm-review-contracts
- Class: feature
- File: src/providers/TerminalViewProvider.ts:179
- Title: Production provider APIs still permit omitting the activation queue
- Evidence: Current extension assembly passes the singleton through sidebar, panel, cold editor, reopen, revive, and serializer routes, but provider and serializer parameters default to `null`. A future production construction can compile while silently disabling the D1 image flow for that surface.
- Impact: The accepted singleton boundary is not enforced by the production type boundary, so a later route can regress to 15-second provisional expiry instead of shared admission.
- Reach: none — every currently shipped construction route supplies the same queue.
- Adjudicated-by: chair
- Adjudication: Checked every current call site and confirmed assembly is correct; only the future compile-time escape hatch remains.
- Witness: pnpm exec vitest run src/extension.clipboardQueueAssembly.test.ts — catches omission from the currently enumerated activation routes, but not a future constructor that accepts the null default.
- SuggestedFix: Require the queue in production constructors/factories and isolate any inert dependency behind explicit test setup.
- Status: audit-backlog
- Triage: Defer — every shipped construction route passes the singleton and the assembly witness covers that complete route inventory; owner: extension assembly; reactivate when adding a provider construction path or revising provider dependency APIs.
- Provenance: same-change

### F005
- Severity: SUGGEST
- Confidence: HIGH
- Priority: P4
- Agent: asm-review-logic; chair corroborated
- Class: feature
- File: src/webview/input/TerminalCaptureOwnership.ts:370
- Title: Windows host-read paste leaves a redundant queued browser probe
- Evidence: The image and text paste-event branches cancel the keydown probe timer and abandon its request, but the Windows empty-paste branch only marks the deduper and starts `os-clipboard-paste`. When the 150 ms keydown timer later fires after admission has advanced, it can enqueue a second `webview-captured` operation; after grant it calls `navigator.clipboard.read()` before noticing `wasHandled()` and dropping.
- Impact: A normal Windows DIB paste can consume an extra queue slot and hold later image operations behind an unnecessary browser read.
- Reach: none — deduper/generation checks prevent a second cache or terminal effect; the consequence is avoidable occupancy and latency.
- Adjudicated-by: chair
- Adjudication: Compared all three paste-event branches and the pre-change path; queue admission before the deduper check is new, while the Windows branch alone omits timer/request cancellation.
- Witness: none — focused tests assert deduped effects but do not assert that the Windows fallback leaves no second admission or browser read.
- SuggestedFix: Mirror the image/text branches by advancing the probe generation, abandoning any probe request, and clearing `pasteProbeTimer` before requesting `os-clipboard-paste`.
- Status: accepted
- Triage: Accept — cancel and invalidate the pending keydown probe before the Windows host-read request.
- Provenance: same-change
