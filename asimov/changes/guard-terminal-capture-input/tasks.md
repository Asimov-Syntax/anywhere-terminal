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

## 2. Close review round 1 findings

- [x] 2_1 Consume modal-denied owned shortcuts before xterm — verified: pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts exit 0
  - **Deps**: 1_2
  - **Refs**: specs/input-handler/spec.md#active-modal-capture-ownership; design.md D1, design.md D4; design.md OBL-2, design.md OBL-5; .reviews/round-1.md F001
  - **Boundary**: No xterm custom-handler implementation, modal lifecycle, focus trap, stale-composition recovery, or unowned key behavior changes.
  - **Acceptance**:
    - Outcome: A modal blocks owned xterm shortcuts before custom handlers can emit terminal input.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts
  - **Plan**: `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts` order ownership before composition; use real production-wired xterm events for modifier+Backspace and genuine `onData`, divergent root and pane ids, later document capture, modal+composition, and no-modal positives. If jsdom cannot produce genuine `onData`, return to planning for a browser witness.

- [x] 2_2 Resolve raw shortcut actions before ownership work — verified: pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts exit 0
  - **Deps**: 2_1
  - **Refs**: design.md D5, design.md OBL-6; .reviews/round-1.md F003
  - **Boundary**: No supported shortcut set, paste ownership, modal semantics, or composition behavior change.
  - **Acceptance**:
    - Outcome: Unsupported raw keydowns are rejected before capture processing.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts
  - **Plan**: `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts` return resolved actions from one classifier; cover text, Enter, arrows, Backspace, paste shortcuts, absent and extra modifiers, and zero modal, composition, pane, and post calls; remove modal-candidate array allocation.

- [x] 2_3 Preserve production-shaped non-editable surface continuity — verified: pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts exit 0
  - **Deps**: 2_2
  - **Refs**: specs/input-handler/spec.md#non-editable-global-shortcut-continuity; design.md D6; design.md OBL-3
  - **Boundary**: No File Tree, Vault, editable-owner, or active-pane implementation changes.
  - **Acceptance**:
    - Outcome: Production-shaped File Tree and Vault owners retain active-pane shortcuts.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts
  - **Plan**: `src/webview/input/TerminalCaptureOwnership.test.ts` replaces native-button-only evidence with nested focusable `role="button"` and `role="option"` owners while retaining real search and rename denial shapes.

- [x] 2_4 Route capture through the shared active-pane resolver — verified: pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts && rg -q 'getActiveTerminalTargetId: getActivePaneId' src/webview/main.ts exit 0
  - **Deps**: 2_3
  - **Refs**: specs/input-handler/spec.md#non-editable-global-shortcut-continuity; design.md D3, design.md D4; design.md OBL-7; .reviews/round-1.md F004
  - **Boundary**: No active-pane selection, root fallback, navigation state, or generic input routing change.
  - **Acceptance**:
    - Outcome: Capture wiring passes the existing active-pane resolver by reference.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts && rg -q 'getActiveTerminalTargetId: getActivePaneId' src/webview/main.ts
  - **Plan**: `src/webview/main.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts` inject the existing function reference and retain divergent root and pane behavior evidence.

- [x] 2_5 Reconcile documentation after review remediation — verified: manual — Reviewed docs/design/keyboard-input.md against current production: documented supported-action classification before ownership work, modal-denied xterm preventDefault/stopPropagation before custom-handler/onData with same-document listeners preserved, composition ordering, production-shaped editable/non-editable owners, direct getActivePaneId injection, and consumed correlated host result before modal-gated commit.
  - **Deps**: 2_4
  - **Refs**: specs/input-handler/spec.md#{active-modal-capture-ownership, deferred-clipboard-image-modal-revalidation}; design.md D1, design.md D2, design.md D3, design.md D5, design.md D6; asimov/specs/design-doc-accuracy/spec.md#keyboard-input-documentation
  - **Acceptance**:
    - Outcome: Keyboard documentation matches modal consumption, shared routing, and correlated host commit.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/keyboard-input.md` updates propagation and composition order, action classification, production surface shapes, pane resolution, and prerequisite host-result flow.

## 3. Close review round 2 findings

- [ ] 3_1 Close round-2 findings
  - **Deps**: 2_5
  - **Refs**: specs/input-handler/spec.md#{active-modal-xterm-paste-consumption,paste-shortcut-composition-suppression}; design.md D1, design.md D4, design.md D5; design.md OBL-2, design.md OBL-4, design.md OBL-5, design.md OBL-8; .reviews/round-2.md F001, .reviews/round-2.md F006
  - **Boundary**: No broad text-paste mediation, stale-composition recovery, modal lifecycle, focus trap, xterm custom-handler implementation, or clipboard host-protocol changes.
  - **Acceptance**:
    - Outcome: Round-2 paste ingress obeys modal ownership and composition suppression.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts
  - **Plan**:
    1. In `src/webview/input/TerminalCaptureOwnership.ts`, retain the full paste-event ownership result; consume only modal-denied xterm origins before reading `clipboardData`, while leaving modal-internal and external editable owners non-consuming.
    2. After a paste-shortcut keydown is ownership-permitted, return on active composition before dedupe reset, pane resolution, timer creation, clipboard access or messaging, without preventing default or propagation.
    3. In `src/webview/input/TerminalCaptureOwnership.test.ts`, extend the installed-xterm divergent-id witness with an image-plus-text `ClipboardEvent` that genuinely reaches `onData` without capture, is blocked under a modal, preserves later same-document capture, and retains the no-modal positive.
    4. Add a no-modal active-composition paste-shortcut witness asserting no dedupe-observable timer, pane, clipboard or message effect and `defaultPrevented === false`; retain modal+composition consumption.

- [ ] 3_2 Reconcile round-2 keyboard documentation
  - **Deps**: 3_1
  - **Refs**: specs/input-handler/spec.md#{active-modal-xterm-paste-consumption,paste-shortcut-composition-suppression}; design.md D1, design.md D5; asimov/specs/design-doc-accuracy/spec.md#keyboard-input-documentation
  - **Acceptance**:
    - Outcome: Keyboard documentation matches round-2 paste ownership behavior.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/keyboard-input.md` updates layer-1 ownership, paste, IME, end-to-end and edge-case sections plus affected source anchors.
