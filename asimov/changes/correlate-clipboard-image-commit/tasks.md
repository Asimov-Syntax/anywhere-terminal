# Tasks: correlate-clipboard-image-commit

## 1. Establish correlated clipboard-image results

- [x] 1_1 Own the complete bounded request state machine — verified: pnpm exec vitest run src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/imagePasteBridge.test.ts exit 0
  - **Deps**: none
  - **Refs**: specs/input-handler/spec.md#correlated-clipboard-image-result; design.md D2, design.md D3; design.md OBL-3, design.md OBL-5
  - **Boundary**: No OS clipboard access, provider dispatch, cache mutation, or terminal input.
  - **Acceptance**:
    - Outcome: Clipboard-image results settle only their matching live request once.
    - Verify: command pnpm exec vitest run src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/imagePasteBridge.test.ts
  - **Plan**: `src/types/messages.ts`, `src/webview/input/ClipboardImageRequestCoordinator.ts`, `src/webview/input/ClipboardImageRequestCoordinator.test.ts`, `src/webview/imagePasteBridge.ts`, `src/webview/imagePasteBridge.test.ts` define the discriminated request and result protocol, immediate registration, collision refusal, consume-time expiry, settlement cleanup, and disposal.

## 2. Make host work preparation-only

- [x] 2_1 Return correlated preparation results from both providers — verified: pnpm exec vitest run src/providers/clipboardImageSync.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts exit 0
  - **Deps**: 1_1
  - **Refs**: specs/input-handler/spec.md#{correlated-clipboard-image-result, prepare-only-host-clipboard-handling}; design.md D1, design.md D3, design.md D4, design.md D5; design.md OBL-1, design.md OBL-4
  - **Boundary**: No webview modal policy, preview-cache mutation, generic input routing, or trigger mapping change.
  - **Acceptance**:
    - Outcome: Host clipboard preparation performs no terminal write.
    - Verify: command pnpm exec vitest run src/providers/clipboardImageSync.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts
  - **Plan**: `src/providers/clipboardImageSync.ts`, `src/providers/clipboardImageSync.test.ts`, `src/providers/TerminalViewProvider.ts`, `src/providers/TerminalViewProvider.test.ts`, `src/providers/TerminalEditorProvider.ts`, `src/providers/TerminalEditorProvider.test.ts` remove post-await PTY writes, return results to each captured originating webview, and preserve malformed, empty, and decoded-over-20-MiB rejection plus CLI and platform trigger cases.

## 3. Commit only live, owned results

- [x] 3_1 Gate every result at the correlated webview boundary — verified: pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/messaging/MessageRouter.test.ts exit 0
  - **Deps**: 2_1
  - **Refs**: specs/input-handler/spec.md#{correlated-clipboard-image-result, modal-gated-clipboard-image-commit, prepare-only-host-clipboard-handling}; design.md D1, design.md D2, design.md D3, design.md D4, design.md D5; design.md OBL-2, design.md OBL-3, design.md OBL-4
  - **Boundary**: No modal construction, focus-trap behavior, active-pane selection, generic input routing, or OS primitive cancellation.
  - **Acceptance**:
    - Outcome: Denied clipboard-image results leave webview terminal state unchanged.
    - Verify: command pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/messaging/MessageRouter.test.ts
  - **Plan**: `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts`, `src/webview/input/ClipboardImageCommit.integration.test.ts`, `src/webview/main.ts`, `src/webview/messaging/MessageRouter.ts`, `src/webview/messaging/MessageRouter.test.ts` consume matched results before modal checks, remove or inert every legacy uncorrelated route, and witness modal replay, hit and miss, both providers, and sidebar webview replacement through production boundaries.

- [x] 3_2 Preserve Windows terminal commit when preview caching fails — verified: pnpm exec vitest run src/webview/input/ClipboardImageCommit.integration.test.ts exit 0
  - **Deps**: 3_1
  - **Refs**: specs/input-handler/spec.md#windows-clipboard-image-commit-resilience; design.md D1, design.md D5; design.md OBL-4
  - **Boundary**: No cache lifecycle, image decoding, trigger mapping, or non-Windows flow changes.
  - **Acceptance**:
    - Outcome: A Windows preview-cache failure does not suppress its authorized terminal trigger.
    - Verify: command pnpm exec vitest run src/webview/input/ClipboardImageCommit.integration.test.ts
  - **Plan**: `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/main.ts`, `src/webview/input/ClipboardImageCommit.integration.test.ts` isolate cache insertion failure in the result handler after one modal check and retain the matching trigger commit.

## 4. Reconcile the documented flow

- [x] 4_1 Document the correlated preparation and commit boundary — verified: manual — Reviewed docs/design/keyboard-input.md: all three correlated request paths, 15-second identity/expiry, legacy reply inertness, host prepare-only behavior, consume-before-modal-check, Windows cache-failure ordering, and linearized generic input commit match production.
  - **Deps**: 3_2
  - **Refs**: specs/input-handler/spec.md#{correlated-clipboard-image-result, modal-gated-clipboard-image-commit, prepare-only-host-clipboard-handling, windows-clipboard-image-commit-resilience}; design.md D1, design.md D2, design.md D3, design.md D5; asimov/specs/design-doc-accuracy/spec.md#keyboard-input-documentation
  - **Acceptance**:
    - Outcome: Keyboard documentation matches the correlated host preparation and webview commit flow.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/keyboard-input.md` updates clipboard-image request and result, expiry, legacy-path removal, ownership, and linearized commit descriptions.
