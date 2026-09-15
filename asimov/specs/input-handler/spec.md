# input-handler Specification

## Purpose

Handles keyboard input, clipboard operations, and IME composition tracking for xterm.js terminal instances in the webview. Provides a testable key event handler via dependency injection.
## Requirements

### Requirement: Custom Key Event Handler

Each terminal instance SHALL have `attachCustomKeyEventHandler` registered. The handler MUST:
- Only process `keydown` events (return `true` for all others)
- Skip shortcut checking during IME composition (`isComposing = true`)
- Check for the platform modifier (Cmd on macOS via `event.metaKey`)
- When modifier is pressed, handle these keys:
  - **C**: If `terminal.hasSelection()` AND `terminal.getSelection()` is non-empty, copy selection to clipboard via `clipboard.writeText()`, clear selection, return `false`. If `hasSelection()` is false or selection is empty, return `true` (xterm sends `\x03` SIGINT)
  - **V**: Check `clipboard?.readText` availability. If unavailable, log warning and return `false`. Otherwise read clipboard text; if non-empty, call `terminal.paste(text)` (xterm.js handles bracketed paste mode and line ending normalization natively), return `false`. If empty, skip paste and return `false`.
  - **K**: Call `terminal.clear()`, send `{ type: 'clear', tabId }` message to extension host, return `false`
  - **A**: Call `terminal.selectAll()`, return `false`
  - **All others**: return `true` (pass to xterm.js / VS Code)

#### Scenario: Cmd+C with non-empty selection copies text
- **Given** terminal has text "hello" selected and `getSelection()` returns "hello"
- **When** user presses Cmd+C
- **Then** "hello" is written to clipboard, selection is cleared, event is consumed (return false)

#### Scenario: Cmd+C without selection sends SIGINT
- **Given** terminal has no selection (`hasSelection()` returns false)
- **When** user presses Cmd+C
- **Then** handler returns `true`, xterm sends `\x03` to the shell

#### Scenario: Cmd+C with hasSelection true but getSelection empty
- **Given** `terminal.hasSelection()` returns true but `terminal.getSelection()` returns ""
- **When** user presses Cmd+C
- **Then** handler returns `true` (lets xterm send SIGINT), does NOT write to clipboard, does NOT call clearSelection

#### Scenario: Cmd+V pastes using terminal.paste()
- **Given** clipboard contains "echo hello\necho world"
- **When** user presses Cmd+V
- **Then** text is pasted via `terminal.paste()` which handles bracketed paste mode and line ending normalization natively

#### Scenario: Cmd+V checks clipboard availability before reading
- **Given** `clipboard?.readText` is undefined (clipboard API unavailable)
- **When** user presses Cmd+V
- **Then** handler logs a warning, does not throw, returns `false`

#### Scenario: Cmd+V with empty clipboard does nothing
- **Given** clipboard is empty (readText returns "")
- **When** user presses Cmd+V
- **Then** `terminal.paste()` is NOT called, handler returns `false`

#### Scenario: Cmd+K clears terminal and notifies extension
- **Given** terminal is active with tabId "tab-1"
- **When** user presses Cmd+K
- **Then** `terminal.clear()` is called AND `{ type: 'clear', tabId: 'tab-1' }` is sent to extension host

### Requirement: IME Composition Tracking

The webview SHALL track IME composition state via `compositionstart` and `compositionend` events on `document`. During composition, the custom key event handler MUST return `true` for all events without shortcut checking.

#### Scenario: CJK input not interrupted
- **Given** IME composition is active (user typing pinyin)
- **When** any key event fires
- **Then** the handler returns `true` immediately without checking for Cmd shortcuts

### Requirement: Clipboard Image Operation Serialization

Within one extension-host activation, the captured-image write, Windows image read plus trigger, and macOS Ctrl+V image preview read SHALL execute one at a time. A later covered image operation MUST NOT begin until the active operation is committed, dropped, expired safely, canceled with its origin, or finishes after logical revocation.

Non-image clipboard operations and clipboard activity outside this extension activation are not covered by this requirement.

### Requirement: Clipboard Image Queue Admission

The activation host SHALL retain at most 16 admitted clipboard-image operations, including the active operation. Each admitted request SHALL receive a fresh host lease id; a seventeenth admission MUST be dropped before image normalization, encoding, payload transmission, or host OS clipboard work, with a correlated busy outcome.

### Requirement: Clipboard Image Provisional Capture

Before the asynchronous admission response, each webview MAY retain at most one provisional captured `File` or browser-probe closure. It MUST not invoke the probe, normalize, or encode, and MUST clear the item on busy response, 15,000 ms admission expiry, page disposal, or origin replacement.

### Requirement: Clipboard Image Grant Before Payload

An extension-invoked browser image probe and captured-image normalization, encoding, and host transmission SHALL begin only after active queue grant. Queued host metadata MUST NOT contain image bytes or an encoded image payload.

### Requirement: Clipboard Image Settlement Ownership

Only the originating webview's matching request, host lease id, owning provider view, terminal, operation kind, and current PTY incarnation SHALL prepare, commit, or drop the active operation. A late, duplicate, expired, wrong-lease, wrong-origin, wrong-view, wrong-terminal, wrong-kind, or stale-incarnation message MUST produce no terminal-input effect.

### Requirement: Clipboard Image Commit Association

A captured-image or Windows host-paste trigger SHALL be written only while its operation owns the queue lease and before the next covered image operation begins. The host MUST use a trigger retained from that operation's own preparation; settlement MUST NOT carry webview-supplied terminal bytes.

### Requirement: Clipboard Image Atomic Settlement

Terminal-authority validation, terminal write, terminal-state transition, and queue release MUST occur in one host-owned synchronous settlement. A PTY write failure MUST retire the operation without replay or queue deadlock.

### Requirement: macOS Native Ctrl+V Preview Boundary

macOS Ctrl+V SHALL retain its current xterm-native terminal delivery before preview admission. The queued browser probe and host preview read MUST NOT emit a second terminal trigger.

### Requirement: Clipboard Image Preview Outcome

After grant, a valid macOS preview hit SHALL be cacheable and a valid miss SHALL carry no image. Either valid result SHALL settle `complete` without terminal input. Text-paste supersession, probe permission failure, modal denial, busy, expiry, disposal, invalid result, or delivery failure MUST settle or imply `drop`.

### Requirement: Clipboard Image Delivery

Admission-accepted, grant, and result state plus their 15,000 ms deadlines MUST be installed before delivery begins. Synchronous throw, resolved false, rejection, or a never-settling delivery Thenable MUST NOT leak the entry, advance another identity, or permit replay.

### Requirement: Clipboard Image Expiry and Revocation

Queued grant wait, granted prepare wait, active preparation, and settlement SHALL have queue-owned 15,000 ms logical deadlines. A granted or result-delivered client lease MUST NOT be released until correlated revocation is acknowledged after local authority is cleared, or origin cancellation proves the webview cannot act. Grant authority MUST NOT compare host and webview wall clocks, and no late client work may produce an effect after release.

### Requirement: Clipboard Image Physical Preparation Revocation

Revoked host work MUST retain physical ownership until its child closes or its underlying filesystem Promise settles. Abort MUST NOT detach uncancellable Finder reads or permit a successor while that read remains unfinished.

### Requirement: Clipboard Image Result Validation

A matching image result MUST validate base64 form and the decoded 20 MiB bound before consuming its local request. A malformed or oversized result MUST leave the request pending for a valid result or expiry and MUST send no settlement.

Every valid consumed result MUST produce exactly one correlated commit, complete, or drop settlement. Cache failure MUST NOT suppress an otherwise authorized Windows trigger, and macOS preview settlement MUST remain terminal-inert.

### Requirement: Captured Image Clipboard Write Failure

If the extension host fails to write a captured image to the OS clipboard, that operation MUST produce no terminal paste trigger.

### Requirement: Correlated Clipboard Image Boundary

Every production clipboard-image sender SHALL require a nonempty request id and the shared webview coordinator. Every prepare and settlement SHALL carry the host lease id returned for that admission; legacy uncorrelated replies and no-coordinator sender fallbacks MUST NOT remain in the production message union or router.

### Requirement: Correlated Clipboard Image Result

Every extension-host clipboard-image result SHALL identify its originating request, operation kind, and terminal. An unknown, expired, duplicate, wrong-kind, wrong-terminal, malformed, or legacy uncorrelated result MUST produce no cache or terminal-input effect.

### Requirement: Modal-Gated Clipboard Image Commit

After extension-host clipboard preparation returns, the webview SHALL consume the matching request before rechecking ownership. It SHALL commit preview-cache or terminal-input effects only while no semantic modal owns input; a modal-denied result MUST remain ineffective if replayed after the modal closes.

### Requirement: Prepare-Only Host Clipboard Handling

An asynchronous extension-host clipboard-image handler MUST NOT write terminal input directly. A terminal paste trigger SHALL be committed only after the correlated result returns to the originating webview for ownership revalidation.

### Requirement: Windows Clipboard Image Commit Resilience

For a correlated Windows host-image result, a preview-cache failure MUST NOT suppress the matching terminal paste trigger when modal ownership otherwise permits commit.

### Requirement: Active Modal Capture Ownership

While a connected, non-hidden modal dialog marked `aria-modal="true"` is active, the webview SHALL emit no document-capture terminal shortcut or clipboard-image ingress effect regardless of event origin. An owned shortcut originating in xterm MUST NOT reach an xterm-local handler that can emit terminal input, including while application composition tracking is active.

### Requirement: Active Modal Xterm Paste Consumption

Every paste event originating in xterm while a semantic modal is active MUST be consumed before clipboard inspection. No pasted payload may reach xterm input. No-modal paste and modal-internal or external-editable paste MUST remain unchanged.

### Requirement: Xterm and Editable Capture Ownership

When no modal is active, an event originating within xterm, including its helper textarea, SHALL remain terminal-owned. A text-editable control outside xterm MUST receive no terminal-directed message or clipboard-image side effect from document capture.

### Requirement: Non-Editable Global Shortcut Continuity

A non-editable File Tree or Vault surface SHALL preserve existing active-pane terminal shortcuts when no modal is active.

### Requirement: Paste Shortcut Composition Suppression

After ownership permits a paste-shortcut keydown, active application composition SHALL prevent target resolution and delayed clipboard-image probe setup. This composition gate MUST NOT consume the native paste keydown. Modal-denied xterm ownership remains earlier and MUST still consume the event.

### Requirement: Deferred Clipboard-Image Modal Revalidation

A permitted clipboard-image operation that continues after a timer, asynchronous boundary, or correlated extension-host result SHALL recheck active-modal ownership before clipboard access and before each cache or terminal-messaging effect. If a modal has become active, the remaining operation MUST be abandoned.

### Requirement: Terminal Composition Source Ownership

The global terminal-composition tracker SHALL accept lifecycle events only when they originate within an xterm surface. Composition in tab rename or another external editable control MUST NOT alter global terminal-shortcut suppression.

### Requirement: Terminal Composition Lifecycle Installation

One production tracker seam SHALL register document composition start, update and end, capture-phase owner blur, and visibility change. Visibility recovery MUST occur only while the document is hidden. Disposal MUST remove every listener, cancel and invalidate recovery, and leave later lifecycle events ineffective.

### Requirement: Composition Owner Correlation

While a composition is active, update, end, or blur from an element other than the current initiating element MUST NOT alter it. A valid new start SHALL replace the current owner, and an end received while no composition is active SHALL have no effect.

### Requirement: Recovery Callback Generation

Every application-owned recovery deadline SHALL capture a generation token that is invalidated by start, matching update, matching end, recovery, or disposal. A callback with a stale token MUST NOT alter composition state.

### Requirement: Stale IME Composition Recovery

The webview SHALL abandon its global terminal-shortcut suppression when the current initiating element loses focus, the document becomes hidden, or 30 seconds pass without a matching `compositionstart` or `compositionupdate` event. Matching start and update SHALL restart that deadline; matching end or recovery SHALL cancel it.

### Requirement: IME Recovery Is Abort Only

Recovery MUST NOT synthesize terminal input, invoke a terminal shortcut or commit provisional text. A native `compositionend` received while no composition is active SHALL be tolerated without another observable effect.

### Requirement: Native Composition Signal Precedence

A keyboard event whose native `isComposing` signal is true SHALL bypass raw-shortcut capture, paste-shortcut probe setup, and xterm-local shortcut handling even when the webview's global composition state has already recovered. Modal-denied xterm ownership MUST remain earlier, and permitted native paste MUST remain unconsumed.
