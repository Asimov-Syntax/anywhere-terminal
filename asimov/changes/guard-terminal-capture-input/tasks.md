# Tasks: guard-terminal-capture-input

## 1. Establish document-capture ownership

- [x] 1_1 Apply one ownership policy to every terminal-directed capture ingress — verified: pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts exit 0
  - **Deps**: none
  - **Refs**: specs/input-handler/spec.md#{active-modal-capture-ownership, xterm-and-editable-capture-ownership, non-editable-global-shortcut-continuity, deferred-clipboard-image-modal-revalidation}; design.md D1, design.md D2, design.md D3, design.md D4; design.md OBL-1, design.md OBL-2, design.md OBL-3, design.md OBL-4
  - **Boundary**: No terminal-local key handling, tab cycling, navigation state, host protocol or modal lifecycle changes.
  - **Acceptance**:
    - Outcome: Capture ingress and continuations obey initial ownership and live modal vetoes.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts
  - **Plan**:
    1. Add testable ownership and production capture adapters under `src/webview/input/` with modal-first precedence and an exported xterm-source classifier for the approved IME successor.
    2. Route `src/webview/main.ts` raw shortcut keydown, paste-shortcut probe keydown, and image-bearing paste through the shared policy before target lookup or any initial side effect.
    3. Thread a live modal veto through deferred clipboard-image work in `src/webview/main.ts` and `src/webview/imagePasteBridge.ts`, checking at timer entry and after awaited clipboard reads or image encoding before cache or messaging.
    4. Add `src/webview/input/TerminalCaptureOwnership.test.ts`; open installed xterm for its real helper textarea and execute all three production adapters plus deferred continuations.
    5. Cover search, rename, active and hidden modal, File Tree, Vault and split active-pane contexts; assert every named initial side effect is absent while denied.
    6. Begin allowed probe and paste operations, activate a modal before the timer or awaited continuation completes, and assert no subsequent clipboard read, cache mutation or terminal message occurs.

- [x] 1_2 Reconcile every affected keyboard-ownership claim — verified: manual — Reviewed docs/design/keyboard-input.md: capture ownership precedence, all clipboard-image ingress, deferred modal vetoes, rename behavior, edge cases, and source anchors match production.
  - **Deps**: 1_1
  - **Refs**: specs/input-handler/spec.md#{active-modal-capture-ownership, xterm-and-editable-capture-ownership, non-editable-global-shortcut-continuity, deferred-clipboard-image-modal-revalidation}; design.md D1, design.md D2; asimov/specs/design-doc-accuracy/spec.md#keyboard-input-documentation
  - **Acceptance**:
    - Outcome: Keyboard documentation matches ownership precedence and deferred clipboard-image vetoes.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/keyboard-input.md` updates capture-layer, paste-flow, rename-overlay and edge-case sections plus stale source anchors.
