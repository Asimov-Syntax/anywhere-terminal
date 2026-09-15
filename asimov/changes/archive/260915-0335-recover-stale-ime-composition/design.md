# Design: recover-stale-ime-composition

## Decisions

### D1: Track xterm-owned native composition by active source

#### Contract

A webview-lifetime tracker SHALL own the global terminal-composition active state, initiating element, one application-owned recovery generation and the production lifecycle installer. Its start transition SHALL be the single owner of prerequisite `isXtermCaptureTarget` qualification; `main.ts` and tests SHALL install the tracker rather than reproduce that filter. While active, update/end/blur SHALL affect state only when their event target is the exact initiating element; an end while inactive SHALL no-op.

The installer SHALL register document `compositionstart`, `compositionupdate`, and `compositionend`, capture-phase `blur`, and `visibilitychange`, then return one disposal function that removes all listeners and disposes the tracker. A valid new start, including a same-owner repeated start, replaces the current owner and invalidates prior application callbacks. Native composition events SHALL not be assigned application generations because `CompositionEvent` exposes no correlation identifier.

#### Rationale

UI Events requires each native composition session to dispatch start, zero or more updates, then end in order. The browser therefore owns event ordering, while the application can correlate only source identity. Document-level events from rename/search are excluded by the prerequisite's xterm boundary.

**Residual:** after an application timeout, `start(A) → late end(A)` belonging to an older browser session cannot be distinguished from the current session on the same textarea. UI Events says that overlapping order must not occur. A nonconforming browser may clear application state early; native per-event `isComposing` remains the final shortcut guard.

### D2: Recovery is abandonment, never completion

#### Contract

The tracker SHALL clear only application shortcut suppression on capture-phase current-owner blur, a `visibilitychange` that observes `document.hidden === true`, or 30 seconds of matching composition inactivity. Matching start/update refreshes the deadline; matching native end or any reset cancels it. Visible-document transitions and unrelated-source events SHALL no-op. Recovery SHALL produce no input, shortcut, text commit, key event or synthetic composition event.

#### Rationale

VS Code uses focused-input blur as an abort without synthesizing text. Page visibility is not proof of composition completion, and no standards-backed timeout exists. The user explicitly accepted a 30-second inactivity deadline; source correlation, abort-only behavior and native event precedence bound its consequences.

### D3: Generation protects only application-owned callbacks

#### Contract

The tracker SHALL receive a minimal timeout scheduler dependency. Every arm or invalidation, including same-owner start, update, end, recovery and disposal, SHALL advance a token; a callback SHALL reset state only when its captured token is current and the tracked composition remains active. Disposal SHALL cancel the handle, invalidate callbacks, remove installed listeners and make subsequent lifecycle transitions inert. Its witness SHALL retain and invoke superseded callbacks after establishing observable successor state; merely advancing fake time after cancellation or invoking a callback while already inactive is insufficient.

#### Rationale

Normal fake timers do not execute a cleared timeout. Application tokens can prove stale timer safety, but cannot manufacture a correlation identity absent from native composition events.

### D4: Native event state remains the final shortcut guard

#### Contract

The prerequisite's raw-shortcut and paste-shortcut document-capture adapters and the xterm-local custom key handler SHALL bypass an event when either the tracker is active or the event's native `isComposing` value is true. Modal-denied xterm ownership SHALL remain earlier than both guards. The witness SHALL set tracker state inactive and native `isComposing=true` for modal xterm raw and paste-shortcut events, proving both are still consumed before target delivery. Native paste SHALL remain unconsumed when ownership permits.

#### Rationale

A legitimate composition may pause beyond 30 seconds. Native event state prevents the accepted application-level timeout from turning a still-composing key event into terminal control input.

### D5: The ownership change is a real prerequisite

#### Contract

Archived prerequisite `guard-terminal-capture-input` supplies the xterm-source classifier and testable production capture adapters. This change SHALL reuse them and SHALL hold the shared `src/webview/main.ts` and `docs/design/keyboard-input.md` leases until completion.

#### Rationale

The archived prerequisite supplies the source boundary and document-capture witness needed for rename isolation and native composition precedence. This was a real semantic and edit-lease dependency, not only merge ordering.

### D6: Production wiring shares one tracker identity

#### Contract

`main.ts` SHALL construct one tracker used by both `TerminalFactory` and the document-capture adapters through its active-state getter. Bootstrap SHALL install that same tracker and page teardown SHALL invoke the returned disposer. The old module boolean and ad hoc composition listeners SHALL be removed.

#### Rationale

Testing the tracker and adapters independently cannot prove production consumers read the installed instance or that teardown retires its listeners and timer. A small static wiring witness complements behavioral integration without importing side-effectful `main.ts` into jsdom.

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| Recovery deadline | Legitimate long composition exceeds 30 seconds | Refresh on matching update and retain native `KeyboardEvent.isComposing` precedence |
| Cross-owner event | Blur or end from A clears active B | Qualify active native lifecycle events by current source |
| Same-owner late end | Browser emits nonconforming overlapping session order | Record residual; native event state remains the final shortcut guard |
| Hidden document | Visibility is not authoritative completion evidence | Treat hidden as abandonment of application suppression only |
| Timer lifecycle | Retained stale callback clears a newer composition | Inject scheduler; create successor state before invoking callbacks retired by start, update, end, recovery or disposal |
| Lifecycle installer | Main or tests omit blur capture, visibility filtering, teardown or source qualification | One tracker-owned installer registers/removes every listener; main and integration reuse it unchanged |
| Production identity | Factory or capture reads an old flag, or teardown ignores the installer disposer | Static witness proves both getters, one installer result, pagehide disposal and absence of old state/listeners |
| Document capture | Native precedence is missing or runs before modal ownership in raw or paste shortcut capture | Exercise both no-modal native guards after timeout and modal-native precedence with inactive tracker |
| Xterm-local handler | Native signal bypass test uses a key the handler never claims | Use otherwise intercepted Ctrl/Cmd+K and assert no clear or message effect |
| Tab rename | Document tracker adopts rename composition | Drive bubbling lifecycle through the real overlay while terminal owner and deadline stay unchanged |

## Obligation Ledger

| ID | Claim | Semantics | Defeater | Witness/check | Disposition |
|---|---|---|---|---|---|
| OBL-1 | Recovery never commits or emits input | Blur, hidden and timeout mutate only tracker state through the production installer | Main wiring or recovery posts, pastes, dispatches a key/shortcut, emits xterm data or synthesizes composition completion | X: tracker dependency audit plus `src/webview/input/TerminalCompositionIntegration.test.ts` — production blur/hidden/timeout with post, onData, key and compositionend spies | unresolved — abort-only API is sound, but production lifecycle no-ingress witness is unbuilt |
| OBL-2 | Cross-owner events and stale callbacks cannot clear current composition | Native events require the exact initiating element; application callbacks require current token | Blur/end from A, nearest-xterm identity, or a retained timer callback clears active B | X: `src/webview/input/TerminalCompositionTracker.test.ts` — distinct initiating elements and direct retained-callback schedules | supported — D1 uses exact source identity and D3 requires observable successor state for stale work |
| OBL-3 | Native composing events stay suppressed after timeout | One installed tracker feeds raw capture, paste-shortcut capture and xterm-local handler; native guards run after ownership | Main consumers retain old state, teardown leaks installer, timeout invokes native Shift+Enter/paste/Ctrl+K, or native guard bypasses modal consumption | X: behavioral cases in `TerminalCompositionIntegration.test.ts`, `TerminalCaptureOwnership.test.ts`, and `InputHandler.test.ts` plus D6 static main-wiring checks | unresolved — complete production identity and native/modal witnesses remain unbuilt |
| OBL-4 | Every invalidation leaves no effective application deadline | Start/update/end/recovery/disposal invalidate the token and cancel the handle | Retired callback mutates a successor owner or disposal still accepts lifecycle work | X: `src/webview/input/TerminalCompositionTracker.test.ts` — same-owner start, update, A→B, end→B, blur→B, hidden→B, recovery→B and disposal schedules | supported — application generation is observable through retained callbacks against successor state |
| OBL-5 | Rename composition remains independent | Bubbling lifecycle from the real non-xterm rename input never changes the active terminal owner or deadline, while overlay-local suppression continues | Production installer adopts rename, or terminal recovery commits/cancels rename | X: `src/webview/input/TerminalCompositionIntegration.test.ts` — active xterm A plus actual overlay start/update/end/Enter/blur; rerun `tabRenameOverlay.test.ts` | unresolved — prerequisite source boundary exists; joint DOM propagation witness remains unbuilt |
