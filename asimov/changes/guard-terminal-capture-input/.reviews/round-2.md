# Review round 2
- Date: 2026-09-15
- Cycle: 2
- Mode: discovery
- Head: 167bae70963287f542f66b75e45362c247cc1297
- Dirty: yes — tracked asimov/changes/guard-terminal-capture-input/analytics.json only; reviewed production and support files were clean
- Reviewable-lines: 2760 (948 source/protocol; 1812 tests); 114 documentation additions inspected separately
- Specialists: 6 — frontend, logic, contracts, performance, reuse, and independent data-security Reach adjudication; no lens skipped
- Coverage: Reviewed the accepted parent remediation and integration seam from prior reviewed Head df9f5c9082d696f9f84ad4a41208150a85571275 through current Head. Treated archived correlate-clipboard-image-commit cycle-2 round-2 APPROVE and serialize-clipboard-image-operations round-4 APPROVE as settled owners, inspecting their parent-facing result/settlement, authority, revocation, capacity and legacy-route seams without reopening unrelated internals. Reproduced the focused ownership witness at 21/21 and correlated modal-commit witness at 3/3; static resolver reuse and no .only/.skip checks passed. Recorded verification reports check-types exit 0, check-mode Biome exit 0 with seven untouched warnings, 341 files / 8247 tests, and verify-status success for tasks 1_1 through 2_5. Host-admitted image work is capped at 16 entries, image payloads at 20 MiB, preview retention at 16 entries per live terminal, and client/host logical deadlines at 15000 ms. A disposable installed-xterm production-wiring probe established the remaining F001 paste-event boundary. No committed witness currently exercises that exact modal image-plus-text ClipboardEvent. No real OS clipboard process, Remote/SSH delivery failure, Finder stall, or child-CLI clipboard-consumption acknowledgment was exercised.
- Verdict: BLOCK
- Blocking: 1
- Warnings: 1
- Suggestions: 0

### F001
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: chair
- Class: feature
- File: src/webview/input/TerminalCaptureOwnership.ts:337
- Title: Modal denial still lets an image-bearing paste reach xterm input
- Evidence: The raw and paste-shortcut keydown paths now consume recognized modal-denied xterm events, closing the originally witnessed keydown paths. The image-bearing paste adapter still calls the boolean allowsTerminalCapture wrapper and returns on modal denial without preventDefault or stopPropagation. The same ClipboardEvent therefore reaches installed xterm's target-local paste listener, which reads text/plain and fires onData. A disposable probe using current production adapters, installed @xterm/xterm, a connected semantic modal, and clipboard data containing both image/png and text/plain observed defaultPrevented=false and an input message carrying PASTED-TEXT. The focused 21-test suite covers modal xterm raw and paste-shortcut keydowns but no real xterm paste event under a modal.
- Impact: A multi-format image paste can modify the obscured terminal command buffer, or execute control/newline-bearing text, while the modal owns interaction.
- Reach: 1) a connected visible semantic modal is active while xterm retains or regains focus; 2) a paste event targeting the helper carries image data plus non-empty text/plain; 3) document capture identifies modal denial but does not consume the event; 4) xterm's local paste listener extracts the text and emits onData; 5) TerminalFactory posts input for that terminal; 6) the provider reaches SessionManager and pty.write while the modal owns input.
- Adjudicated-by: asm-review-data-security
- Adjudication: Independently walked the installed xterm paste listener at CoreBrowserTerminal.ts:342-344 and Clipboard.ts:43-54 through TerminalFactory.ts:202-210, provider input dispatch and SessionManager.writeToSession. The image-plus-text event is an in-scope image-bearing ingress; the exclusion for broad non-image mediation does not exclude it. Image-only data produces no material xterm text effect, but the multi-format path has complete Reach. This is the same modal-denial/non-consumption mechanism as round-1 F001, so the existing ID recurs rather than allocating a new finding.
- Witness: none — the current committed suite does not dispatch a modal-denied image-plus-text ClipboardEvent through installed xterm production onData wiring; the chair reproduced it only in disposable scratch.
- SuggestedFix: Preserve the full ownership result in handlePaste and, for modal denial from an xterm target, call preventDefault and stopPropagation before returning without inspecting clipboardData; retain non-consuming behavior for modal-internal and external editable targets.
- Status: accepted — recurrence in round 2
- Triage: Accept — active-modal ownership must consume terminal-producing xterm-origin events; add a production-wiring witness with divergent root and pane ids.
- Provenance: same-change

### F002
- Status: fixed
- Evidence: The archived prerequisite replaced one-way host writes with correlated preparation/result/settlement. The parent consumes an exact leased result before checking live modal ownership; denial settles drop and replay is inert. Host preparation contains no SessionManager write, settlement carries no terminal bytes, and the activation queue synchronously revalidates retained terminal authority before writing its host-selected trigger. Legacy clipboardImagePreview and osClipboardPasteMiss result routes are absent. The accepted post-settlement physical timing residual remains outside scope.
- Triage: Accept — preserve the live modal veto and plan the cross-host correlation/commit invariant as a prerequisite change; returned preview caching remains modal-gated.

### F003
- Status: fixed
- Evidence: resolveRawShortcutData now rejects unsupported raw keys before modal DOM, composition, pane or message work; the raw and paste listeners do not double-scan paste shortcuts, and hasActiveSemanticModal iterates the selector result without array materialization. The negative shape matrix and focused witness passed.
- Triage: Accept — remove modal DOM work from unrelated keydowns and avoid the candidate-array allocation; verify the ownership policy is still consulted before handled effects.

### F004
- Status: fixed
- Evidence: main.ts injects getActiveTerminalTargetId: getActivePaneId by reference. Capture paths contain no duplicate pane lookup; divergent root/pane behavior and the static source check passed.
- Triage: Accept — reuse the existing active-pane resolver and cover divergent root/pane routing in the production-wiring witness.

### F005
- Severity: WARN
- Confidence: MEDIUM
- Priority: P3
- Agent: asm-review-performance
- Class: feature
- File: src/webview/input/ClipboardImageRequestCoordinator.ts:442
- Title: Expired admitted client tombstones have no independent cleanup bound
- Evidence: When an admitted client request expires, abandonAdmitted clears its timer, sets expiresAt to Infinity and retains the entry; unlike explicit abandon, this expiry path does not replace onGrant, so a captured-image closure can retain its File until a matching grant or revocation arrives. The settled prerequisite normally bounds corresponding host entries to 16 and gives queued host work a 15000 ms deadline followed by revocation; pagehide disposal also clears the client coordinator.
- Impact: If revocation delivery were selectively lost while the same webview remained live and continued receiving new admissions, stale identities and payload-bearing callbacks could accumulate past the host queue's normal bound.
- Reach: none — the required state, failed grant/revocation delivery to a still-live origin that nevertheless continues receiving admission traffic, was not established in the shipped VS Code delivery lifecycle; normal accepted entries remain one-to-one with the 16-entry host queue until grant/revocation, and a canceled origin destroys or disposes the client.
- Adjudicated-by: chair
- Adjudication: Walked client admitted expiry, explicit abandonment, host capacity, queued expiry/revocation and origin disposal. The retained callback is real, but unbounded user-visible accumulation depends on an unevidenced selective-delivery failure and belongs to the archived correlation/serialization owner rather than this parent's integration seam.
- Witness: none — coordinator unit state can demonstrate indefinite retention without host messages, but no production witness establishes a live origin that loses only grant/revocation delivery and continues admission.
- SuggestedFix: In the archived owner, clear payload-bearing callbacks when admitted work expires and retain only bounded identity tombstones, or add a finite tombstone cap compatible with late-grant rejection.
- Status: audit-backlog — owner: clipboard-image correlation/serialization; reactivate when a live origin can miss grant/revocation while continuing admissions, or client tombstones exceed the host capacity in production.

### F006
- Severity: WARN
- Confidence: MEDIUM
- Priority: P4
- Agent: asm-review-contracts
- Class: feature
- File: src/webview/input/TerminalCaptureOwnership.ts:251
- Title: Paste-shortcut keydown omits the composition step named by D1 and D5
- Evidence: Accepted D1 places raw and paste-shortcut keydowns through classification, ownership, modal consumption, other denial, composition suppression and then routing/effects; D5 says paste-shortcut recognition precedes ownership and composition checks. handlePasteShortcutKeydown performs classification and ownership but never calls options.isComposing, proceeding directly to dedupe, target resolution and the delayed image probe. The raw handler is the only isComposing consumer in the file. Task 2_2 simultaneously forbids a composition behavior change, so the accepted artifacts do not settle whether the shared D1/D5 wording or preserved prior paste behavior governs.
- Impact: The approved design has a named but unrealized paste composition step; active composition can still schedule clipboard-image probing, though no wrong target, crossed boundary or broken primary flow was demonstrated.
- Reach: none — the probe does not itself alter IME text or consume the native paste key, and no production witness establishes user-visible harm from probing during active composition.
- Adjudicated-by: chair
- Adjudication: Confirmed the source has one isComposing call, only in handleRawShortcutKeydown, and distinguished active composition from the deferred stale-IME recovery successor. Retained WARN for contradictory accepted artifacts and absent impact evidence rather than inventing a blocker.
- Witness: none — no accepted witness specifies the expected non-modal paste-shortcut result while active composition is true.
- SuggestedFix: Return the ambiguity to plan authority: either add the D1-ordered composition gate after ownership or narrow D1/D5 to the raw/modal-consumption behavior that the task boundary preserves.
- Status: open
- Triage: Handback — D1/D5 require a paste-keydown composition gate while task 2_2 forbids changing composition behavior; user must choose gate implementation or design narrowing before remediation.
- Provenance: same-change
