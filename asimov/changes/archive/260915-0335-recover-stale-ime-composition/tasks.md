# Tasks: recover-stale-ime-composition

## 1. Own and recover global composition state

- [x] 1_1 Track current xterm composition and application recovery tokens — verified: pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts exit 0
  - **Deps**: none
  - **Refs**: specs/input-handler/spec.md#{terminal-composition-source-ownership,terminal-composition-lifecycle-installation,composition-owner-correlation,recovery-callback-generation,stale-ime-composition-recovery,ime-recovery-is-abort-only}; design.md D1, design.md D2, design.md D3, design.md D5; design.md OBL-1, design.md OBL-2, design.md OBL-4, design.md OBL-5
  - **Boundary**: No xterm internal composition, tab-rename state, terminal input or text-commit behavior changes.
  - **Acceptance**:
    - Outcome: Current xterm ownership and application timer tokens control global composition recovery.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts
  - **Plan**:
    1. Add `src/webview/input/TerminalCompositionTracker.ts` with exact initiating-element identity, direct reuse of the prerequisite xterm-source classifier, a 30-second constant, injected timeout scheduler, application tokens and abort-only state transitions.
    2. Make the tracker own one installation-and-disposal seam: register document `compositionstart`, `compositionupdate`, `compositionend`, capture-phase `blur`, and `visibilitychange`; recover only when hidden; remove all listeners and become terminally inert on disposal. `main.ts` and integration tests SHALL only install this seam, never reproduce source filtering.
    3. Add `src/webview/input/TerminalCompositionTracker.test.ts` using distinct initiating elements for unrelated lifecycle events, hidden versus visible state, owner replacement, inactive late end, listener removal and post-disposal no-ops.
    4. Retain callbacks and establish a new active successor before invoking each retired callback for same-owner repeated start, matching update, A→B replacement, end→B, blur→B, hidden→B and timeout-recovery→B. After disposal, invoke the retained callback and dispatch later lifecycle events; state stays inactive.
    5. Do not assert native event generations; record the UI Events ordering assumption and same-textarea nonconforming-browser residual from design D1.

- [x] 1_2 Wire production tracker and native shortcut precedence — verified: pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts src/webview/input/TerminalCompositionIntegration.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/InputHandler.test.ts && rg -Fq 'getIsComposing: () => terminalCompositionTracker.active' src/webview/main.ts && rg -Fq 'isComposing: () => terminalCompositionTracker.active' src/webview/main.ts && rg -Fq 'const disposeCompositionTracking = terminalCompositionTracker.install(document);' src/webview/main.ts && rg -Fq 'window.addEventListener("pagehide", disposeCompositionTracking, { once: true });' src/webview/main.ts && ! rg -q '^let isComposing\b|document\.addEventListener\("composition(start|update|end)"' src/webview/main.ts exit 0
  - **Deps**: 1_1
  - **Refs**: specs/input-handler/spec.md#{terminal-composition-source-ownership,terminal-composition-lifecycle-installation,native-composition-signal-precedence}; design.md D1, design.md D2, design.md D4, design.md D5, design.md D6; design.md OBL-1, design.md OBL-3
  - **Boundary**: Preserve capture ownership, active-pane routing, native paste and the independent rename-overlay composition contract.
  - **Acceptance**:
    - Outcome: Production tracker wiring and all shortcut layers preserve native composition precedence.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts src/webview/input/TerminalCompositionIntegration.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/InputHandler.test.ts && rg -Fq 'getIsComposing: () => terminalCompositionTracker.active' src/webview/main.ts && rg -Fq 'isComposing: () => terminalCompositionTracker.active' src/webview/main.ts && rg -Fq 'const disposeCompositionTracking = terminalCompositionTracker.install(document);' src/webview/main.ts && rg -Fq 'window.addEventListener("pagehide", disposeCompositionTracking, { once: true });' src/webview/main.ts && ! rg -q '^let isComposing\b|document\.addEventListener\("composition(start|update|end)"' src/webview/main.ts
  - **Plan**:
    1. Replace the module-level composition boolean and ad hoc listeners in `src/webview/main.ts` with one `terminalCompositionTracker`. Both `TerminalFactory` and capture adapters receive `() => terminalCompositionTracker.active`; bootstrap stores `const disposeCompositionTracking = terminalCompositionTracker.install(document)` and pagehide registers that disposer. Main SHALL not classify sources or reconstruct lifecycle listeners.
    2. In `src/webview/input/TerminalCaptureOwnership.ts`, apply tracker-or-native suppression after ownership in both raw and paste-shortcut capture. Extend `src/webview/input/TerminalCaptureOwnership.test.ts` and add `src/webview/input/TerminalCompositionIntegration.test.ts`: after tracker timeout, native `isComposing=true` Shift+Enter emits no raw input and native platform-modifier+V performs no dedupe, pane, timer, clipboard or adapter-message work while remaining unconsumed. Also set tracker inactive plus native `isComposing=true` under modal+xterm for both raw and paste shortcuts; each remains consumed before target delivery with no downstream work.
    3. Extend `src/webview/InputHandler.ts` and `src/webview/InputHandler.test.ts` with independent native-event precedence using otherwise intercepted platform-modifier+K while tracker state is inactive; assert no clear, selection, clipboard or message effect.
    4. Through the same production tracker installer, drive owner blur, hidden transition and timeout in `src/webview/input/TerminalCompositionIntegration.test.ts`; assert no post message, xterm `onData`, synthetic input, key event or shortcut dispatch, or synthetic `compositionend`.

- [x] 1_3 Prove rename isolation through production lifecycle — verified: pnpm exec vitest run src/webview/input/TerminalCompositionIntegration.test.ts src/webview/tabRenameOverlay.test.ts exit 0
  - **Deps**: 1_2
  - **Refs**: specs/input-handler/spec.md#{terminal-composition-source-ownership,terminal-composition-lifecycle-installation,composition-owner-correlation,ime-recovery-is-abort-only}; design.md D1, design.md D2, design.md D5; design.md OBL-1, design.md OBL-5
  - **Boundary**: No tab-rename implementation, commit semantics, focus policy or terminal input behavior changes.
  - **Acceptance**:
    - Outcome: Rename composition leaves terminal ownership unchanged.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCompositionIntegration.test.ts src/webview/tabRenameOverlay.test.ts
  - **Plan**:
    1. In `src/webview/input/TerminalCompositionIntegration.test.ts`, begin stale active xterm composition A through the production tracker installer without leaving A focused, open the actual `showRenameOverlay()` input, and dispatch bubbling rename composition start, update and end. This models a missed owner blur; a genuinely focused A blur remains valid recovery.
    2. Prove A and its deadline remain unchanged; rename Enter and blur remain locally suppressed during composition; no terminal ingress occurs; rename commits normally only after its own native end.
    3. Retain `src/webview/tabRenameOverlay.test.ts` as the local-contract witness and change it only if integration requires a non-vacuous production shape.

- [x] 1_4 Reconcile IME lifecycle documentation — verified: manual — Reviewed docs/design/keyboard-input.md against the implemented tracker, capture adapters, xterm-local handler, production wiring, recovery lifecycle, generation safety, and rename integration witness.
  - **Deps**: 1_3
  - **Refs**: specs/input-handler/spec.md#{terminal-composition-source-ownership,terminal-composition-lifecycle-installation,composition-owner-correlation,recovery-callback-generation,stale-ime-composition-recovery,ime-recovery-is-abort-only,native-composition-signal-precedence}; design.md D1, design.md D2, design.md D3, design.md D4, design.md D5, design.md D6; asimov/specs/design-doc-accuracy/spec.md#keyboard-input-documentation
  - **Acceptance**:
    - Outcome: Keyboard documentation records source ownership, timer generations, native ordering and rename isolation.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/keyboard-input.md` updates the global tracker lifecycle after the prerequisite ownership documentation has landed.

- [x] 1_5 Close round-1 verification warnings — verified: pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts exit 0
  - **Deps**: 1_4
  - **Refs**: design.md D1, design.md D2, design.md D3; .reviews/round-1.md F001, F002
  - **Boundary**: Test-only remediation; no production timeout, lifecycle, routing, composition, or disposal behavior changes.
  - **Acceptance**:
    - Outcome: The exact 30-second deadline and removal of all five installed lifecycle listeners are independently mutation-sensitive.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts
  - **Plan**:
    1. In `src/webview/input/TerminalCompositionTracker.test.ts`, pin at least one scheduled delay to the literal `30_000` rather than the production constant.
    2. Instrument document listener registration and removal; assert disposal removes the same composition-start, composition-update, composition-end, capture-phase blur, and visibility callbacks with matching capture identities.
