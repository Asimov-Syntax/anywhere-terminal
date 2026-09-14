# Keyboard & Input Handling — Detailed Design

## 1. Overview

Keyboard input reaches the shell through **three** layers, in this order:

| # | Layer | Registration | Purpose |
|---|---|---|---|
| 1 | Document-level **capture** adapters | `TerminalCaptureOwnership.install(document)` | Ownership-gated raw terminal shortcuts and clipboard-image ingress |
| 2 | xterm's `attachCustomKeyEventHandler` | per terminal, in `TerminalFactory` | Clipboard + terminal-local shortcuts; returns `false` to consume, `true` to let xterm convert the key to terminal data |
| 3 | Document-level **bubble** listener | `document.addEventListener("keydown", fn)` | Ctrl+Tab / Ctrl+Shift+Tab tab cycling |

Anything none of them claims falls through to xterm → `onData` → `postMessage({type:'input'})` → `pty.write()`.

Layer 1 exists because xterm's handler only sees events routed to its own textarea. Non-editable File Tree and Vault surfaces retain the active-pane terminal shortcuts, while an active modal or external text-editable owner receives no terminal capture traffic. The shared policy, adapters and correlated image-result settlement live in `input/TerminalCaptureOwnership.ts`; wiring is in `main.ts`.

### Reference Sources
- VS Code: `terminalInstance.ts` (custom key handler, bracketed paste)
- xterm.js: `attachCustomKeyEventHandler`, `terminal.modes.bracketedPasteMode`

---

## 2. Layer 1 — Document Capture Adapters

`input/TerminalCaptureOwnership.ts`, installed with `capture: true` from `main.ts`.

Before resolving a terminal target, all three production ingress paths apply one ownership order:

1. a connected, non-hidden `role="dialog" aria-modal="true"` denies globally;
2. otherwise xterm ancestry allows, including its helper textarea;
3. otherwise an external text-editable owner denies;
4. all other non-editable surfaces preserve the existing global shortcuts.

The raw shortcut adapter then resolves the active tab's focused pane if it has one, else the tab itself, so a split pane receives the input rather than the root tab. A tab with no resolvable target aborts the handler (`TerminalCaptureOwnership.ts:190-254`).

| Trigger | Modifier guard | Sent | Cite |
|---|---|---|---|
| `Enter` | `shiftKey && !meta && !ctrl && !alt` | `\x1b\r` (ESC+CR) — REPLs like Claude Code insert a newline instead of submitting | `TerminalCaptureOwnership.ts:199-204` |
| `ArrowLeft` (macOS) | `metaKey && !ctrl && !alt && !shift` | `\x01` (Ctrl+A) — readline beginning-of-line | `TerminalCaptureOwnership.ts:206-212` |
| `ArrowRight` (macOS) | same | `\x05` (Ctrl+E) — readline end-of-line | `TerminalCaptureOwnership.ts:213-218` |
| `Backspace` (macOS) | same | `\x15` (Ctrl+U) — kill line | `TerminalCaptureOwnership.ts:219-224` |
| `Backspace` (non-macOS) | `ctrlKey && !meta && !alt && !shift` | `\x15` | `TerminalCaptureOwnership.ts:227-239` |
| `ArrowLeft` (macOS) | `altKey && !meta && !ctrl && !shift` | `\x1bb` (ESC+b) — backward-word | `TerminalCaptureOwnership.ts:241-247` |
| `ArrowRight` (macOS) | same | `\x1bf` (ESC+f) — forward-word | `TerminalCaptureOwnership.ts:248-253` |

Every claimed branch calls `preventDefault()` + `stopPropagation()` and returns. Ownership denial occurs before target resolution, and the raw handler also no-ops while `isComposing` (`TerminalCaptureOwnership.ts:190-197`).

> These are sent as **raw PTY input** via `postMessage`, not `terminal.paste()` — `paste()` would wrap them in bracketed-paste markers and the shell would print `^U` literally rather than acting on it (`InputHandler.ts:115-118` documents the same reasoning for the xterm-level branch).

`macOptionIsMeta: false` (`TerminalFactory.ts:239`) means xterm does not generate ESC-prefixed sequences for Option — which is exactly why the Option+Arrow branches exist here.

---

## 3. Layer 2 — xterm `customKeyEventHandler`

### Decision Flow

```mermaid
flowchart TD
    A["KeyboardEvent from xterm"] --> B{"event.type === 'keydown'?"}
    B -->|"no (keyup)"| C["return true"]
    B -->|yes| D{"getIsComposing()?"}
    D -->|yes| E["return true — never interrupt IME"]
    D -->|no| S{"key === 'Escape'?"}
    S -->|"yes + hasSelection"| T["clearSelection(); return false"]
    S -->|"yes, no selection"| U["return true → \\x1b to shell"]
    S -->|no| F{"platform modifier held?<br>(metaKey on macOS, else ctrlKey)"}
    F -->|no| G["return true — normal typing"]
    F -->|yes| H{"event.key.toLowerCase()"}

    H -->|"c"| I{"hasSelection() && selection non-empty?"}
    I -->|yes| J["clipboard.writeText(sel)<br>clearSelection(); return false"]
    I -->|no| K["return true → xterm sends \\x03 (SIGINT)"]

    H -->|"v"| L["return false — xterm's native browser<br>paste event still fires"]
    H -->|"k"| M["terminal.clear()<br>postMessage({type:'clear', tabId})<br>return false"]
    H -->|"a"| P["selectAll(); return false"]
    H -->|"backspace"| R["postMessage({type:'input', data:'\\x15'})<br>return false"]
    H -->|other| Q["return true"]
```

Canonical implementation: `createKeyEventHandler()` — `src/webview/InputHandler.ts:46-126`. It is a factory returning a closure; every dependency is injected so it unit-tests without a browser.

> **Shift+Enter is not in this handler.** It is intercepted one layer up, at document capture, and `InputHandler.ts:69-71` says so explicitly.

### Notable details

- **Empty selection falls through.** The `c` branch requires both `hasSelection()` and a non-empty `getSelection()`; otherwise it returns `true` and xterm emits `\x03` (`InputHandler.ts:81-95`).
- **Clipboard write is fire-and-forget.** `writeText(...).catch(err => console.warn(...))` — a rejected write logs and does not block the selection clear (`InputHandler.ts:86-88`).
- **`clipboard` may be `undefined`.** `getClipboardProvider()` returns `undefined` when `navigator.clipboard` is absent; the copy branch then just clears the selection (`TerminalFactory.ts:160-168`).
- **`v` returns `false` deliberately.** That skips xterm's *keydown* processing but the browser's native Cmd+V still fires a `paste` event on xterm's textarea, which xterm captures and routes through `onData` (`InputHandler.ts:97-103`).

---

## 4. Layer 3 — Tab Cycling

`main.ts:1455-1460` (bubble phase) delegates to `handleTabKeyboardShortcut()` — `TabBarUtils.ts:500-528`.

| Key | Behavior | Cite |
|---|---|---|
| `Ctrl+Tab` | next tab, wrapping | `TabBarUtils.ts:285-286` |
| `Ctrl+Shift+Tab` | previous tab, wrapping | `TabBarUtils.ts:281-283` |

It returns `true` (so the caller calls `preventDefault()`) even when there is only one tab or the active tab is unknown — the shortcut is claimed unconditionally once `ctrlKey && key === "Tab"` matches (`TabBarUtils.ts:265-277`).

The cycle order is `Array.from(deps.terminals.keys())` over the **tab-bar data map**, which contains only root tabs (`TabBarUtils.ts:33-66`) — split panes are never cycled to.

---

## 5. Cmd+C Dual Behavior

### With selection → copy

```mermaid
sequenceDiagram
    actor User
    participant XT as xterm.js
    participant H as customKeyEventHandler
    participant CB as navigator.clipboard

    User->>XT: select text, press Cmd+C
    XT->>H: KeyboardEvent
    H->>XT: hasSelection() → true
    H->>XT: getSelection() → "text"
    H->>CB: writeText("text")  (fire-and-forget)
    H->>XT: clearSelection()
    H-->>XT: false (event consumed)
```

### Without selection → SIGINT

```mermaid
sequenceDiagram
    actor User
    participant XT as xterm.js
    participant EXT as Extension Host
    participant PTY as node-pty

    User->>XT: Cmd+C, nothing selected
    XT->>XT: handler → hasSelection() false → return true
    Note over XT: xterm converts to \x03 (ETX)
    XT->>EXT: onData('\x03') → postMessage({type:'input'})
    EXT->>PTY: pty.write('\x03')
    Note over PTY: SIGINT to the foreground process group
```

On macOS the platform modifier is `metaKey`, so plain **Ctrl+C always** reaches xterm and always sends `\x03`, regardless of selection state (`InputHandler.ts:74`).

---

## 6. Paste Handling

Text paste remains on xterm's native path. Image handling covers exactly three host-facing flows:

1. a webview-captured image written to the OS clipboard before a terminal trigger;
2. a Windows OS-clipboard image read followed by a terminal trigger;
3. the preview work attached to macOS Ctrl+V, including browser probing and host fallback read.

The shared capture adapters decide this split only after document-capture ownership allows the event. Modal denial occurs before clipboard inspection, target lookup, cache mutation or host messages, and deferred work rechecks modal ownership before each effect.

### 6.1 Admission and grant

Each webview may retain one provisional, unencoded `File` or browser-probe closure. It posts metadata only: request id, target terminal id and operation kind. One activation-owned `ClipboardImageOperationQueue` serves sidebar, panel and editor webviews in FIFO order. It admits at most **16** live metadata entries; the seventeenth request receives correlated `busy`, is not retained, and performs no probe, normalization or encoding.

Admission mints a fresh host lease id. Only the FIFO head receives `clipboardImageGrant`. Captured-image normalization/base64 encoding and extension-invoked `navigator.clipboard.read()` begin only after that grant. Reusing a webview request id cannot reuse an older lease.

### 6.2 Preparation, result and settlement

The granted webview posts one lease-bearing preparation. The host revalidates the concrete webview, provider view id, terminal session and current PTY incarnation, then starts the clipboard operation with an `AbortSignal`:

- captured image: write that image to the OS clipboard; a failed write returns a miss and retains no trigger;
- Windows host paste: read the OS image and retain the host-selected trigger with the result;
- macOS fallback preview: read and return preview bytes, never a trigger.

A lease remains active through correlated result settlement. Image bytes from the host must be valid base64 and decode to at most 20 MiB before local consumption. Malformed, mismatched, expired or replayed results are inert. Valid outcomes map to exactly one disposition:

| Flow | Hit | Miss |
|---|---|---|
| Captured image | `commit` | `drop` |
| Windows OS image | cache if possible, then `commit`; cache failure does not suppress commit | `drop` |
| macOS preview | cache if possible, then `complete` | `complete` |

Settlement never carries terminal bytes. For `commit`, the queue synchronously revalidates the host-issued terminal authority and writes its retained trigger to that exact PTY before releasing and granting the successor. `complete` and `drop` write nothing. The PTY write is the linearization point; replay cannot write twice.

```mermaid
flowchart TD
    A["paste event / macOS Ctrl+V preview"] --> B{"document capture owner allows?"}
    B -->|no| C["leave terminal image flow untouched"]
    B -->|yes| D["retain one provisional unencoded item"]
    D --> E["metadata-only admission"]
    E -->|capacity 16 full| F["busy → clear provisional work"]
    E -->|accepted| G["fresh host lease; wait FIFO"]
    G --> H["grant head"]
    H --> I["probe / normalize / encode"]
    I --> J["lease-bearing host preparation"]
    J --> K["correlated leased result"]
    K --> L["validate identity, base64 and 20 MiB bound"]
    L --> M{"modal owns input?"}
    M -->|yes| N["drop"]
    M -->|no| O["commit / complete / drop"]
    O --> P["host settles, then grants successor"]
```

### 6.3 macOS Ctrl+V boundary

Native macOS Ctrl+V remains immediate: xterm still sends `\x16` to the PTY before the delayed preview work. The queue serializes only the browser probe and host fallback preview. A preview hit or miss settles `complete` and never adds a second terminal trigger. Cmd+V text and all other text paste remain browser/xterm-native.

### 6.4 Expiry, disposal and process join

Admission wait, queued grant wait, granted preparation, host preparation and result settlement each have a 15,000 ms host-owned logical deadline. Webview replacement, view/panel disposal and activation disposal cancel the matching origin. Grants carry no host wall-clock timestamp.

Queued work has no effect authority and can retire immediately. For granted browser work or a delivered result, deadline expiry sends a correlated revocation and retains the lease until that webview clears the matching request and acknowledges `drop`; revocation delivery failure stalls safely until origin cancellation. Host preparation receives abort and retains the physical lease until its actual Promise settles. Wayland/X11 wait for child `close`; Finder file-URL reads remain owned through uncancellable `stat`/bounded read completion. An unkillable child or stalled filesystem read stalls the queue rather than allowing a successor to overlap it.

### 6.5 Explicit residuals

The queue coordinates only the three image flows in one extension host. It does not serialize non-image clipboard paths, another VS Code window, another extension or external applications. Browser paste-event snapshots exist before admission. Immediate macOS Ctrl+V may consume clipboard state while another accepted image operation is in flight. A browser Clipboard API Promise may finish while revocation is in transit, but the host does not release or grant a successor until local authority is cleared or naturally settled. A stalled Finder filesystem read can stall this queue because Node cannot cancel an in-flight `stat`/`open`/`read`; it cannot detach and accumulate outside the queue. A modal may open after the webview posts a valid settlement. The child CLI provides no acknowledgement that it consumed the clipboard after the host's synchronous PTY write.

Keeping text on xterm's native path matches VS Code's built-in terminal and avoids re-implementing bracketed paste and line-ending normalization.

---

## 7. IME Composition Handling

### Problem

IMEs (CJK and other complex scripts) compose one character from several keystrokes. Intercepting shortcuts mid-composition breaks the input.

### State Tracking

`isComposing` is a single module-level flag in `main.ts:115`, toggled by document-level `compositionstart` / `compositionend` listeners (`main.ts:1429-1434`).

Both interception layers consult it:

| Consumer | Cite |
|---|---|
| Document capture handler — bails out entirely | `input/TerminalCaptureOwnership.ts:190-197` |
| xterm key handler — via injected `getIsComposing()` | `InputHandler.ts:55-58`, wired at `TerminalFactory.ts:188-196` |

```mermaid
sequenceDiagram
    actor User
    participant DOM as DOM Events
    participant M as main.ts
    participant XT as xterm.js

    User->>DOM: start typing CJK
    DOM->>M: compositionstart → isComposing = true
    Note over M: capture handler returns early;<br>xterm handler returns true for every key
    User->>DOM: select final character
    DOM->>M: compositionend → isComposing = false
    DOM->>XT: input event with composed text → onData
```

| Without IME tracking | With IME tracking |
|---|---|
| `n` in `ni` (你) hits the shortcut switch | `n` passes through untouched |
| IME can be interrupted | IME completes normally |
| Garbled or missing input | 你 appears correctly |

Dead-key sequences (Option+e then a → á) go through the same `compositionstart`/`compositionend` pair and are covered by the same guard.

---

## 7b. Tab-Rename Overlay — a temporary fourth consumer

While the tab-rename input is open (double-click a tab), the shared capture policy first denies terminal-directed work because the target is an external text-editable owner. The overlay's `keydown` listener then calls `stopPropagation()` on every key, keeping the event from xterm and the bubble-phase tab-cycling listener (`src/webview/tabRenameOverlay.ts:94-108`).

| Key | Behaviour | Cite |
|---|---|---|
| `Enter` | `stopPropagation()` + `preventDefault()`, then `commit()` unless composing | `:95-100` |
| `Escape` | `stopPropagation()` + `preventDefault()`, then `cancel()` | `:101-104` |
| anything else | `stopPropagation()` only — the character still lands in the input | `:105-107` |
| `blur` | `commit()` unless composing | `:110-115` |

The overlay carries its **own** `composing` flag, fed by `compositionstart` / `compositionend` on the input element (`:116-121`) — independent of `main.ts`'s module-level `isComposing`. Enter and blur both check it, so an IME's confirmation Enter does not commit a half-composed name.

`commit()`/`cancel()` are idempotency-guarded via `state.finalized` (`:48`, set at `:178,202,212`), which is why `Enter` (commit) followed by the resulting `blur` (commit) fires only once. The committed value is the **raw** input string; normalization happens host-side (`:25`).

---

## 8. Key Event Flow (End-to-End)

### Normal keystroke

```mermaid
sequenceDiagram
    actor User
    participant CAP as document capture
    participant CKEH as customKeyEventHandler
    participant XT as xterm.Terminal
    participant EXT as Extension Host
    participant PTY as node-pty

    User->>CAP: press 'a'
    Note over CAP: no branch matches → not consumed
    CAP->>CKEH: event reaches xterm
    Note over CKEH: no modifier → return true
    CKEH->>XT: xterm converts key to data
    XT->>EXT: onData('a') → postMessage({type:'input', tabId, data:'a'})
    EXT->>PTY: pty.write('a')
    PTY->>EXT: echo 'a'
    EXT->>XT: {type:'output'} → terminal.write('a')
```

`onData` is suppressed once the session has exited — `TerminalFactory.ts:188-196` checks `instance.exited` before posting.

### Special key (Arrow Up → history)

```mermaid
sequenceDiagram
    actor User
    participant XT as xterm.Terminal
    participant PTY as node-pty

    User->>XT: Arrow Up (no modifier → handler returns true)
    Note over XT: xterm emits \x1b[A
    XT->>PTY: input '\x1b[A'
    PTY-->>XT: previous command echoed back
```

---

## 9. Keybinding Conflicts with VS Code

### The problem

VS Code has hundreds of built-in keybindings. When the terminal webview has focus, they compete with terminal input.

### Why we cannot copy VS Code's approach

VS Code's built-in terminal uses `softDispatch()` to ask whether a chord has a registered command. That is an internal API; a webview runs in an isolated context with no access to the keybinding service, and no extension API exposes "is this keybinding registered?".

### Our approach: an explicit interception list

Everything not in the tables below passes through. xterm does not consume unrecognized Cmd combos, so VS Code's webview bridge forwards them to the host window's keybinding system.

### Key Routing Summary

| Key | Layer | Action | Cite |
|---|---|---|---|
| Regular keys, Enter, arrows, Tab | — | xterm → shell | — |
| `Escape` **with** selection | 2 | clear selection | `InputHandler.ts:61-67` |
| `Escape` no selection | — | `\x1b` to shell | `InputHandler.ts:66` |
| `Ctrl+C` (macOS) / `Ctrl+C` no selection | — | `\x03` SIGINT | `InputHandler.ts:74,95` |
| `Cmd/Ctrl+C` **with** selection | 2 | copy + clear selection | `InputHandler.ts:81-95` |
| `Cmd/Ctrl+V` | 2 | return `false`; xterm pastes natively | `InputHandler.ts:97-103` |
| `Cmd/Ctrl+K` | 2 | `terminal.clear()` + `{type:'clear', tabId}` | `InputHandler.ts:105-108` |
| `Cmd/Ctrl+A` | 2 | select all | `InputHandler.ts:110-112` |
| `Shift+Enter` | 1 | `\x1b\r` | `TerminalCaptureOwnership.ts:199-204` |
| `Cmd+←` (macOS) | 1 | `\x01` | `TerminalCaptureOwnership.ts:206-212` |
| `Cmd+→` (macOS) | 1 | `\x05` | `TerminalCaptureOwnership.ts:213-218` |
| `Cmd+Backspace` (macOS) | 1 | `\x15` | `TerminalCaptureOwnership.ts:219-224` |
| `Ctrl+Backspace` (non-macOS) | 1 | `\x15` | `TerminalCaptureOwnership.ts:227-239` |
| `Option+←` (macOS) | 1 | `\x1bb` | `TerminalCaptureOwnership.ts:241-247` |
| `Option+→` (macOS) | 1 | `\x1bf` | `TerminalCaptureOwnership.ts:248-253` |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 3 | cycle root tabs | `TabBarUtils.ts:500-528` |
| `Cmd/Ctrl+P`, `Cmd/Ctrl+Shift+P`, `Cmd/Ctrl+B`, `Cmd/Ctrl+,` | — | VS Code handles | — |

> The `backspace` case inside `createKeyEventHandler` (`InputHandler.ts:114-120`) is **unreachable in practice**: the layer-1 capture handler claims Cmd+Backspace on macOS and Ctrl+Backspace elsewhere and calls `stopPropagation()`, so the event never reaches xterm. It is kept as a defensive fallback.

### Contributed keybindings (`package.json:571-584`)

| Command | Windows/Linux | macOS | `when` |
|---|---|---|---|
| `anywhereTerminal.splitVertical` | `ctrl+\` | `cmd+\` | `focusedView == anywhereTerminal.sidebar \|\| focusedView == anywhereTerminal.panel` |
| `anywhereTerminal.splitHorizontal` | `ctrl+shift+\` | `cmd+shift+\` | same |

Both `when` clauses name only the sidebar and panel views — an **editor-tab** terminal (`anywhereTerminal.editor`) does not get these keybindings and must use the command palette or the pane context menu.

---

## 10. Terminal Input Configuration

There are **no** `anywhereTerminal.macOption*` settings. Both macOS Option-key behaviors are hardcoded at terminal construction:

| xterm option | Value | Effect | Cite |
|---|---|---|---|
| `macOptionIsMeta` | `false` | Option+key types the macOS special character (Option+e → ´) rather than an ESC-prefixed Meta sequence. Word-motion is provided by the layer-1 Option+Arrow branches instead. | `TerminalFactory.ts:239` |
| `macOptionClickForcesSelection` | `true` | Option+click forces text selection instead of sending a mouse escape sequence | `TerminalFactory.ts:240` |
| `rightClickSelectsWord` | `false` | Right click opens the VS Code webview context menu (see `webview/context` in `package.json:434`) instead of selecting a word | `TerminalFactory.ts:243` |
| `fastScrollSensitivity` | `5` | Alt+wheel scroll multiplier | `TerminalFactory.ts:244` |
| `tabStopWidth` | `8` | — | `TerminalFactory.ts:245` |

`enableCmdK` was described in an earlier design and was never implemented — Cmd+K always clears, with no opt-out.

---

## 11. Edge Cases

### 1. Clipboard unavailable or denied
`getClipboardProvider()` returns `undefined` when `navigator.clipboard` is missing (`TerminalFactory.ts:160-163`), and a rejected `writeText` is caught and logged (`InputHandler.ts:86-88`). Either way, the selection is still cleared and the event is still consumed.

### 2. Large paste
Pasted text flows through xterm's native paste → `onData` → `postMessage` → `pty.write()`. It is subject to the normal per-session flow control (see `output-buffering.md`); no special handling is needed. Pasted **images** are capped — see `flow-clipboard.md`.

### 3. Focus is not on the terminal
Layer 1 still routes Shift+Enter and readline motions from non-editable File Tree or Vault targets to the active pane. An active modal denies globally, and an external text-editable target is left untouched (`input/TerminalCaptureOwnership.ts:25-81,190-254`).

### 4. Split panes and `Cmd+K`
`createKeyEventHandler` receives `getActiveTabId: () => this.store.activeTabId` (`TerminalFactory.ts:180`) — the **root tab** id, not the active pane id. `terminal.clear()` correctly affects the focused pane's own terminal (the handler is per-instance), but the accompanying `{type:'clear', tabId}` names the root tab, so the host clears the root session's scrollback cache (`TerminalViewProvider.ts:1138-1142`). In a split, this is a mismatch. See §12.

---

## 12. Known Inconsistency

`getActiveTabId` is wired to `store.activeTabId`, while every other input path resolves `store.tabActivePaneIds.get(tabId) ?? tabId`. Consequences inside a split tab:

- **Cmd+K** clears the focused pane's xterm but tells the host to clear the *root* session's scrollback (`TerminalFactory.ts:180`, `InputHandler.ts:105-108`).
- The `backspace` branch would have the same mismatch, but is unreachable (§9).

Recorded here as an observation; not fixed by this document.

---

## 13. Injected Contracts

`createKeyEventHandler(deps)` (`InputHandler.ts:46`) takes every dependency by injection, which is what makes layer 2 unit-testable without a browser.

```typescript
interface ClipboardProvider {                       // InputHandler.ts:11
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}

interface TerminalLike {                            // InputHandler.ts:17
  hasSelection(): boolean;
  getSelection(): string;
  clearSelection(): void;
  clear(): void;
  selectAll(): void;
}
```

`KeyHandlerDeps` (`InputHandler.ts:26`) bundles those two with `postMessage`, `getActiveTabId`, `getIsComposing`, and `isMac`. `clipboard` may be `undefined` — see §3.

`ClipboardProvider.readText()` is declared but never called — paste is handled by xterm's native path and by the `imagePasteBridge` probe.

---

## 14. File Locations

| Location | Role |
|---|---|
| `src/webview/input/TerminalCaptureOwnership.ts` | Layer-1 ownership policy, capture adapters and modal-gated clipboard-image settlement |
| `src/webview/input/ClipboardImageRequestCoordinator.ts` | Provisional work, admission/grant deadlines, result validation and single settlement |
| `src/webview/InputHandler.ts` | `createKeyEventHandler()` factory — layer 2 |
| `src/webview/main.ts` | Composition tracking, coordinator/result wiring, layer-1 installation and layer-3 tab cycling |
| `src/webview/imagePasteBridge.ts` | Clipboard-image extraction plus post-grant probing, normalization and encoding |
| `src/providers/ClipboardImageOperationQueue.ts` | Activation FIFO, capacity/deadlines, retained trigger and atomic settlement |
| `src/providers/TerminalViewProvider.ts`, `TerminalEditorProvider.ts` | Admission authority, queue preparation and origin lifecycle routing |
| `src/providers/clipboardImageSync.ts` | Cancellable OS clipboard work, process join and host-owned CLI/platform trigger selection |
| `src/session/SessionManager.ts` | View/webview/PTY-incarnation terminal authority and synchronous authorized write |
| `src/extension.ts` | Constructs and disposes the one activation queue shared by every provider route |
| `src/webview/TabBarUtils.ts:500-528` | `handleTabKeyboardShortcut()` |
| `src/webview/tabRenameOverlay.ts:94-121` | Rename-overlay key sink — §7b |
| `src/webview/imagePasteBridge.ts:47` | `isPasteShortcut()` |

### Dependencies
- Browser APIs — `navigator.clipboard` (via injected `ClipboardProvider`), `navigator.platform`
- IME state via injected `getIsComposing()`

### Dependents
- `TerminalFactory.attachInputHandler()` — builds and attaches the handler per terminal (`TerminalFactory.ts:175-197`)
