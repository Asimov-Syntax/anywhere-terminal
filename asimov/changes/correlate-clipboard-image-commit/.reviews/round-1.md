# Review round 1
- Date: 2026-09-14
- Cycle: 1
- Mode: discovery
- Head: baaaf60aa7c3fc4494ab9e0b6053507c75ef4824
- Dirty: yes — tracked asimov/changes/correlate-clipboard-image-commit/analytics.json only; reviewed production, protocol, documentation, and support files were clean
- Reviewable-lines: 1606 (577 production/protocol; 1029 tests); 27 documentation additions inspected separately
- Specialists: 6 — frontend, logic, contracts, data-security, performance, and reuse; no lens skipped
- Coverage: Reviewed the full d8131219..HEAD source, protocol, provider, webview, test, documentation, and verification commit set plus approved D1-D5/spec obligations and parent F002. Recorded verification states check-types, check-mode Biome, 337 files / 8175 tests, and a final 149-test focused aggregate; per-task scope-change notices are reconciled by that later aggregate and current test baseline, and gates were not rerun. Settled bounds: decoded host image cap 20 MiB; preview cache 16 entries per terminal; per-request correlation expiry 15,000 ms; no aggregate pending/host-work cap. A focused Bun probe confirmed that a matching invalid-base64 result consumes its pending request before decode validation. The accepted residual is limited to already-started OS clipboard work and generic host delivery after a request's modal-free input post; F001 is a different pre-linearization cross-request overwrite. Unexecuted evidence: no deterministic shared-clipboard two-request witness exists for F001, and the coordinator suite never fires the abandonment cleanup timer for F004.
- Verdict: BLOCK
- Blocking: 1
- Warnings: 3
- Suggestions: 1

### F001
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-logic; chair
- Class: feature
- File: src/providers/clipboardImageSync.ts:418
- Title: Concurrent captured-image preparations can commit another request's clipboard contents
- Evidence: D2 permits multiple live requests, while each webview-captured request independently writes the process-global OS clipboard and returns only a trigger. There is no sequencing lease between that write and the later correlated result/input round trip. Request B can finish its clipboard write and enqueue result B; request A can then finish and overwrite the OS clipboard before result B is consumed; B still passes request/tab/kind/expiry validation and posts its trigger to terminal B, whose CLI reads image A. The previous direct host continuation at d8131219 wrote the trigger in the same host turn immediately after its own clipboard await; this change inserts an asynchronous host→webview→host window with no clipboard ownership.
- Impact: An image selected for one pane/session can be consumed by a different pane/session, defeating the promised request/terminal association and crossing terminal-context data.
- Reach: 1) two supported webview-captured image requests target distinct panes; 2) their OS clipboard writes overlap; 3) B writes image B and enqueues result B; 4) A overwrites the shared clipboard before B's result task posts input; 5) B's valid correlated trigger reaches terminal B; 6) B's CLI reads image A, the wrong target payload.
- Adjudicated-by: chair
- Adjudication: Walked both provider branches, the helper await, captured-origin post, coordinator settlement, result handler, generic input route, and baseline direct-write path. The schedule requires no identity collision or malformed message. It is not the accepted physical residual: the clipboard is already wrong before B's own modal-free input post, whereas the accepted residual begins after that post.
- Witness: none — the current helpers do not expose a deterministic shared-clipboard write/result/input schedule; add a two-request, divergent-pane production-boundary witness that holds B's result delivery until A overwrites the clipboard and proves B cannot commit A's image.
- SuggestedFix: Return to planning because a correct fix introduces sequencing ownership absent from D1-D5. Serialize shared-clipboard preparation through correlated commit/drop settlement (including modal denial and expiry), and retain the accepted post-linearization physical residual explicitly.
- Status: accepted
- Triage: Accept — user selected an extension-scoped queue for every OS clipboard operation, held through correlated commit/drop settlement; plan as successor `serialize-clipboard-image-operations`.
- Provenance: same-change

### F002
- Severity: WARN
- Confidence: HIGH
- Priority: P2
- Agent: asm-review-frontend; chair
- Class: feature
- File: src/webview/input/ClipboardImageRequestCoordinator.ts:173
- Title: Matching malformed image data is consumed before payload validation
- Evidence: isResult accepts any non-empty data and MIME strings. consume then clears the matching entry and timer before base64ToBlob validates the payload in the effect handler. A focused Bun probe sent a matching invalid-base64 preview hit and established that a subsequent valid matching miss was inert because the pending request had already been removed. The same boundary has no decoded-size check, so an out-of-contract oversized matching result would be decoded and could be cached before any rejection.
- Impact: A malformed matching precursor permanently suppresses the legitimate result, contrary to D2's requirement that malformed results not consume a valid pending request; a future producer regression could also bypass the intended result-side payload bound.
- Reach: none — both current providers are the sole production producers and return valid host-capped base64, so no shipped source of a malformed matching result was established.
- Adjudicated-by: chair
- Adjudication: Confirmed the irreversible clear at consume lines 186-187 precedes decode at TerminalCaptureOwnership.ts:109 and reproduced the state loss without cache or input effects; retained WARN because current host production does not emit the malformed predecessor.
- SuggestedFix: Validate base64 form and the maximum decoded length before settlement; malformed or oversized matches should leave the live entry pending until a valid result or expiry.
- Status: accepted
- Triage: Accept — validate image payload form and decoded bound before consuming a matching result.
- Provenance: same-change

### F003
- Severity: WARN
- Confidence: MEDIUM
- Priority: P2
- Agent: asm-review-performance; chair
- Class: feature
- File: src/webview/input/ClipboardImageRequestCoordinator.ts:109
- Title: Per-request expiry does not cap aggregate clipboard fan-out
- Evidence: Every accepted request adds one Map entry and timer for up to 15 seconds, with no maximum pending count or host-work semaphore. Repeated image paste events can therefore retain N pending records and launch N clipboard reads/writes and base64 pipelines concurrently. The 15-second lifetime bounds each entry but not cardinality within that window; the PastedImageStore's separate 16-entry cap does not bound in-flight work.
- Impact: A burst can multiply timers, image strings/buffers, and OS clipboard subprocesses, increasing webview/extension-host memory and responsiveness pressure on the primary terminal flow.
- Reach: none — the growth axes are structurally uncapped, but no production event-rate or latency/memory witness establishes a broken primary flow.
- Adjudicated-by: chair
- Adjudication: Confirmed the new coordinator has only per-entry TTL and collision checks; retained WARN for the unbounded aggregate while rejecting unrelated late-size-check candidates whose allocation behavior predates this change.
- SuggestedFix: Add an explicit maximum live-request count and bound host clipboard work with a queue/semaphore and documented drop policy while preserving supported concurrency semantics.
- Status: accepted
- Triage: Accept — successor queue owns host concurrency and a bounded pending policy; exact capacity/drop behavior remains a Gate 1 planning decision.
- Provenance: same-change

### F004
- Severity: WARN
- Confidence: HIGH
- Priority: P3
- Agent: chair
- Class: feature
- File: src/webview/input/ClipboardImageRequestCoordinator.test.ts:126
- Title: OBL-5 has no abandonment-timer witness
- Evidence: The injected Scheduler records callbacks and delays, but no test asserts the scheduled 15,000 ms delay and invokes the callback for an unanswered request. Existing tests prove consume-time expiry, settlement cleanup, disposal, and metadata-only retention; they do not catch a changed timer delay or a broken expire callback, even though workflow.md claims OBL-5 fully passed.
- Impact: A regression could leave unanswered correlation metadata alive past its promised cleanup window without failing the declared obligation suite.
- Reach: none — current production schedules the callback at 15,000 ms and deletes the matching entry; this is a verification gap, not an established runtime defect.
- Adjudicated-by: not required — non-gating support gap with Reach none
- Adjudication: Inspected every coordinator test and the Scheduler callback inventory; none executes the abandonment callback.
- SuggestedFix: Add a coordinator test that asserts the exact timer delay, fires the callback for an unanswered request, and proves the entry is gone while unrelated/live replacement identities remain intact.
- Status: accepted
- Triage: Accept — add the missing abandonment callback witness during parent integration remediation.
- Provenance: same-change

### F005
- Severity: SUGGEST
- Confidence: MEDIUM
- Priority: P4
- Agent: asm-review-contracts; chair
- Class: machinery
- File: src/webview/imagePasteBridge.ts:147
- Title: Completed migration retains an uncorrelated captured-image sender path
- Evidence: forwardImagePaste still makes the coordinator optional and posts a request without requestId when it is absent. The only production caller currently supplies the coordinator, and both providers fail closed on the uncorrelated request, so the branch is unreachable and inert today.
- Impact: A future caller omission would compile and silently drop image paste instead of failing at the correlation boundary.
- Reach: none — repository-wide production search found no caller using the fallback.
- Adjudicated-by: chair
- Adjudication: Confirmed the sole production caller passes clipboardImageRequests and provider guards reject missing requestId.
- SuggestedFix: Make the coordinator required and remove the fallback now that task 3_1 migration is complete.
- Status: accepted
- Triage: Accept — remove optional request ids and the no-coordinator fallback during parent integration remediation.
- Provenance: same-change
