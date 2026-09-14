# Tasks: serialize-clipboard-image-operations

## 1. Own the host queue and terminal authority

- [x] 1_1 Serialize grants, delivery, preparation, and settlement — verified: pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts && pnpm exec vitest run src/test/invariants/sourceBytes.test.ts exit 0
  - **Deps**: none
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-operation-serialization, clipboard-image-delivery, clipboard-image-commit-association, clipboard-image-atomic-settlement}; design.md D1, design.md D2, design.md D3; design.md OBL-1, design.md OBL-5
  - **Boundary**: No provider construction, session authority, OS clipboard helper, webview payload, cache, modal, or generic input changes.
  - **Acceptance**:
    - Outcome: One queue entry owns every state transition until its matching terminal settlement.
    - Verify: command pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts
  - **Plan**: `src/types/messages.ts`, `src/providers/ClipboardImageOperationQueue.ts`, `src/providers/ClipboardImageOperationQueue.test.ts` define admission, fresh host lease ids, grant, prepare, result, settlement, retained host trigger, FIFO release, token-checked callbacks, and atomic write-finally-release behavior. Tests inject admission, grant, and result delivery throw, false, rejection, never-settling Thenable, early reply, PTY-write throw, replay, and wrong-state messages.

- [x] 1_2 Bound admission, deadlines, cancellation, and disposal — verified: pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts exit 0
  - **Deps**: 1_1
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-queue-admission, clipboard-image-provisional-capture, clipboard-image-expiry-and-revocation}; design.md D3, design.md D4; design.md OBL-2, design.md OBL-4
  - **Boundary**: No capacity above 16, alternative drop policy, provider lifecycle, payload encoding, or OS process cancellation.
  - **Acceptance**:
    - Outcome: Host admission refuses the seventeenth live operation before grant.
    - Verify: command pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts
  - **Plan**: `src/providers/ClipboardImageOperationQueue.ts`, `src/providers/ClipboardImageOperationQueue.test.ts` enforce host capacity 16, drop-newest busy status, stable FIFO, exact 15,000 ms state deadlines, origin cancellation, safe preparing revocation, delivery failure, and idempotent disposal without releasing a pending OS Promise.

- [x] 1_3 Cancel and join timed-out clipboard processes — verified: pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts src/providers/clipboardImageSync.test.ts exit 0
  - **Deps**: 1_2
  - **Refs**: specs/input-handler/spec.md#clipboard-image-expiry-and-revocation; design.md D4; design.md OBL-4
  - **Boundary**: No queue capacity, provider routing, image result semantics, trigger mapping, or generic process framework.
  - **Acceptance**:
    - Outcome: Successor grant waits for timed-out clipboard child close.
    - Verify: command pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts src/providers/clipboardImageSync.test.ts
  - **Plan**: `src/providers/ClipboardImageOperationQueue.ts`, `src/providers/ClipboardImageOperationQueue.test.ts`, `src/providers/clipboardImageSync.ts`, `src/providers/clipboardImageSync.test.ts` pass queue abort into clipboard helpers; add finite Wayland and X11 process deadlines; request termination on timeout, cancellation, or disposal; resolve only after spawn error or child `close`; and prove a kill request alone never grants the successor.

- [x] 1_4 Bind terminal input to owning view and PTY incarnation — verified: pnpm exec vitest run src/session/SessionManager.test.ts src/session/SessionManager.exit.test.ts exit 0
  - **Deps**: 1_3
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-settlement-ownership, clipboard-image-commit-association}; design.md D5; design.md OBL-3
  - **Boundary**: No generic input-route migration, session-id format change, persisted schema change, provider message routing, or agent-hook authority reuse.
  - **Acceptance**:
    - Outcome: Only the current authorized PTY receives a queued trigger.
    - Verify: command pnpm exec vitest run src/session/SessionManager.test.ts src/session/SessionManager.exit.test.ts
  - **Plan**: `src/session/TerminalSession.ts`, `src/session/SessionManager.ts`, `src/session/SessionManager.test.ts`, `src/session/SessionManager.exit.test.ts` add an opaque terminal input authority tied to session, host-owned view id, concrete webview, and rotating PTY incarnation; expose current checks and one synchronous authority-bound write; rotate on fallback replacement and prove stale authority rejection.

## 2. Route every provider through the activation owner

- [x] 2_1 Route both provider families through queue and terminal authority — verified: pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts exit 0
  - **Deps**: 1_4
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-operation-serialization, clipboard-image-settlement-ownership, clipboard-image-commit-association}; design.md D1, design.md D2, design.md D3, design.md D5; design.md OBL-1, design.md OBL-3, design.md OBL-5
  - **Boundary**: No extension construction, webview grant client, modal policy, generic input route, or provider-wide dispatcher consolidation.
  - **Acceptance**:
    - Outcome: Both provider families admit, prepare, deliver, and settle image operations only through the shared queue.
    - Verify: command pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts
  - **Plan**: `src/providers/ClipboardImageOperationQueue.ts`, `src/providers/TerminalViewProvider.ts`, `src/providers/TerminalViewProvider.test.ts`, `src/providers/TerminalEditorProvider.ts`, `src/providers/TerminalEditorProvider.test.ts` capture concrete origin and provider view identity, obtain host terminal authority at admission, revalidate before preparation, result delivery, and settlement, cancel on concrete WebviewView disposal, WebviewPanel disposal, and origin replacement or rebind, then reject foreign terminal and stale-incarnation messages.

- [x] 2_2 Thread one queue through every activation construction route — verified: pnpm exec vitest run src/providers/TerminalEditorProvider.test.ts src/providers/TerminalPanelSerializer.test.ts src/extension.clipboardQueueAssembly.test.ts exit 0
  - **Deps**: 2_1
  - **Refs**: specs/input-handler/spec.md#clipboard-image-operation-serialization; design.md D1; design.md OBL-9
  - **Boundary**: No queue algorithm, provider message behavior, unrelated activation dependency, or cross-process locking.
  - **Acceptance**:
    - Outcome: Sidebar, panel, and every editor construction receive one activation queue.
    - Verify: command pnpm exec vitest run src/providers/TerminalEditorProvider.test.ts src/providers/TerminalPanelSerializer.test.ts src/extension.clipboardQueueAssembly.test.ts
  - **Plan**: `src/extension.ts`, `src/extension.clipboardQueueAssembly.test.ts`, `src/providers/TerminalViewProvider.ts`, `src/providers/TerminalEditorProvider.ts`, `src/providers/TerminalEditorProvider.test.ts`, `src/providers/TerminalPanelSerializer.ts`, `src/providers/TerminalPanelSerializer.test.ts` construct and dispose one queue, then thread it through sidebar, panel, cold editor, reopen, revive, and serializer paths with no optional or private queue fallback.

- [x] 2_3 Drop captured-image preparation when clipboard write fails — verified: pnpm exec vitest run src/providers/clipboardImageSync.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts exit 0
  - **Deps**: 2_2
  - **Refs**: specs/input-handler/spec.md#captured-image-clipboard-write-failure; design.md D7; design.md OBL-8; correlate-clipboard-image-commit/.reviews/round-1.md F001
  - **Boundary**: No successful trigger mapping, OS read behavior, queue capacity, or webview settlement behavior change.
  - **Acceptance**:
    - Outcome: A failed captured-image clipboard write produces no retained trigger.
    - Verify: command pnpm exec vitest run src/providers/clipboardImageSync.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts
  - **Plan**: `src/providers/clipboardImageSync.ts`, `src/providers/clipboardImageSync.test.ts`, `src/providers/TerminalViewProvider.test.ts`, `src/providers/TerminalEditorProvider.test.ts` distinguish successful clipboard ownership from false and thrown write outcomes, then return a miss result that the queue cannot commit.

## 3. Defer payload and settle from the webview

- [x] 3_1 Admit before browser probe and captured payload — verified: pnpm exec vitest run src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/imagePasteBridge.test.ts && pnpm exec vitest run src/webview/messaging/MessageRouter.test.ts exit 0
  - **Deps**: 2_3
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-queue-admission, clipboard-image-provisional-capture, clipboard-image-grant-before-payload, macos-native-ctrl-v-preview-boundary, clipboard-image-preview-outcome}; design.md D4, design.md D6; design.md OBL-2, design.md OBL-6
  - **Boundary**: No host queue implementation, result payload validation, generic text paste behavior, non-image clipboard routing, preview-cache capacity, or image-size increase.
  - **Acceptance**:
    - Outcome: Browser image probing and captured encoding begin only after active grant.
    - Verify: command pnpm exec vitest run src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/imagePasteBridge.test.ts
  - **Plan**: `src/webview/input/ClipboardImageRequestCoordinator.ts`, `src/webview/input/ClipboardImageRequestCoordinator.test.ts`, `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts`, `src/webview/imagePasteBridge.ts`, `src/webview/imagePasteBridge.test.ts`, `src/webview/messaging/MessageRouter.ts`, `src/webview/messaging/MessageRouter.test.ts`, `src/webview/main.ts` add provisional, admitted, granted, preparing, and result states; route admission and grant replies into that owner; permit one provisional unencoded item per webview; invoke `navigator.clipboard.read()`, normalization, and encoding only after grant; preserve immediate native macOS Ctrl+V; settle its queued preview hit or miss without a second trigger; and drop on text supersession or probe permission failure.

- [x] 3_2 Validate results and abandonment before consumption — verified: pnpm exec vitest run src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts exit 0
  - **Deps**: 3_1
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-result-validation, clipboard-image-expiry-and-revocation}; design.md D7; design.md OBL-4, design.md OBL-7; correlate-clipboard-image-commit/.reviews/round-1.md#{F002, F004}
  - **Boundary**: No host queue algorithm, message-union cleanup, modal definition, non-image clipboard behavior, or preview-cache capacity change.
  - **Acceptance**:
    - Outcome: Valid results settle once; malformed payloads and stale abandonment callbacks consume nothing.
    - Verify: command pnpm exec vitest run src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts
  - **Plan**: `src/webview/input/ClipboardImageRequestCoordinator.ts`, `src/webview/input/ClipboardImageRequestCoordinator.test.ts`, `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts`, `src/webview/main.ts` validate base64 and decoded 20 MiB size before consumption; implement captured and Windows commit or drop plus macOS preview complete or drop outcomes; fire the exact 15,000 ms abandonment callback; prove unrelated and same-request-id replacement entries use different host lease ids and survive stale callbacks; and prove no result or timer can settle twice.

- [x] 3_3 Remove uncorrelated production protocol seams — verified: pnpm run check-types && pnpm exec vitest run src/types/messages.contract.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/imagePasteBridge.test.ts src/webview/messaging/MessageRouter.test.ts exit 0
  - **Deps**: 3_2
  - **Refs**: specs/input-handler/spec.md#correlated-clipboard-image-boundary; design.md D7; correlate-clipboard-image-commit/.reviews/round-1.md F005
  - **Boundary**: No queue state algorithm, result outcome behavior, modal semantics, or unrelated message migration.
  - **Acceptance**:
    - Outcome: Omitting request correlation fails at the production type boundary.
    - Verify: command pnpm run check-types && pnpm exec vitest run src/types/messages.contract.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/imagePasteBridge.test.ts src/webview/messaging/MessageRouter.test.ts
  - **Plan**: `src/types/messages.ts`, `src/types/messages.contract.test.ts`, `src/providers/TerminalViewProvider.ts`, `src/providers/TerminalViewProvider.test.ts`, `src/providers/TerminalEditorProvider.ts`, `src/providers/TerminalEditorProvider.test.ts`, `src/webview/input/ClipboardImageRequestCoordinator.ts`, `src/webview/input/ClipboardImageRequestCoordinator.test.ts`, `src/webview/input/ClipboardImageCommit.integration.test.ts`, `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts`, `src/webview/imagePasteBridge.ts`, `src/webview/imagePasteBridge.test.ts`, `src/webview/main.ts`, `src/webview/messaging/MessageRouter.ts`, `src/webview/messaging/MessageRouter.test.ts` require nonempty request identity and coordinator parameters, remove fallback sender branches and transitional wrappers, remove legacy uncorrelated image replies from production message types and routing, migrate affected witnesses to leased messages, and add compile-time caller-boundary witnesses.

## 4. Prove shared clipboard association

- [x] 4_1 Reproduce and close overwrite and stale-target schedules — verified: pnpm exec vitest run src/webview/input/ClipboardImageSerialization.integration.test.ts exit 0
  - **Deps**: 3_3
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-operation-serialization, clipboard-image-commit-association, clipboard-image-atomic-settlement, macos-native-ctrl-v-preview-boundary, clipboard-image-preview-outcome, clipboard-image-settlement-ownership}; design.md D2, design.md D3, design.md D5, design.md D6, design.md D9; design.md OBL-1, design.md OBL-3, design.md OBL-5, design.md OBL-6, design.md OBL-7, design.md OBL-8; correlate-clipboard-image-commit/.reviews/round-1.md F001
  - **Boundary**: No non-image clipboard serialization, cross-window lock, external clipboard detection, strict physical modal veto, capacity change, or unrelated provider behavior.
  - **Acceptance**:
    - Outcome: Divergent panes commit only their own prepared image operation to the currently authorized PTY.
    - Verify: command pnpm exec vitest run src/webview/input/ClipboardImageSerialization.integration.test.ts
  - **Plan**: `src/webview/input/ClipboardImageSerialization.integration.test.ts`, `src/providers/ClipboardImageOperationQueue.ts`, `src/providers/TerminalViewProvider.ts`, `src/providers/TerminalEditorProvider.ts`, `src/session/SessionManager.ts`, `src/webview/input/ClipboardImageRequestCoordinator.ts`, `src/webview/input/TerminalCaptureOwnership.ts` execute both provider families across two deferred images; hold B's result while A attempts preparation; prove terminal write precedes A grant; prove macOS preview starts only after grant and emits no second trigger; and reject foreign origin, replaced webview, replaced PTY, expiry, disposal, saturation, malformed result, cache failure, clipboard-write failure, and kill-before-close schedules.

## 5. Reconcile the documented state machine

- [x] 5_1 Document queue ownership, authority, process join, and residuals — verified: manual — Reconciled keyboard-input.md with the three serialized image flows, capacity 16, provisional/grant deferral, authority-bound host settlement, child-close join, macOS native Ctrl+V residual, disposal, failures, and explicit out-of-scope clipboard actors.
  - **Deps**: 4_1
  - **Refs**: specs/input-handler/spec.md#{clipboard-image-operation-serialization, clipboard-image-queue-admission, clipboard-image-provisional-capture, clipboard-image-grant-before-payload, clipboard-image-settlement-ownership, clipboard-image-commit-association, clipboard-image-atomic-settlement, macos-native-ctrl-v-preview-boundary, clipboard-image-preview-outcome, clipboard-image-delivery, clipboard-image-expiry-and-revocation, clipboard-image-result-validation, captured-image-clipboard-write-failure, correlated-clipboard-image-boundary}; design.md D1, design.md D4, design.md D5, design.md D6, design.md D8; asimov/specs/design-doc-accuracy/spec.md#keyboard-input-documentation
  - **Acceptance**:
    - Outcome: Keyboard documentation matches the accepted image-flow boundary and queue state machine.
    - Verify: none — documentation-only contract reconciliation
  - **Plan**: `docs/design/keyboard-input.md` documents the three covered flows, host capacity 16, one provisional item per webview, pre-grant browser-probe deferral, process cancellation and child-close join, immediate macOS Ctrl+V residual, terminal authority and PTY rotation, host settlement ordering, delivery and write failure, disposal, and explicit residuals for non-image clipboard paths, other windows, other extensions, and external applications.

## 6. Close review round 1

- [x] 6_1 Close round-1 findings — verified: pnpm run check-types && pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts src/providers/clipboardImageSync.test.ts src/providers/readBytesBounded.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/input/ClipboardImageSerialization.integration.test.ts src/webview/messaging/MessageRouter.test.ts exit 0
  - **Deps**: 5_1
  - **Refs**: .reviews/round-1.md#{F001,F002,F003,F005}; design.md D2, design.md D4, design.md D5, design.md D6; design.md OBL-1, design.md OBL-3, design.md OBL-4, design.md OBL-6
  - **Boundary**: No new clipboard flow, capacity change, strict physical modal veto, generic input serialization, or provider API migration; F004 remains audit backlog because all shipped routes already pass the singleton.
  - **Acceptance**:
    - Outcome: Expired or rejected work clears without stale cache/input effects, read-only Finder reads release on revocation, and Windows host paste leaves no redundant browser probe.
    - Verify: command pnpm run check-types && pnpm exec vitest run src/providers/ClipboardImageOperationQueue.test.ts src/providers/clipboardImageSync.test.ts src/providers/readBytesBounded.test.ts src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/input/ClipboardImageSerialization.integration.test.ts src/webview/messaging/MessageRouter.test.ts
  - **Plan**: `src/types/messages.ts`, `src/providers/ClipboardImageOperationQueue.ts`, `src/providers/ClipboardImageOperationQueue.test.ts`, `src/providers/clipboardImageSync.ts`, `src/providers/clipboardImageSync.test.ts`, `src/providers/readBytesBounded.ts`, `src/providers/readBytesBounded.test.ts`, `src/providers/TerminalViewProvider.ts`, `src/providers/TerminalViewProvider.test.ts`, `src/providers/TerminalEditorProvider.ts`, `src/providers/TerminalEditorProvider.test.ts`, `src/webview/input/ClipboardImageRequestCoordinator.ts`, `src/webview/input/ClipboardImageRequestCoordinator.test.ts`, `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts`, `src/webview/input/ClipboardImageCommit.integration.test.ts`, `src/webview/input/ClipboardImageSerialization.integration.test.ts`, `src/webview/messaging/MessageRouter.test.ts` carry host grant expiry into client currentness, return explicit rejected admission on missing terminal authority, race bounded read-only Finder reads against abort, cancel Windows keydown probing before host-read admission, and add regression witnesses.

## 7. Close review round 2

- [x] 7_1 Correlate revocation and retain Finder I/O ownership — verified: pnpm run check-types && pnpm exec vitest run src/types/messages.contract.test.ts src/providers/ClipboardImageOperationQueue.test.ts src/providers/clipboardImageSync.test.ts src/providers/readBytesBounded.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/input/ClipboardImageSerialization.integration.test.ts src/webview/messaging/MessageRouter.test.ts exit 0
  - **Deps**: 6_1
  - **Refs**: .reviews/round-2.md#{F001,F003}; specs/input-handler/spec.md#{clipboard-image-expiry-and-revocation,clipboard-image-physical-preparation-revocation}; design.md D2, design.md D4, design.md D8; design.md OBL-1, design.md OBL-4, design.md OBL-6
  - **Boundary**: No new clipboard flow, queue-capacity change, strict physical modal veto, non-image serialization, cross-window lock, or reclaimable worker/process subsystem; F004 remains extension-assembly audit backlog and reclaimable Finder I/O remains filesystem audit backlog.
  - **Acceptance**:
    - Outcome: Host expiry and Finder abort retain physical ownership until correlated acknowledgment or underlying filesystem settlement.
    - Verify: command pnpm run check-types && pnpm exec vitest run src/types/messages.contract.test.ts src/providers/ClipboardImageOperationQueue.test.ts src/providers/clipboardImageSync.test.ts src/providers/readBytesBounded.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts src/webview/input/TerminalCaptureOwnership.test.ts src/webview/input/ClipboardImageCommit.integration.test.ts src/webview/input/ClipboardImageSerialization.integration.test.ts src/webview/messaging/MessageRouter.test.ts
  - **Plan**: `asimov/changes/serialize-clipboard-image-operations/design.md`, `asimov/changes/serialize-clipboard-image-operations/specs/input-handler/spec.md`, `docs/design/keyboard-input.md`, `src/types/messages.ts`, `src/types/messages.contract.test.ts`, `src/providers/ClipboardImageOperationQueue.ts`, `src/providers/ClipboardImageOperationQueue.test.ts`, `src/providers/clipboardImageSync.ts`, `src/providers/clipboardImageSync.test.ts`, `src/webview/input/ClipboardImageRequestCoordinator.ts`, `src/webview/input/ClipboardImageRequestCoordinator.test.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts`, `src/webview/input/ClipboardImageCommit.integration.test.ts`, `src/webview/input/ClipboardImageSerialization.integration.test.ts`, `src/webview/messaging/MessageRouter.ts`, `src/webview/messaging/MessageRouter.test.ts`, `src/webview/main.ts` replace host absolute grant timestamps with correlated revocation acknowledgment while the host retains cache-capable physical ownership, keep independent client cleanup timers as local invalidation only, remove the Finder abort race, restore regular-file checking, and prove disparate clocks plus stalled underlying reads cannot overlap a successor.

## 8. Close review round 3

- [x] 8_1 Enforce image bounds before allocation and transport — verified: pnpm run check-types && pnpm exec vitest run src/providers/clipboardImageSync.test.ts src/providers/readBytesBounded.test.ts src/webview/imagePasteBridge.test.ts src/webview/input/TerminalCaptureOwnership.test.ts exit 0
  - **Deps**: 7_1
  - **Refs**: .reviews/round-3.md#{F006,F007}; specs/input-handler/spec.md#{clipboard-image-grant-before-payload,clipboard-image-result-validation,clipboard-image-physical-preparation-revocation}; design.md D4, design.md D7; design.md OBL-2, design.md OBL-4, design.md OBL-7
  - **Boundary**: No pixel-dimension limit, image-format change, queue-capacity change, new clipboard flow, F008 client-work registry, or F004 provider API migration.
  - **Acceptance**:
    - Outcome: Image work respects the 20 MiB allocation boundary.
    - Verify: command pnpm run check-types && pnpm exec vitest run src/providers/clipboardImageSync.test.ts src/providers/readBytesBounded.test.ts src/webview/imagePasteBridge.test.ts src/webview/input/TerminalCaptureOwnership.test.ts
  - **Plan**: `src/providers/clipboardImageSync.ts`, `src/providers/clipboardImageSync.test.ts`, `src/webview/imagePasteBridge.ts`, `src/webview/imagePasteBridge.test.ts`, `src/webview/input/TerminalCaptureOwnership.ts`, `src/webview/input/TerminalCaptureOwnership.test.ts` read generated macOS and Windows clipboard PNGs through the existing bounded helper, reject raw and trimmed base64 lengths above the decoded cap before validation and decode, reject normalized PNGs above the cap before encoding and preparation, cache captured images only after bounded preparation is posted, and add allocation-order regressions.
