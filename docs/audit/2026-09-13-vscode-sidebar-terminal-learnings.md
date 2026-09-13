# Audit — Learnings from `vscode-sidebar-terminal`

**Date**: 2026-09-13  
**AnyWhere Terminal baseline**: `694ea7b2`  
**Reference baseline**: `17ccc312`  
**Reference root**: `../vscode-sidebar-terminal`  
**Status**: research only — **nothing in this audit has been implemented**

Four read-only passes compared architecture, terminal mechanics, webview UX, and engineering practices. No source, configuration, dependency, plan, or test file was changed as part of the investigation. No build or test command was run.

This file is the durable trace. It records candidates and rejected transplants; it is not implementation approval. Every candidate remains **NOT STARTED** until separately selected and planned.

## Executive decision

AnyWhere Terminal should borrow a small set of UX coordination and recovery patterns. It should not transplant the reference's terminal architecture wholesale.

AnyWhere Terminal is already stronger in the areas where correctness risk is highest:

- exact session-ID routing;
- raw PTY byte preservation;
- bounded output buffering with ACK-based backpressure;
- resize coordination for split panes;
- lossless, race-aware snapshot persistence;
- bounded and idempotent PTY shutdown;
- CSP/resource-root boundaries and strict privileged message guards;
- fail-closed local packaging and release checks.

The reference is most useful for:

- recoverable UI states;
- mutation coordination;
- terminal-tab accessibility;
- WebGL fallback recovery;
- restored-CWD recovery;
- terminal search and launch profiles;
- CI diagnostics, visual coverage, and multi-OS smoke-test ideas.

## Candidate register

| ID | Priority | Decision | Candidate | Status |
|---|---:|---|---|---|
| VST-01 | P0 | Adopt | Refresh xterm after WebGL context loss | NOT STARTED |
| VST-02 | P0 | Adapt | Route terminal shortcuts only when the terminal owns keyboard input | NOT STARTED |
| VST-03 | P0 | Adapt | Add IME composition fail-safe reset paths | NOT STARTED |
| VST-04 | P1 | Adopt | Track pending terminal mutations by request ID and host acknowledgement | NOT STARTED |
| VST-05 | P1 | Adapt | Give terminal tabs ARIA tab semantics and roving keyboard focus | NOT STARTED |
| VST-06 | P1 | Adapt | Recover restored sessions when their persisted CWD no longer exists | NOT STARTED |
| VST-07 | P1 | Adapt | Add fail-closed PR/main CI using the existing project gates | NOT STARTED |
| VST-08 | P1 | Adapt | Add real extension-host and multi-OS PTY smoke coverage | NOT STARTED |
| VST-09 | P2 | Adopt | Add search over the active xterm buffer | NOT STARTED |
| VST-10 | P2 | Adapt | Extract a narrow shared inbound handler for terminal surfaces | NOT STARTED |
| VST-11 | P2 | Adapt | Support named VS Code terminal profiles | NOT STARTED |
| VST-12 | P2 | Adapt | Micro-batch terminal input for at most one event-loop turn | NOT STARTED |
| VST-13 | P2 | Adapt | Replace initialization-error banners with a recoverable root state | NOT STARTED |
| VST-14 | P2 | Adapt | Add deterministic webview visual regression coverage | NOT STARTED |
| VST-15 | P2 | Adapt | Add one dependency-update bot and remove unbounded `latest` versions | NOT STARTED |
| VST-16 | P3 | Adapt conditionally | Evaluate Unicode11 width handling behind compatibility fixtures | NOT STARTED |
| VST-17 | P3 | Adapt conditionally | Add a separate extension-host bundle budget | NOT STARTED |

## Candidate evidence

### VST-01 — refresh xterm after WebGL context loss

The reference disposes the failed WebGL addon and explicitly refreshes the terminal:

- `../vscode-sidebar-terminal/src/webview/optimizers/RenderingOptimizer.ts:211-239`
- `../vscode-sidebar-terminal/src/webview/optimizers/RenderingOptimizer.ts:295-325`

AnyWhere Terminal disposes the addon and permanently marks WebGL unavailable, but does not force a repaint:

- `src/webview/terminal/TerminalFactory.ts:129-143`
- `src/webview/terminal/TerminalFactory.ts:424-438`

**Landing shape:** after disposing WebGL on context loss, call `terminal.refresh(0, terminal.rows - 1)`. Keep the existing global failure flag so the renderer is not retried repeatedly. Do not copy the reference's broader GPU preflight machinery.

**Expected value:** prevents blank or stale rows after a GPU/context reset.  
**Risk/effort:** very low.

### VST-02 — make keyboard ownership focus-aware

The reference arbitrates IME/workbench handling before xterm receives input and reports focus transitions:

- `../vscode-sidebar-terminal/src/webview/managers/input/handlers/KeyboardShortcutSetupHandler.ts:69-123`
- `../vscode-sidebar-terminal/src/webview/managers/InputManager.ts:300-387`

AnyWhere Terminal's global capture handler can route terminal shortcuts while focus is inside search, inline rename, or a dialog:

- `src/webview/main.ts:1460-1531`

**Landing shape:** centralize a `terminalOwnsKeyboard` guard. Editable controls, active modal surfaces, and inline rename should retain input unless a shortcut is intentionally global. Preserve the existing macOS terminal shortcuts when xterm is the owner.

**Do not copy:** a static shadow keybinding map that can drift from user-configured VS Code keybindings.

### VST-03 — add IME fail-safe resets

The reference clears stale composition state after window blur, document hiding, and a bounded timeout:

- `../vscode-sidebar-terminal/src/webview/managers/input/handlers/IMEHandler.ts:137-152`
- `../vscode-sidebar-terminal/src/webview/managers/input/handlers/IMEHandler.ts:279-332`

AnyWhere Terminal currently toggles one flag only on `compositionstart` and `compositionend`:

- `src/webview/main.ts:1441-1446`
- `src/webview/InputHandler.ts:55-57`

**Landing shape:** add cancellable reset paths for blur, `visibilitychange` to hidden, and a bounded timeout. Keep xterm's native composition textarea behavior; do not port the reference's larger IME state machine or cursor styling.

### VST-04 — track pending terminal mutations

The reference keeps pending create/delete operations, serializes transitions, and reconciles against host-authoritative state:

- `../vscode-sidebar-terminal/src/webview/coordinators/TerminalOperationsCoordinator.ts:153-251`
- `../vscode-sidebar-terminal/src/webview/coordinators/TerminalOperationsCoordinator.ts:259-300`
- `../vscode-sidebar-terminal/src/webview/coordinators/TerminalOperationsCoordinator.ts:396-492`
- `../vscode-sidebar-terminal/src/webview/coordinators/TerminalStateCoordinator.ts:62-128`

AnyWhere Terminal protects split requests separately, while new/close paths still post fire-and-forget messages:

- `src/webview/main.ts:505-530`
- `src/webview/main.ts:553-555`

**Landing shape:** use request IDs for create, close, rename, and split. Disable or deduplicate controls while a request is pending. Resolve only after host acknowledgement such as `tabCreated`, `tabRemoved`, or `tabRenamed`, or surface an explicit bounded timeout. Do not optimistically mutate the terminal catalog; navigation remains host-authoritative.

**Expected value:** prevents double-click duplication, delayed-response races, and stale host state from undoing a visible action.

### VST-05 — add proper terminal-tab semantics

The reference uses `tablist`, `tab`, `aria-selected`, and `aria-controls`:

- `../vscode-sidebar-terminal/src/webview/components/TerminalTabList.ts:475-590`

AnyWhere Terminal tabs are clickable `div` elements without tab roles, roving focus, or Arrow/Home/End navigation:

- `src/providers/webviewHtml.ts:788-792`
- `src/webview/TabBarUtils.ts:350-428`
- `src/webview/TabBarUtils.ts:500-528`

A stronger local pattern already exists in the Vault panel:

- `src/webview/vault/VaultPanel.ts:582-632`

**Landing shape:** reuse the local roving-tabindex pattern. Arrow/Home/End moves focus; Enter/Space activates and then returns focus to xterm. Keep the close control as a sibling button rather than nesting it inside the tab button. Include keyboard-accessible reorder only if drag reorder remains part of the same surface.

### VST-06 — recover from a deleted restored CWD

The reference retries usable working directories when spawn fails:

- `../vscode-sidebar-terminal/src/terminals/TerminalSpawner.ts:24-69`
- `../vscode-sidebar-terminal/src/terminals/TerminalSpawner.ts:89-138`

AnyWhere Terminal currently forwards a restored CWD into one spawn attempt:

- `src/session/SessionManager.ts:448-501`

A deleted worktree can therefore make session restore fail even though the configured shell is valid.

**Landing shape:** retry only errors attributable to the working directory, using `persisted CWD → workspace root → home`. Tell the user when the CWD was replaced. A shell fallback is allowed only when the shell was auto-detected; never silently replace a configured custom shell. Keep the fallback platform-aware.

### VST-07 — add fail-closed PR/main CI

The reference has useful CI surfaces, but many of its tests and security checks are allowed to fail:

- `../vscode-sidebar-terminal/.github/workflows/ci.yml:106-119`
- `../vscode-sidebar-terminal/.github/workflows/ci.yml:160-206`
- `../vscode-sidebar-terminal/.github/workflows/ci.yml:240-255`
- `../vscode-sidebar-terminal/.github/workflows/tdd-quality-check.yml:46-66`

AnyWhere Terminal already has a strong local package path:

- `package.json:638-647`
- `scripts/check-vsix-contents.mjs:17-68`
- `scripts/release.sh:38-71`

Its current Windows workflow is a narrow branch-specific spike rather than the default PR/main gate:

- `.github/workflows/verify-windows-worktree-entry.yml:20-57`

**Landing shape:** add a least-privilege PR/main workflow that fails on typecheck, lint, unit tests, package, runtime-require validation, size checks, or VSIX-content checks. Upload logs/reports on failure without converting a declared gate to `continue-on-error`.

### VST-08 — distinguish webview tests from real extension-host smoke tests

The reference publishes useful Playwright traces, screenshots, video, and reports:

- `../vscode-sidebar-terminal/.github/workflows/e2e-tests.yml:54-75`

Its runner serves static fixtures rather than installing and activating the extension in VS Code:

- `../vscode-sidebar-terminal/playwright.config.ts:87-98`

AnyWhere Terminal's current extension-host test only proves that a workspace opens:

- `src/test/host/extension.test.ts:1-11`

**Landing shape:** maintain two explicitly named lanes:

1. **Webview component/visual lane** for deterministic DOM and screenshot behavior.
2. **Extension-host smoke lane** that packages, installs, activates, opens a terminal, exercises the PTY-load boundary, and verifies disposal.

Run at least one supported target on Windows, macOS, and Linux. Do not call a static-fixture browser lane extension E2E.

### VST-09 — add xterm buffer search

The reference loads the xterm search addon and supports next/previous, case sensitivity, whole-word, and regex matching:

- `../vscode-sidebar-terminal/src/webview/managers/TerminalAddonManager.ts:142-152`
- `../vscode-sidebar-terminal/src/webview/managers/FindInTerminalManager.ts:458-565`

AnyWhere Terminal currently bundles fit, serialize, web-links, WebGL, and headless support, but no search addon:

- `package.json:678-683`
- `src/webview/terminal/TerminalFactory.ts:263-271`

**Landing shape:** add `@xterm/addon-search` and a small overlay scoped to the active pane. Escape closes it; Cmd/Ctrl+G and Shift+Cmd/Ctrl+G navigate. Specify behavior when panes or tabs change while search is open.

### VST-10 — extract only the shared inbound terminal core

The reference centralizes provider message registration:

- `../vscode-sidebar-terminal/src/providers/SecondaryTerminalProvider.ts:408-520`
- `../vscode-sidebar-terminal/src/providers/handlers/MessageHandlerRegistrar.ts:56-84`
- `../vscode-sidebar-terminal/src/providers/handlers/MessageHandlerRegistrar.ts:127-268`

AnyWhere Terminal has two large surface handlers with repeated PTY routing behavior:

- `src/providers/TerminalViewProvider.ts:844-1333`
- `src/providers/TerminalEditorProvider.ts:607-890`

The local `FileTreeHost` companion already demonstrates a safer extraction shape:

- `src/providers/fileTreeHost.ts:1-18`
- `src/providers/fileTreeHost.ts:331-483`

**Landing shape:** share only input, resize, ACK, scrollback reply, navigation commit, and session/view ownership validation. Keep vault, worktree, retry policy, and surface capability decisions in their providers. The editor intentionally exposes fewer capabilities:

- `src/providers/TerminalEditorProvider.ts:986-1009`
- `src/providers/TerminalViewProvider.ts:1396-1419`

This refactor is worth doing when one of these message families next changes; it is not an independent architecture rewrite.

### VST-11 — support named terminal profiles

The reference reads platform profiles and resolves explicit/default/fallback selections:

- `../vscode-sidebar-terminal/src/services/TerminalProfileService.ts:43-59`
- `../vscode-sidebar-terminal/src/services/TerminalProfileService.ts:94-131`
- `../vscode-sidebar-terminal/src/services/TerminalProfileService.ts:195-272`

AnyWhere Terminal currently supports per-platform shell path/args or `vscode.env.shell`:

- `src/settings/SettingsReader.ts:76-94`
- `src/settings/SettingsReader.ts:253-275`
- `src/pty/PtyManager.ts:115-169`

**Landing shape:** normalize VS Code terminal profiles into launch configurations containing path/source, args, CWD, and environment. Preserve the current auto-detected shell as the default. Do not copy the reference parser as-is because it ignores valid VS Code profiles represented by `source` rather than `path`.

### VST-12 — micro-batch terminal input conservatively

The reference groups input per terminal for one short turn and flushes control input immediately:

- `../vscode-sidebar-terminal/src/webview/managers/input/services/InputFlushingService.ts:38-104`
- `../vscode-sidebar-terminal/src/webview/managers/input/services/InputFlushingService.ts:110-132`

AnyWhere Terminal posts one IPC message for each xterm `onData` callback:

- `src/webview/terminal/TerminalFactory.ts:200-209`

**Landing shape:** batch per session for no more than one event-loop turn; flush paste, newline, control, and escape input immediately; cancel buffered work when a pane is disposed. Continue using `onData`, not `onKey`, so xterm remains responsible for normalized terminal bytes.

This is a message-churn optimization, not a correctness requirement. Measure before promoting it above P2.

### VST-13 — make initialization failure recoverable

The reference provides loading/empty primitives and an error surface with retry/details:

- `../vscode-sidebar-terminal/src/webview/managers/ui/LoadingIndicatorService.ts:47-134`
- `../vscode-sidebar-terminal/src/services/webview/WebViewHtmlGenerationService.ts:103-165`

AnyWhere Terminal sends initialization errors but currently presents them through a dismissible banner:

- `src/providers/TerminalViewProvider.ts:1555-1564`
- `src/webview/ui/BannerService.ts:14-40`

**Landing shape:** use a root-level initialization-failed state with escaped text, `role="alert"`, an explicitly named Retry button, and optional details. Loading uses `aria-busy` and a polite status. Preserve the existing empty-scope state, which is a normal recoverable condition:

- `src/webview/emptyScopeRegion.ts:19-77`

**Do not copy:** the reference's raw string interpolation in fallback/error HTML.

### VST-14 — add deterministic visual regression coverage

The reference configures platform snapshots, disables animation, and emits JSON/JUnit reports:

- `../vscode-sidebar-terminal/playwright.config.ts:23-55`

Its visual regression job is non-blocking:

- `../vscode-sidebar-terminal/.github/workflows/ci.yml:240-255`

**Landing shape:** start with one canonical OS and deterministic states for tab bar, split layout, Vault, and Worktree surfaces. Make stable snapshots blocking. Multi-OS snapshots remain diagnostic until font/rendering variance is controlled. Never describe a `continue-on-error` check as a quality gate.

### VST-15 — automate dependency updates without duplicate bots

The reference enables both Renovate and Dependabot:

- `../vscode-sidebar-terminal/renovate.json:1-5`
- `../vscode-sidebar-terminal/.github/dependabot.yml:1-41`

AnyWhere Terminal currently has unbounded `latest` dependencies:

- `package.json:664-694`

**Landing shape:** choose exactly one update bot, include GitHub Actions, group low-risk updates intentionally, and replace `latest` with reviewable version ranges and lockfile changes. Do not run two overlapping bots.

### VST-16 — evaluate Unicode11 width handling only with fixtures

The reference enables `@xterm/addon-unicode11`:

- `../vscode-sidebar-terminal/src/webview/managers/TerminalAddonManager.ts:158-164`
- `../vscode-sidebar-terminal/src/webview/services/terminal/TerminalConfigService.ts:180-184`

AnyWhere Terminal does not load a Unicode width addon:

- `package.json:678-683`
- `src/webview/terminal/TerminalFactory.ts:8-11`

**Landing condition:** fixture tests must first cover emoji ZWJ sequences, combining marks, CJK full-width characters, box drawing, and representative tmux/vim output against the exact installed xterm version. Do not enable the addon by default until compatibility is demonstrated.

### VST-17 — consider a separate extension-host bundle budget

The reference defines separate host and webview ceilings:

- `../vscode-sidebar-terminal/scripts/check-bundle-size.js:17-21`

Its normal package path does not consistently enforce them:

- `../vscode-sidebar-terminal/package.json:1157-1163`
- `../vscode-sidebar-terminal/.github/workflows/ci.yml:131-132`

AnyWhere Terminal already enforces the webview/package path:

- `package.json:638-647`

**Landing shape:** establish a measured extension-host baseline and add a separate ceiling to the existing fail-closed package gate. Do not choose an arbitrary budget or copy an unenforced script.

## Rejected transplant register

| ID | Decision | Do not copy | Reason |
|---|---|---|---|
| VST-R01 | Skip | DI container/EventBus/facade framework | Adds hidden dependencies without reducing provider ownership complexity |
| VST-R02 | Skip | Reference `TerminalManager`/coordinator decomposition | Late-bound dependencies can remain stale inside already-created coordinators |
| VST-R03 | Skip | Reference PTY output buffer | Lacks AnyWhere's byte cap, ACK, and high/low-watermark flow control |
| VST-R04 | Skip | ANSI filtering on PTY output | Changes terminal semantics and can corrupt TUI/snapshot behavior |
| VST-R05 | Skip | Fallback from unknown session ID to active/first terminal | Can send keystrokes or resize to the wrong process |
| VST-R06 | Skip | DOM-line autosave/restore | Loses empty-line and exact-stream behavior; weaker race guarantees |
| VST-R07 | Skip | Reference resize architecture | AnyWhere already handles zero-size, split trees, and per-tab debounce |
| VST-R08 | Skip | Direct PTY `kill()` lifecycle | AnyWhere already has bounded flush, grace deadline, and SIGKILL fallback |
| VST-R09 | Skip | Raw terminal input/output logging | Terminal streams can contain credentials and private data |
| VST-R10 | Skip | Fail-open CI, unpinned actions, broad workflow write permissions | Produces false confidence and unnecessarily expands supply-chain authority |
| VST-R11 | Skip | Webpack `transpileOnly` plus hard-coded chunk inventory | Weakens type/package failure behavior without a measured startup need |
| VST-R12 | Skip | Permissive rule-based validation for privileged messages | Unknown commands/rules can pass weak generic validation |
| VST-R13 | Retracted | Explicit DSR/CPR handler for `CSI 6n` | Installed xterm already handles it and emits the reply through `onData` |

### VST-R01/R02 — keep dependency ownership explicit

The reference defines a dynamic DI container but still manually constructs much of the extension and leaves providers holding many services:

- `../vscode-sidebar-terminal/src/core/DIContainer.ts:75-170`
- `../vscode-sidebar-terminal/src/core/DIContainer.ts:217-254`
- `../vscode-sidebar-terminal/src/core/ExtensionLifecycle.ts:65-208`
- `../vscode-sidebar-terminal/src/providers/SecondaryTerminalProvider.ts:73-111`

Its terminal facade creates a process coordinator before shell integration is bound, then updates only the facade field:

- `../vscode-sidebar-terminal/src/terminals/TerminalManager.ts:51-62`
- `../vscode-sidebar-terminal/src/terminals/TerminalManager.ts:130-135`
- `../vscode-sidebar-terminal/src/terminals/TerminalManager.ts:469-470`
- `../vscode-sidebar-terminal/src/terminals/TerminalProcessCoordinator.ts:44-97`

AnyWhere Terminal's explicit collaborators and ordered teardown better preserve lifecycle invariants:

- `src/session/SessionManager.ts:148-276`
- `src/extension.ts:2351-2369`
- `src/pty/PtySession.ts:242-359`
- `src/session/SessionManager.ts:1233-1256`
- `src/session/SessionManager.ts:1439-1469`

Only extract a collaborator when it owns an independent lifecycle/invariant and receives immutable constructor dependencies or an explicit rebind API.

### VST-R03/R04 — preserve the current PTY stream and backpressure design

The reference batches chunks on fixed thresholds and filters selected ANSI sequences:

- `../vscode-sidebar-terminal/src/terminals/TerminalDataBufferManager.ts:33-105`
- `../vscode-sidebar-terminal/src/terminals/TerminalDataBufferManager.ts:114-180`

AnyWhere Terminal already has adaptive flush, a 1 MiB cap, FIFO eviction, ACK accounting, and PTY pause/resume:

- `src/session/OutputBuffer.ts:40-60`
- `src/session/OutputBuffer.ts:143-260`
- `src/session/OutputBuffer.ts:343-415`
- `src/webview/main.ts:710-725`

`PtySession` observes control sequences while preserving byte-identical output:

- `src/pty/PtySession.ts:152-170`

Do not mutate ANSI output to obtain a presentation effect. Use explicit terminal/snapshot state instead.

### VST-R05 — retain exact-ID routing

The reference falls back from an invalid/missing terminal ID to the active terminal and then the first terminal:

- `../vscode-sidebar-terminal/src/terminals/TerminalIOCoordinator.ts:26-60`

AnyWhere Terminal performs exact lookup and validates pane ownership:

- `src/session/SessionManager.ts:770-808`
- `src/providers/WorktreeHost.ts:290-309`

A stale webview should no-op or receive an explicit rejection; it must never redirect input to another process.

### VST-R06/R07/R08 — keep current restore, resize, and shutdown mechanics

The reference serializes webview state into lines and restores with `writeln`:

- `../vscode-sidebar-terminal/src/webview/services/terminal/TerminalAutoSaveService.ts:140-150`
- `../vscode-sidebar-terminal/src/webview/managers/SessionRestoreManager.ts:141-164`

AnyWhere Terminal keeps a headless mirror, waits for the write barrier, and persists through generation-aware temp-file replacement:

- `src/session/SnapshotPersistence.ts:104-126`
- `src/session/SessionStorage.ts:274-367`
- `src/session/SessionManager.ts:402-680`

Current resize coordination is also stronger for split panes and hidden/zero-size surfaces:

- `src/webview/resize/ResizeCoordinator.ts:48-177`
- `src/webview/SplitContainer.ts:45-100`
- `src/session/SessionManager.ts:1061-1078`

Current shutdown waits for output, enforces a hard deadline, and disposes subscriptions/timers:

- `src/pty/PtySession.ts:243-359`

### VST-R09/R10 — do not copy logging or CI security posture

The reference can log raw terminal input, output prefixes, and whole provider messages:

- `../vscode-sidebar-terminal/src/utils/ComponentLoggers.ts:39-47`
- `../vscode-sidebar-terminal/src/providers/SecondaryTerminalProvider.ts:479-499`

Its workflows include non-blocking security/test steps, an action pinned to `@master`, and broad workflow-level write permissions:

- `../vscode-sidebar-terminal/.github/workflows/ci.yml:106-119`
- `../vscode-sidebar-terminal/.github/workflows/ci.yml:160-206`
- `../vscode-sidebar-terminal/.github/workflows/build-platform-packages.yml:11-16`

Any future diagnostics should contain metadata only: event kind, bounded sizes/counts, durations, and pseudonymized IDs. Never capture terminal contents by default. CI actions must be pinned and permissions scoped per job.

### VST-R11/R12 — keep fail-closed builds and strict privileged guards

The reference's webpack path uses `transpileOnly` and a manually synchronized chunk list:

- `../vscode-sidebar-terminal/webpack.config.js:20-38`
- `../vscode-sidebar-terminal/webpack.config.js:147-177`
- `../vscode-sidebar-terminal/src/services/webview/WebViewHtmlGenerationService.ts:203-214`

AnyWhere Terminal typechecks before packaging and validates runtime assets:

- `package.json:638-647`
- `scripts/check-vsix-contents.mjs:17-68`

The reference validator permits commands without a dedicated rule to pass basic validation:

- `../vscode-sidebar-terminal/src/messaging/patterns/core/MessageValidator.ts:52-110`

AnyWhere Terminal uses exact-key and discriminated-union guards at privileged worktree/file boundaries:

- `src/providers/worktreeHost/messageGuards.ts:33-95`
- `src/providers/worktreeHost/messageGuards.ts:207-238`

A registry may be useful for low-risk routing, but it must have one production ingress and exhaustive-registration tests. It must not weaken privileged validation.

### VST-R13 — explicit DSR handling is unnecessary

The initial terminal-mechanics pass proposed an application-level response to device-status report `CSI 6n`. Verification against the installed `@xterm/xterm` 6.0.0 retracted that proposal.

Installed xterm already:

1. parses `Ps=6` and generates `ESC[row;colR`;
2. emits the reply through its core `onData` event;
3. forwards that event through the public terminal API.

Evidence:

- `node_modules/@xterm/xterm/src/common/InputHandler.ts:2653-2666`
- `node_modules/@xterm/xterm/src/common/services/CoreService.ts:61-82`
- `node_modules/@xterm/xterm/src/common/CoreTerminal.ts:124-142`
- `src/webview/terminal/TerminalFactory.ts:200-209`

AnyWhere Terminal already forwards all public `terminal.onData` events to the PTY. An explicit DSR parser would duplicate xterm behavior and risk double replies.

## Suggested selection order — not an implementation plan

If these candidates are later approved, evaluate them in this order:

1. **Low-risk hardening:** VST-01, VST-02, VST-03.
2. **Interaction correctness:** VST-04, VST-05, VST-06.
3. **Verification infrastructure:** VST-07, VST-08.
4. **User-facing capability:** VST-09, VST-11, VST-13.
5. **Measured/refactor work:** VST-10, VST-12, VST-14, VST-15, VST-16, VST-17.

Before implementation, each selected item needs its own acceptance criteria, focused tests, and explicit decision on whether it changes an existing design contract. Rejected items remain evidence against future wholesale ports from the reference repository.
