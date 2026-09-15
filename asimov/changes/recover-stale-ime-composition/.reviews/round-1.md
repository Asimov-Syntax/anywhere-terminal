# Review round 1
- Date: 2026-09-15
- Cycle: 1
- Mode: discovery
- Head: 0e0987243002039b0f098cf27253d4a45e2fdd6b
- Dirty: yes — tracked `asimov/changes/recover-stale-ime-composition/analytics.json` only; no untracked implementation content; outside the selected committed range
- Reviewable-lines: 155 added production lines across four source files
- Specialists: 4 — frontend, logic, contracts and reuse; data-security skipped because no server, persistence or trust boundary changed; performance skipped because the tracker structurally owns at most one live timeout and cancels before re-arm
- Coverage: Reviewed `bec48a0081496b7107e1f8e263673432ef4ef8a2..0e0987243002039b0f098cf27253d4a45e2fdd6b`, approved D1–D6/spec obligations, production source, support tests and installed xterm 6.0.0 source. Xterm registers native composition only on its helper textarea under `.xterm`; the tracker retains exact event-target identity, reuses the prerequisite classifier, owns one bounded deadline, and is the sole production tracker feeding both capture and local-key consumers. Focused chair witnesses passed 6 tests covering abort-only recovery, rename isolation and native precedence; specialist focused execution reported 70 tests passed. `asm change verify-status` reported 1_1/1_3/1_4 scope-unchanged and 1_2 scope-changed only because task 1_3 later appended the rename case to the shared integration file; the final workflow Verify gate records 343 files / 8,269 tests passed. Gaps: no browser-generated IME run in a real VS Code/Electron webview and no demonstrated same-document resume after `pagehide`; exact timeout and listener-removal witnesses are unverified as F001/F002.
- Verdict: WARN
- Blocking: 0
- Warnings: 2
- Suggestions: 0
- Split: 0 feature / 0 machinery

### F001
- Severity: WARN
- Confidence: HIGH
- Priority: P3
- Agent: chair
- Class: feature
- File: src/webview/input/TerminalCompositionTracker.test.ts:90
- Title: The 30-second contract is asserted against its own production constant
- Evidence: The tracker and integration tests import `TERMINAL_COMPOSITION_INACTIVITY_MS` from the production module and compare scheduled delays to that same symbol at lines 90, 119 and `TerminalCompositionIntegration.test.ts:122`. Changing the exported production constant and the deadline together from `30_000` to another value leaves these assertions green, even though the approved contract requires exactly 30 seconds.
- Impact: The selected timeout can drift to premature recovery or prolonged stale suppression without the focused witnesses detecting the contract regression. The current shipped value is correctly `30_000`; this is a proof defect, not an observed runtime mismatch.
- Reach: none — current production source uses the accepted 30-second value; the established defect is mutation-insensitive verification.
- Adjudicated-by: not required — non-gating observation with `Reach: none`
- Adjudication: Direct comparison of the production scheduler argument and test oracle shows both resolve from the same exported value, so a duration mutation changes actual and expected together.
- Witness: none — the current oracle shares the production value and cannot catch the defining mutation
- SuggestedFix: Make at least one scheduler-delay assertion independent of production, for example expect the literal `30_000`; retain the behavioral callback tests separately.
- Status: accepted
- Triage: Accepted as trivial within-contract verification remediation. The approved D2 contract fixes the deadline at 30 seconds, so a literal `30_000` witness closes the mutation without changing production behavior.
- Provenance: same-change

### F002
- Severity: WARN
- Confidence: HIGH
- Priority: P3
- Agent: chair
- Class: feature
- File: src/webview/input/TerminalCompositionTracker.test.ts:253
- Title: Disposal tests cannot detect retained document listeners
- Evidence: The installer test calls the disposer, dispatches later lifecycle events and observes inactive state. Every handler already no-ops when `disposed` is true, so removing `this.removeInstalledListeners?.()` from `TerminalCompositionTracker.dispose()` would leave all five document listeners attached while the existing post-disposal assertions still pass. No test observes `removeEventListener` calls or the document's listener registry.
- Impact: The mandatory listener-removal contract can regress unnoticed, retaining tracker closures and invoking dead handlers for the remainder of a reusable page lifecycle. Current production code removes the listeners correctly; the gap is in the claimed teardown witness.
- Reach: none — the reviewed implementation contains matching removal calls for all five listeners; no shipped leak is established.
- Adjudicated-by: not required — non-gating observation with `Reach: none`
- Adjudication: Walking the mutated path shows disposal still sets `disposed`, clears owner state and invalidates the timer, which masks attached listeners from every current assertion.
- Witness: none — post-disposal state is guarded independently of listener removal, so the current test cannot expose the mutation
- SuggestedFix: Instrument registration/removal and assert that composition start/update/end, capture-phase blur and visibility listeners are removed with the same callback and capture identities when the installer disposer runs.
- Status: accepted
- Triage: Accepted as trivial within-contract verification remediation. D1 and D3 already require removal of all five installed listeners; callback and capture-identity assertions make that existing obligation mutation-sensitive without changing lifecycle semantics.
- Provenance: same-change

## Accepted risk

The user explicitly accepted a 30-second inactivity timeout despite the absence of a standards-backed maximum composition duration. Native per-event `KeyboardEvent.isComposing` precedence remains the mitigation in raw capture, paste-shortcut capture and the xterm-local handler. No expiry was stated; re-open the risk if the timeout or native-signal mitigation changes, or if target browser evidence shows the signal is not preserved during a still-active composition.
