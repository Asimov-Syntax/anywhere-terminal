# Design: guard-terminal-capture-input

## Decisions

### D1: One ordered document-capture ownership policy

#### Contract

Every document-capture path that can emit terminal-directed shortcut or clipboard-image traffic SHALL consult one shared ownership policy before target resolution or side effects. Precedence is: an active semantic modal denies globally; otherwise xterm ancestry allows; otherwise a text-editable owner denies; all other non-editable webview surfaces preserve existing global terminal shortcuts.

An active semantic modal is a connected `role="dialog"` element with `aria-modal="true"` that is not itself, or inside an ancestor, marked `hidden` or `aria-hidden="true"`. Text-editable owners include text-entry `input` types, `textarea`, `select`, active `contenteditable`, and ARIA `textbox`, `searchbox`, `combobox`, or `spinbutton` widgets.

#### Rationale

A modal must retain ownership even if focus escapes its trap. Without an active modal, xterm's helper input must win before generic text-editable detection because that helper is itself a textarea. Search and rename handlers cannot protect themselves after the earlier document capture phase.

### D2: Every clipboard-image ingress shares initial denial and a live modal veto

#### Contract

The raw shortcut keydown, paste-shortcut probe keydown, and image-bearing paste ingress SHALL consume the same initial ownership result. Initial denial SHALL occur before terminal target resolution, clipboard API or `clipboardData` inspection, timer creation, image-cache mutation, `preventDefault`, or `postMessage`.

A permitted operation that crosses a timer or await boundary SHALL re-evaluate active semantic modal state before clipboard access and after each asynchronous return before cache mutation or messaging. A newly active modal vetoes all remaining work. Non-modal event-origin ownership remains the ingress decision; this continuation rule does not retarget an accepted event when focus later moves.

#### Rationale

Current clipboard-image handling has three document ingress sites, delayed probes and asynchronous forwarding. An ingress-only snapshot would allow clipboard work or terminal messages after a modal takes global ownership.

### D3: Existing terminal target selection remains authoritative

#### Contract

When ownership permits terminal capture, the current active root-tab and active-pane resolution SHALL remain unchanged. This change introduces no host message, focus, navigation or terminal-local key-handler contract.

#### Rationale

The defect is ownership before routing, not routing identity. Replacing target selection would mix this safety correction with navigation behavior.

### D4: Verification uses production-shaped ingress and xterm DOM

#### Contract

The focused witness SHALL execute the production raw-keydown, paste-probe and paste adapters. The xterm-helper case SHALL open the installed `@xterm/xterm` in the test DOM and target its real helper textarea rather than a hand-authored `.xterm` fixture. Deferred witnesses SHALL activate a modal inside the timer or await window and observe cancellation at the next required veto point.

#### Rationale

A pure classifier fixture could pass while production ingress bypasses it, while the assumed xterm ancestry is wrong, or while deferred work ignores a newly active modal.

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| Active modal | Focus escapes the trap and terminal receives input | Modal ownership precedes xterm and is based on active semantic dialog state |
| xterm helper textarea | Generic editable detection blocks terminal shortcuts | Xterm ancestry precedes text-editable detection and uses a real opened xterm witness |
| Search and rename inputs | Capture-phase shortcut emits raw PTY input before local handlers run | Deny text-editable owners before target resolution |
| Clipboard-image ingress | Reads, timers, cache writes or host messages occur despite initial denial | Apply one result before every initial side effect across all three ingress sites |
| Deferred clipboard work | Modal opens after accepted ingress and before async effects | Recheck modal state at timer entry and after awaits before mutation or messaging |
| File Tree and Vault | Broad focus guard removes intentional global shortcuts | Keep non-editable surfaces allowed and cover active-pane routing |

## Obligation Ledger

| ID | Claim | Semantics | Defeater | Witness/check | Disposition |
|---|---|---|---|---|---|
| OBL-1 | Xterm remains terminal-owned without an active modal | Real helper-textarea events are allowed before editable checks | Installed xterm's helper is denied because it is a textarea | X: `src/webview/input/TerminalCaptureOwnership.test.ts` — open installed xterm and remove xterm precedence | supported — production delegates helper creation to installed xterm, and D4 requires observing that real DOM rather than assuming its shape |
| OBL-2 | Editable and modal owners cause no terminal ingress side effect | Initial modal/editable denial precedes all ingress effects; modal is rechecked across deferred work | A denied event or newly modal continuation reads, schedules, caches, prevents native paste or posts | X: `src/webview/input/TerminalCaptureOwnership.test.ts` — spies cover initial boundaries and modal activation inside timer/await windows | supported — D1 supplies owner classification and D2 supplies both initial ordering and a live modal veto |
| OBL-3 | Non-editable surfaces retain global terminal shortcuts | File Tree and Vault non-editable targets remain in the allow remainder | A broad non-xterm rule denies those surfaces | X: `src/webview/input/TerminalCaptureOwnership.test.ts` — broad denial loses the existing split active-pane message | supported — the ordered policy excludes only active modal and identified text-editable owners |
| OBL-4 | Shortcut and clipboard-image ownership cannot drift | Raw keydown, probe keydown and paste adapters consume one policy; deferred image work consumes one modal veto | Any production adapter or continuation bypasses the shared boundary | X: `src/webview/input/TerminalCaptureOwnership.test.ts` — bypass each adapter and deferred veto in turn | supported — D2 enumerates all current ingress and continuation points and D4 requires executing them |
