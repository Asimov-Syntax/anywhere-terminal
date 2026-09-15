# Keyboard & Input Handling — Detailed Design

## 1. Overview

Keyboard input reaches the shell through **three** layers, in this order:

| # | Layer | Registration | Purpose |
|---|---|---|---|
| 1 | Document-level **capture** adapters | `TerminalCaptureOwnership.install(document)` | Ownership-gated raw terminal shortcuts and clipboard-image ingress |
| 2 | xterm's `attachCustomKeyEventHandler` | per terminal, in `TerminalFactory` | Clipboard + terminal-local shortcuts; returns `false` to consume, `true` to let xterm convert the key to terminal data |
| 3 | Document-level **bubble** listener | `document.addEventListener("keydown", fn)` | Ctrl+Tab / Ctrl+Shift+Tab tab cycling |

Anything none of them claims falls through to xterm → `onData` → `postMessage({type:'input'})` → `pty.write()`.

Layer 1 exists because xterm's handler only sees events routed to its own textarea. Non-editable File Tree and Vault surfaces retain the active-pane terminal shortcuts, while an active modal or external text-editable owner receives no terminal capture traffic. During modal ownership, recognized keydowns and every paste targeting xterm are consumed before target-local handling, so neither the custom handler nor xterm's `onData` path can act behind the modal. Paste into modal inputs remains native. The shared policy, adapters and correlated image-result settlement live in `input/TerminalCaptureOwnership.ts`; wiring is in `main.ts`.

### Reference Sources
- VS Code: `terminalInstance.ts` (custom key handler, bracketed paste)
- xterm.js: `attachCustomKeyEventHandler`, `terminal.modes.bracketedPasteMode`

---

## 2. Layer 1 — Document Capture Adapters

`input/TerminalCaptureOwnership.ts`, installed with `capture: true` from `main.ts`.

Raw and paste-shortcut keydowns first classify supported shapes from event fields alone. Unsupported raw keys return before modal DOM work, composition state, pane routing or messaging. Recognized keydowns and all paste events then apply one ownership order:

1. a connected, non-hidden `role="dialog" aria-modal="true"` denies globally;
2. otherwise xterm ancestry allows, including its helper textarea;
3. otherwise an external text-editable owner denies;
4. all other non-editable surfaces preserve the existing global shortcuts.

A modal-denied recognized keydown or paste from xterm calls `preventDefault()` and `stopPropagation()` before xterm's target-local handlers. Paste is consumed before reading `clipboardData`, so text-only and multi-format payloads are equally blocked behind the modal. `stopPropagation()` still permits later capture listeners on the same document node; `stopImmediatePropagation()` is not used. No-modal paste, paste into a modal input, and external editable paste remain unchanged (`TerminalCaptureOwnership.ts:225-277,340-355`).

For a permitted paste-shortcut keydown, either active tracker state or `event.isComposing` returns after ownership but before dedupe reset, pane resolution or timer creation. It does not prevent default or propagation, so native paste remains available. Modal-denied xterm ownership is earlier and still consumes composing events (`TerminalCaptureOwnership.ts:251-277`).

The raw shortcut adapter receives `getActivePaneId` itself from `main.ts`, then resolves the focused split pane if one exists, else the root tab. A tab with no target aborts the handler (`main.ts:269-275,1443-1451`; `TerminalCaptureOwnership.ts:225-249`).

| Trigger | Modifier guard | Sent | Cite |
|---|---|---|---|
| `Enter` | `shiftKey && !meta && !ctrl && !alt` | `\x1b\r` (ESC+CR) — REPLs like Claude Code insert a newline instead of submitting | `TerminalCaptureOwnership.ts:163-190` |
| `ArrowLeft` (macOS) | `metaKey && !ctrl && !alt && !shift` | `\x01` (Ctrl+A) — readline beginning-of-line | `TerminalCaptureOwnership.ts:163-190` |
| `ArrowRight` (macOS) | same | `\x05` (Ctrl+E) — readline end-of-line | `TerminalCaptureOwnership.ts:163-190` |
| `Backspace` (macOS) | same | `\x15` (Ctrl+U) — kill line | `TerminalCaptureOwnership.ts:163-190` |
| `Backspace` (non-macOS) | `ctrlKey && !meta && !alt && !shift` | `\x15` | `TerminalCaptureOwnership.ts:163-190` |
| `ArrowLeft` (macOS) | `altKey && !meta && !ctrl && !shift` | `\x1bb` (ESC+b) — backward-word | `TerminalCaptureOwnership.ts:163-190` |
| `ArrowRight` (macOS) | same | `\x1bf` (ESC+f) — forward-word | `TerminalCaptureOwnership.ts:163-190` |

Allowed claimed branches post the resolved raw PTY data, then call `preventDefault()` and `stopPropagation()` (`TerminalCaptureOwnership.ts:243-249`).

> These are sent as **raw PTY input** via `postMessage`, not `terminal.paste()` — `paste()` would wrap them in bracketed-paste markers and the shell would print `^U` literally rather than acting on it (`InputHandler.ts:115-118` documents the same reasoning for the xterm-level branch).

`macOptionIsMeta: false` (`TerminalFactory.ts:253`) means xterm does not generate ESC-prefixed sequences for Option — which is exactly why the Option+Arrow branches exist here.

---

## 3. Layer 2 — xterm `customKeyEventHandler`

### Decision Flow

```mermaid
flowchart TD
    A["KeyboardEvent from xterm"] --> B{"event.type === 'keydown'?"}
    B -->|"no (keyup)"| C["return true"]
    B -->|yes| D{"tracker active or<br/>event.isComposing?"}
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
- **`clipboard` may be `undefined`.** `getClipboardProvider()` returns `undefined` when `navigator.clipboard` is absent; the copy branch then just clears the selection (`TerminalFactory.ts:174-181`).
- **`v` returns `false` deliberately.** That skips xterm's *keydown* processing but the browser's native Cmd+V still fires a `paste` event on xterm's textarea, which xterm captures and routes through `onData` (`InputHandler.ts:97-103`).

---

## 4. Layer 3 — Tab Cycling

`main.ts:1454-1459` (bubble phase) delegates to `handleTabKeyboardShortcut()` — `TabBarUtils.ts:500-528`.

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

The shared capture adapters decide this split only after document-capture ownership allows the event. A modal-denied paste shortcut or paste event from xterm is consumed before native target handling; the paste event is blocked before `clipboardData` inspection, so accompanying text cannot reach `onData`. Modal-internal and external editable paste remains native. Without a modal, text-only xterm paste remains on xterm's native path, while image-bearing paste keeps image precedence and suppresses accompanying text. Active tracker state or native `event.isComposing` suppresses only delayed image-probe setup and does not consume native paste. Deferred work rechecks modal ownership before each effect.

### 6.1 Admission and grant

Each webview may retain one provisional, unencoded `File` or browser-probe closure. It posts metadata only: request id, target terminal id and operation kind. One activation-owned `ClipboardImageOperationQueue` serves sidebar, panel and editor webviews in FIFO order. It admits at most **16** live metadata entries; the seventeenth request receives correlated `busy`, is not retained, and performs no probe, normalization or encoding.

Admission mints a fresh host lease id. Only the FIFO head receives `clipboardImageGrant`. Captured-image normalization/base64 encoding and extension-invoked `navigator.clipboard.read()` begin only after that grant. Reusing a webview request id cannot reuse an older lease.

### 6.2 Preparation, result and settlement

The granted webview posts one lease-bearing preparation. The host revalidates the concrete webview, provider view id, terminal session and current PTY incarnation, then starts the clipboard operation with an `AbortSignal`:

- captured image: write that image to the OS clipboard; a failed write returns a miss and retains no trigger;
- Windows host paste: read the OS image and retain the host-selected trigger with the result;
- macOS fallback preview: read and return preview bytes, never a trigger.

A lease remains active through correlated result settlement. Image bytes from the host must be valid base64 and decode to at most 20 MiB before local consumption. Malformed, mismatched, expired or replayed results are inert. A valid matching result is consumed first, then live modal ownership is rechecked; denial settles `drop`, and replay after the modal closes remains inert. Valid permitted outcomes map to exactly one disposition:

| Flow | Hit | Miss |
|---|---|---|
| Captured image | `commit` | `drop` |
| Windows OS image | cache if possible, then `commit`; cache failure does not suppress commit | `drop` |
| macOS preview | cache if possible, then `complete` | `complete` |

Host preparation handlers do not write PTY input directly, and settlement never carries terminal bytes. For `commit`, the queue synchronously revalidates the host-issued terminal authority and writes its retained trigger to that exact PTY before releasing and granting the successor. `complete` and `drop` write nothing. The PTY write is the linearization point; replay cannot write twice.

```mermaid
flowchart TD
    A["paste event / macOS Ctrl+V preview"] --> B{"document capture owner allows?"}
    B -->|no| C["no capture-side image work"]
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

IMEs (CJK and other complex scripts) compose one character from several keystrokes. Intercepting shortcuts mid-composition breaks the input; a missed native end event can also leave application shortcut suppression stuck indefinitely.

### Terminal-owned state

`main.ts` constructs one webview-lifetime `TerminalCompositionTracker`. The same `active` getter feeds `TerminalFactory` and the document-capture adapters, and `bootstrap()` installs the tracker's lifecycle listeners. The returned disposer is registered on `pagehide` (`main.ts`; `input/TerminalCompositionTracker.ts`).

Only a `compositionstart` whose exact initiating element is inside `.xterm` can establish ownership. While active, `compositionupdate`, `compositionend`, and capture-phase `blur` affect state only when their target is that exact element. Composition from search, rename, modal, or any other non-xterm input cannot adopt or clear the terminal owner.

The tracker registers document `compositionstart`, `compositionupdate`, `compositionend`, capture-phase `blur`, and `visibilitychange`. A matching start or update arms a fresh 30-second inactivity deadline. Matching end clears normally; matching owner blur, a hidden-document transition, or deadline expiry abandons only the application-owned suppression state. Visible-document transitions and unrelated-owner events do nothing.

Every arm or invalidation advances an application generation and cancels the prior timer handle. A retained callback checks its captured generation and active state before clearing, so it cannot mutate a successor composition. Disposal removes every listener, cancels and invalidates the deadline, clears ownership, and makes later lifecycle calls inert. Native composition events have no application generation because `CompositionEvent` exposes no correlation identifier.

Recovery is abort-only: it never commits text, posts terminal input, dispatches a key or shortcut, or synthesizes `compositionend`. xterm/browser input events remain the only route by which composed text reaches `onData`.

### Shortcut precedence

All three terminal shortcut paths bypass application handling when either the shared tracker is active or the individual `KeyboardEvent.isComposing` value is true:

| Consumer | Behaviour | Cite |
|---|---|---|
| Document raw-shortcut capture | After classification and ownership, returns before pane resolution or input | `input/TerminalCaptureOwnership.ts` |
| Document paste-shortcut capture | After classification and ownership, returns before dedupe, pane or probe timer without consuming native paste | `input/TerminalCaptureOwnership.ts` |
| xterm key handler | Returns `true` before selection, clipboard, clear, or message effects | `InputHandler.ts` |

```mermaid
sequenceDiagram
    actor User
    participant DOM as DOM Events
    participant T as TerminalCompositionTracker
    participant H as Shortcut handlers
    participant XT as xterm.js

    User->>DOM: compositionstart on xterm textarea
    DOM->>T: adopt exact owner; arm generation deadline
    User->>H: composing keydown
    H->>H: tracker active or event.isComposing → bypass
    User->>DOM: matching compositionupdate
    DOM->>T: refresh generation deadline
    User->>DOM: matching compositionend
    DOM->>T: clear owner and deadline
    DOM->>XT: browser input with composed text → onData
```

The per-event native signal remains authoritative after the accepted 30-second application timeout, so a legitimate long-running composition still cannot become a terminal shortcut. Modal ownership remains earlier than both composition guards: a recognized xterm-origin keydown is consumed behind an active modal even when natively composing. A paste event targeting xterm is likewise consumed before clipboard inspection; paste into a modal input remains native.

Dead-key sequences (Option+e then a → á) use the same browser composition lifecycle and guards. The one recorded residual is a nonconforming browser that overlaps sessions on the same textarea and emits an old late `compositionend`; the platform exposes no identity that could distinguish that event.

---

## 7b. Tab-Rename Overlay — a temporary fourth consumer

While the tab-rename input is open (double-click a tab), the shared capture policy first denies terminal-directed work because the target is an external text-editable owner. The overlay's `keydown` listener then calls `stopPropagation()` on every key, keeping the event from xterm and the bubble-phase tab-cycling listener (`src/webview/tabRenameOverlay.ts:94-108`).

| Key | Behaviour | Cite |
|---|---|---|
| `Enter` | `stopPropagation()` + `preventDefault()`, then `commit()` unless composing | `:95-100` |
| `Escape` | `stopPropagation()` + `preventDefault()`, then `cancel()` | `:101-104` |
| anything else | `stopPropagation()` only — the character still lands in the input | `:105-107` |
| `blur` | `commit()` unless composing | `:110-115` |

The overlay carries its **own** `composing` flag, fed by `compositionstart` / `compositionend` on the input element (`:116-121`). Its bubbling lifecycle is ignored by the terminal tracker because the rename input is outside `.xterm`; it neither replaces a stale terminal owner nor refreshes that owner's deadline. Enter and blur both consult the overlay-local flag, so an IME's confirmation Enter does not commit a half-composed name. After the rename's native end, Enter commits normally without changing terminal composition ownership.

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

`onData` is suppressed once the session has exited — `TerminalFactory.ts:202-210` checks `instance.exited` before posting.

### Paste while a modal owns input

```mermaid
sequenceDiagram
    actor User
    participant CAP as document capture
    participant XT as xterm paste listener
    participant MOD as modal input
    participant PTY as node-pty

    alt paste targets xterm behind modal
        User->>CAP: paste event
        CAP->>CAP: modal + xterm target → preventDefault + stopPropagation
        Note over CAP: clipboardData is not inspected
        CAP--xXT: target-local delivery blocked
        CAP--xPTY: no terminal input
    else paste targets input inside modal
        User->>CAP: paste event
        CAP-->>MOD: event remains native
        MOD->>MOD: browser inserts clipboard text
    end
```

When no modal exists, text-only xterm paste still reaches xterm's native listener and `onData`. Image-bearing paste is consumed by capture and enters the correlated image-admission flow, preserving image precedence over accompanying text.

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
| `Shift+Enter` | 1 | `\x1b\r` | `TerminalCaptureOwnership.ts:163-190,225-249` |
| `Cmd+←` (macOS) | 1 | `\x01` | `TerminalCaptureOwnership.ts:163-190,225-249` |
| `Cmd+→` (macOS) | 1 | `\x05` | `TerminalCaptureOwnership.ts:163-190,225-249` |
| `Cmd+Backspace` (macOS) | 1 | `\x15` | `TerminalCaptureOwnership.ts:163-190,225-249` |
| `Ctrl+Backspace` (non-macOS) | 1 | `\x15` | `TerminalCaptureOwnership.ts:163-190,225-249` |
| `Option+←` (macOS) | 1 | `\x1bb` | `TerminalCaptureOwnership.ts:163-190,225-249` |
| `Option+→` (macOS) | 1 | `\x1bf` | `TerminalCaptureOwnership.ts:163-190,225-249` |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 3 | cycle root tabs | `TabBarUtils.ts:500-528` |
| `Cmd/Ctrl+P`, `Cmd/Ctrl+Shift+P`, `Cmd/Ctrl+B`, `Cmd/Ctrl+,` | — | VS Code handles | — |

> The `backspace` case inside `createKeyEventHandler` (`InputHandler.ts:114-120`) is **unreachable while layer 1 is installed**: allowed events are handled by capture, and modal-denied xterm events are consumed before composition or target-local handlers. It is kept as a defensive fallback.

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
| `macOptionIsMeta` | `false` | Option+key types the macOS special character (Option+e → ´) rather than an ESC-prefixed Meta sequence. Word-motion is provided by the layer-1 Option+Arrow branches instead. | `TerminalFactory.ts:253` |
| `macOptionClickForcesSelection` | `true` | Option+click forces text selection instead of sending a mouse escape sequence | `TerminalFactory.ts:254` |
| `rightClickSelectsWord` | `false` | Right click opens the VS Code webview context menu (see `webview/context` in `package.json:434`) instead of selecting a word | `TerminalFactory.ts:257` |
| `fastScrollSensitivity` | `5` | Alt+wheel scroll multiplier | `TerminalFactory.ts:258` |
| `tabStopWidth` | `8` | — | `TerminalFactory.ts:259` |

`enableCmdK` was described in an earlier design and was never implemented — Cmd+K always clears, with no opt-out.

---

## 11. Edge Cases

### 1. Clipboard unavailable or denied
`getClipboardProvider()` returns `undefined` when `navigator.clipboard` is missing (`TerminalFactory.ts:174-177`), and a rejected `writeText` is caught and logged (`InputHandler.ts:86-88`). Either way, the selection is still cleared and the event is still consumed.

### 2. Large paste
Pasted text flows through xterm's native paste → `onData` → `postMessage` → `pty.write()`. It is subject to the normal per-session flow control (see `output-buffering.md`); no special handling is needed. Pasted **images** are capped — see `flow-clipboard.md`.

### 3. Focus is not on the terminal
Layer 1 still routes Shift+Enter and readline motions from non-editable File Tree or Vault targets through the shared active-pane resolver. An active modal denies globally: recognized xterm-origin keydowns and every xterm-targeted paste are consumed before target-local handling. Paste targeting a modal input or other non-xterm editable owner is left untouched (`input/TerminalCaptureOwnership.ts:26-89,225-277,340-355`; `main.ts:269-275,1443-1451`).

### 4. Paste shortcut during active composition
The paste-shortcut capture adapter performs ownership first. If ownership permits but the shared tracker is active or `event.isComposing` is true, it returns before dedupe reset, pane resolution and probe scheduling without preventing the event; native paste behavior remains available. If a modal owns an xterm-origin shortcut, modal consumption occurs first and neither composition guard is consulted (`TerminalCaptureOwnership.ts:251-277`).

### 5. Split panes and `Cmd+K`
`createKeyEventHandler` receives `getActiveTabId: () => this.store.activeTabId` (`TerminalFactory.ts:194`) — the **root tab** id, not the active pane id. `terminal.clear()` correctly affects the focused pane's own terminal (the handler is per-instance), but the accompanying `{type:'clear', tabId}` names the root tab, so the host clears the root session's scrollback cache (`TerminalViewProvider.ts:1273-1276`). In a split, this is a mismatch. See §12.

---

## 12. Known Inconsistency

`getActiveTabId` in the xterm-local handler is wired to `store.activeTabId`, while document capture receives the shared `getActivePaneId` function directly. Consequences inside a split tab:

- **Cmd+K** clears the focused pane's xterm but tells the host to clear the *root* session's scrollback (`TerminalFactory.ts:190-199`, `InputHandler.ts:105-108`).
- The xterm-local `backspace` branch would have the same mismatch, but layer 1 prevents it from being reached (§9).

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
| `src/webview/InputHandler.ts` | `createKeyEventHandler()` factory — layer 2 and native per-event composition guard |
| `src/webview/input/TerminalCompositionTracker.ts` | Xterm-source ownership, lifecycle installation, recovery generations and abort-only stale recovery |
| `src/webview/main.ts` | Shared tracker identity, coordinator/result wiring, layer-1 installation and layer-3 tab cycling |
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
- Browser APIs — `navigator.clipboard` (via injected `ClipboardProvider`), `navigator.platform`, composition/focus/visibility events, and `KeyboardEvent.isComposing`
- Shared terminal IME state via injected `getIsComposing()`

### Dependents
- `TerminalFactory.attachInputHandler()` — builds and attaches the handler per terminal (`TerminalFactory.ts:189-210`)
