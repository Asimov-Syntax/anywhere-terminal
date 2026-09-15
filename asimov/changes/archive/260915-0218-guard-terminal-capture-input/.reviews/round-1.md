# Review round 1
- Date: 2026-09-13
- Cycle: 1
- Mode: discovery
- Head: df9f5c9082d696f9f84ad4a41208150a85571275
- Dirty: yes — tracked asimov/changes/guard-terminal-capture-input/analytics.json only; reviewed production and support files were clean
- Reviewable-lines: 648 (310 production; 338 support)
- Specialists: 6 — frontend, logic, contracts, performance, reuse, plus data-security Reach adjudication; no lens skipped
- Coverage: Reviewed change-owned source and focused support in de034fdb..HEAD; skipped interleaved repaint-after-webgl-loss documentation/verification and other generated/Markdown artifacts as directed. Recorded verify-status reports tasks 1_1 and 1_2 exit 0 with unchanged scope; workflow records check-types, check-mode Biome, 335 files / 8152 tests, and OBL-1..OBL-4 12/12. The focused OBL suite was inspected rather than rerun; it does not wire xterm's production custom handler or a host-return continuation. A disposable Bun/jsdom production-wiring probe established F001. Static provider-to-PTY tracing established F002; no live VS Code host timing run was needed. Image input is capped at 20 MiB, preview retention at 16 entries per live terminal, and the adapter holds at most one pending debounce timer. No benchmark or structural DOM-size cap settles F003. Unexecuted witnesses: no committed regression currently closes F001 or F002.
- Verdict: BLOCK
- Blocking: 2
- Warnings: 1
- Suggestions: 1

### F001
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-frontend; asm-review-reuse; chair
- Class: feature
- File: src/webview/input/TerminalCaptureOwnership.ts:121
- Title: Modal denial returns without consuming xterm-originated shortcuts
- Evidence: An active modal makes allowsTerminalCapture return false, but handleRawShortcutKeydown only returns and leaves the event uncancelled. Production modal listeners stop Escape/Tab handling only; TerminalFactory still attaches createKeyEventHandler to the helper textarea. Its overlapping Cmd/Ctrl+Backspace branch posts Ctrl+U through getActiveTabId, while xterm can also process other uncancelled keys. The focused test at TerminalCaptureOwnership.test.ts:164-180 explicitly expects defaultPrevented false and never installs the production xterm-local handler, so its no-post assertion cannot observe this path. A disposable production-wiring probe with a semantic modal, real installed xterm helper, createTerminalCaptureAdapters, and createKeyEventHandler produced defaultPrevented=false and {type:"input", tabId:"root-tab", data:""}.
- Impact: A terminal can receive input behind a Worktree or Vault modal after focus escapes to xterm; in a split, Ctrl/Cmd+Backspace can clear the root terminal's pending line rather than the active pane.
- Reach: 1) a connected visible semantic modal exists; 2) focus remains on or escapes to the xterm helper; 3) the user presses Cmd/Ctrl+Backspace; 4) document capture detects the modal but does not stop the event; 5) xterm invokes InputHandler; 6) InputHandler posts Ctrl+U using store.activeTabId; 7) the underlying, potentially wrong terminal changes while the modal owns input.
- Adjudicated-by: asm-review-data-security
- Adjudication: Walked document capture to xterm target-listener ordering, TerminalFactory attachment, InputHandler's overlapping branch, production modal listeners and root-versus-split target resolution; no listener prevents this key. The independent path was corroborated by the chair's disposable production-wiring probe.
- Witness: none — the committed focused suite opens real xterm but does not attach createKeyEventHandler/onData; add a real-xterm production-wiring witness with modal activation and divergent root/split ids.
- SuggestedFix: Preserve editable and modal-internal native behavior, but distinguish modal veto from ordinary editable denial and claim terminal-producing xterm-origin events before they reach xterm, or make the xterm-local path consume the same modal ownership decision.
- Status: accepted
- Triage: Accept — active-modal ownership must consume terminal-producing xterm-origin events; add a production-wiring witness with divergent root and pane ids.
- Provenance: same-change

### F002
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-frontend; asm-review-logic; chair
- Class: feature
- File: src/webview/imagePasteBridge.ts:139
- Title: One-way host clipboard handoff outlives the live modal veto
- Evidence: forwardImagePaste performs its final webview modal check and posts pasteClipboardImage; the Windows fallback posts pasteOsClipboardImage. Those messages carry no ownership generation or cancellation state. Both providers dispatch fire-and-forget host work: handlePasteClipboardImage awaits writeImageToOsClipboard and then unconditionally writes the PTY trigger, while handlePasteOsClipboardImage awaits readImageFromOsClipboard and then unconditionally writes the trigger. A modal can open after the webview post and before either await resolves. The later clipboardImagePreview response is also decoded and added at main.ts:1003-1013 without a modal check.
- Impact: Clipboard subprocess work, a PTY image-paste trigger, and preview-cache mutation can complete after a modal acquires ownership, causing the underlying terminal to act behind the modal.
- Reach: 1) an image operation is accepted with no modal; 2) the webview passes its final local check and posts a host request for terminal T; 3) a modal opens while the host awaits OS clipboard read/write; 4) clipboardImageSync unconditionally calls writeToSession; 5) SessionManager reaches pty.write for T; 6) the terminal processes the image trigger while the modal owns the primary interaction.
- Adjudicated-by: asm-review-data-security
- Adjudication: Independently traced pasteClipboardImage through both providers to clipboardImageSync.ts:388-412 and SessionManager.ts:770-777, and the Windows path through clipboardImageSync.ts:352-366; no host-side revalidation or cancellation exists. D2/OBL-2/OBL-4 require newly active modal ownership to veto remaining work, while D3's no-host-protocol boundary leaves that guarantee unimplementable after postMessage.
- Witness: none — the committed focused suite stops at the webview handoff; add a controlled host-await witness that activates a modal after the request leaves the webview and proves no session write or returned-cache mutation.
- SuggestedFix: Hand back to planning to reconcile D2 with D3 and fund a cancellable or two-phase correlated host commit, plus a modal guard on returned preview caching; review cannot weaken the approved guarantee or authorize the protocol change.
- Status: accepted
- Triage: Accept — preserve the live modal veto and plan the cross-host correlation/commit invariant as a prerequisite change; returned preview caching remains modal-gated.
- Provenance: same-change

### F003
- Severity: WARN
- Confidence: HIGH
- Priority: P3
- Agent: asm-review-performance
- Class: feature
- File: src/webview/input/TerminalCaptureOwnership.ts:24
- Title: Modal scan runs on every raw keydown before shortcut matching
- Evidence: handleRawShortcutKeydown calls allowsTerminalCapture before determining whether the key is one of its handled shortcuts. hasActiveSemanticModal performs document.querySelectorAll and spreads the result, so ordinary terminal typing pays a document query and allocation on every keydown; paste shortcuts evaluate ownership again in the second capture listener. The total webview DOM has no structural cap in the reviewed contract.
- Impact: The change adds DOM-size-dependent main-thread work to the terminal input hot path and can increase input latency as File Tree or Vault DOM grows.
- Reach: none — no production DOM cardinality or timing measurement establishes a broken primary flow, so this remains a concrete execution-cost warning rather than a blocker.
- Adjudicated-by: chair
- Adjudication: Confirmed the check precedes raw-shortcut recognition and is new to the hot path; retained WARN because the growth axis is uncapped but no latency witness was supplied.
- Witness: none — no input-latency or modal-scan benchmark exists.
- SuggestedFix: Recognize supported raw shortcut shapes from event fields first, then apply ownership before target resolution or effects; avoid spreading the selector result when checking modal candidates.
- Status: accepted
- Triage: Accept — remove modal DOM work from unrelated keydowns and avoid the candidate-array allocation; verify the ownership policy is still consulted before handled effects.
- Provenance: same-change

### F004
- Severity: SUGGEST
- Confidence: MEDIUM
- Priority: P4
- Agent: asm-review-reuse
- Class: feature
- File: src/webview/main.ts:1447
- Title: Adapter duplicates the existing active-pane resolver
- Evidence: The adapter integration inlines store.activeTabId plus tabActivePaneIds fallback even though main.ts:267-274 already owns the equivalent getActivePaneId helper and WebviewStateStore exposes the same resolution primitive. Current results are equivalent.
- Impact: Future stale-pane or fallback changes can make document-capture routing drift from other active-pane consumers; no current wrong-target behavior is established from this duplication alone.
- Reach: none — the copied expressions are currently behaviorally identical.
- SuggestedFix: Inject the existing getActivePaneId helper into createTerminalCaptureAdapters instead of reproducing the map lookup.
- Status: accepted
- Triage: Accept — reuse the existing active-pane resolver and cover divergent root/pane routing in the production-wiring witness.
- Provenance: same-change
