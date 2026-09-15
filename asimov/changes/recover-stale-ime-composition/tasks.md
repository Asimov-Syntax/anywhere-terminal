# Tasks: recover-stale-ime-composition

## 1. Own and recover global composition state

- [ ] 1_1 Track current xterm composition and application recovery tokens
  - **Deps**: none
  - **Refs**: specs/input-handler/spec.md#{terminal-composition-source-ownership, composition-owner-correlation, recovery-callback-generation, stale-ime-composition-recovery, ime-recovery-is-abort-only}; design.md D1, design.md D2, design.md D3, design.md D5; design.md OBL-1, design.md OBL-2, design.md OBL-4, design.md OBL-5
  - **Boundary**: No xterm internal composition, tab-rename state, terminal input or text-commit behavior changes.
  - **Acceptance**:
    - Outcome: Current xterm ownership and application timer tokens control global composition recovery.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts
  - **Plan**:
    1. Add `src/webview/input/TerminalCompositionTracker.ts` using the prerequisite xterm-source classifier, current-owner identity, application timer tokens, an injected scheduler and abort-only reset.
    2. Add `src/webview/input/TerminalCompositionTracker.test.ts` for owner focus loss, unrelated-source lifecycle events, hidden versus visible state, refreshed deadlines, inactive late end and valid owner replacement.
    3. Retain and invoke cancelled timer callbacks directly after matching update, replacement start, native end and recovery so token validation cannot pass vacuously through `clearTimeout`.
    4. Do not assert native event generations; record the UI Events ordering assumption and same-textarea nonconforming-browser residual from design D1.

- [ ] 1_2 Enforce native composition precedence through production shortcut adapters
  - **Deps**: 1_1
  - **Refs**: specs/input-handler/spec.md#{terminal-composition-source-ownership, native-composition-signal-precedence}; design.md D1, design.md D4, design.md D5; design.md OBL-3, design.md OBL-5
  - **Boundary**: Preserve the prerequisite capture-ownership policy, active-pane routing and the independent rename-overlay composition contract.
  - **Acceptance**:
    - Outcome: Both terminal shortcut layers preserve native composition precedence after global recovery.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCompositionTracker.test.ts src/webview/input/TerminalCompositionIntegration.test.ts src/webview/InputHandler.test.ts src/webview/tabRenameOverlay.test.ts
  - **Plan**:
    1. Replace the module-level composition boolean and listeners in `src/webview/main.ts` with the tracker, filtering starts through the archived prerequisite classifier and correlating active lifecycle events by source.
    2. Apply tracker-or-native composition suppression in `src/webview/input/TerminalCaptureOwnership.ts` and add `src/webview/input/TerminalCompositionIntegration.test.ts` for timeout followed by `isComposing=true` Shift+Enter through the production capture adapter.
    3. Extend `src/webview/InputHandler.ts` and `src/webview/InputHandler.test.ts` with independent native-event precedence in the xterm-local layer.
    4. Drive composition events from the real tab-rename input in the integration witness and rerun `src/webview/tabRenameOverlay.test.ts` to prove both local behavior and global non-adoption.

- [ ] 1_3 Reconcile IME lifecycle documentation
  - **Deps**: 1_2
  - **Refs**: specs/input-handler/spec.md#{terminal-composition-source-ownership, composition-owner-correlation, recovery-callback-generation, stale-ime-composition-recovery, ime-recovery-is-abort-only, native-composition-signal-precedence}; design.md D1, design.md D2, design.md D3, design.md D4, design.md D5; asimov/specs/design-doc-accuracy/spec.md#keyboard-input-documentation
  - **Acceptance**:
    - Outcome: Keyboard documentation records source ownership, timer generations, native ordering and rename isolation.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/keyboard-input.md` updates the global tracker lifecycle after the prerequisite ownership documentation has landed.
