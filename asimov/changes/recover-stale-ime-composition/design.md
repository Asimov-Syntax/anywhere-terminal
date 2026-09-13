# Design: recover-stale-ime-composition

## Decisions

### D1: Track xterm-owned native composition by active source

#### Contract

A webview-lifetime tracker SHALL own the global terminal-composition active state, initiating element and one application-owned recovery generation. It SHALL accept a start only when the prerequisite's terminal-source classifier identifies xterm ancestry. While active, update/end/blur SHALL affect state only when their source matches the current initiating element; an end while inactive SHALL no-op.

A valid new start replaces the current owner and invalidates prior application callbacks. Native composition events SHALL not be assigned application generations because `CompositionEvent` exposes no correlation identifier.

#### Rationale

UI Events requires each native composition session to dispatch start, zero or more updates, then end in order. The browser therefore owns event ordering, while the application can correlate only source identity. Document-level events from rename/search are excluded by the prerequisite's xterm boundary.

**Residual:** after an application timeout, `start(A) → late end(A)` belonging to an older browser session cannot be distinguished from the current session on the same textarea. UI Events says that overlapping order must not occur. A nonconforming browser may clear application state early; native per-event `isComposing` remains the final shortcut guard.

### D2: Recovery is abandonment, never completion

#### Contract

The tracker SHALL clear only application shortcut suppression on current-owner blur, hidden-document transition or 30 seconds of matching composition inactivity. Matching start/update refreshes the deadline; matching native end or any reset cancels it. Recovery SHALL produce no input, shortcut, text commit or synthetic composition event.

#### Rationale

VS Code uses focused-input blur as an abort without synthesizing text. Page visibility is not proof of composition completion, and no standards-backed timeout exists. The user explicitly accepted a 30-second inactivity deadline; source correlation, abort-only behavior and native event precedence bound its consequences.

### D3: Generation protects only application-owned callbacks

#### Contract

The tracker SHALL receive a minimal timeout scheduler dependency. Every arm or invalidation SHALL advance a token; a callback SHALL reset state only when its captured token is current and the tracked composition remains active. Its witness SHALL retain and invoke superseded callbacks directly; merely advancing fake time after cancellation is insufficient.

#### Rationale

Normal fake timers do not execute a cleared timeout. Application tokens can prove stale timer safety, but cannot manufacture a correlation identity absent from native composition events.

### D4: Native event state remains the final shortcut guard

#### Contract

The prerequisite's production document-capture adapters and the xterm-local custom key handler SHALL bypass an event when either the tracker is active or the event's native `isComposing` value is true.

#### Rationale

A legitimate composition may pause beyond 30 seconds. Native event state prevents the accepted application-level timeout from turning a still-composing key event into terminal control input.

### D5: The ownership change is a real prerequisite

#### Contract

`guard-terminal-capture-input` SHALL be archived before this change reaches Gate 2 or begins implementation. This change SHALL reuse its xterm-source classifier and testable production capture adapters, and SHALL then hold the shared `src/webview/main.ts` and `docs/design/keyboard-input.md` leases until completion.

#### Rationale

The prerequisite supplies the source boundary and document-capture witness needed for rename isolation and native composition precedence. This is a real semantic and edit-lease dependency, not only merge ordering.

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| Recovery deadline | Legitimate long composition exceeds 30 seconds | Refresh on matching update and retain native `KeyboardEvent.isComposing` precedence |
| Cross-owner event | Blur or end from A clears active B | Qualify active native lifecycle events by current source |
| Same-owner late end | Browser emits nonconforming overlapping session order | Record residual; native event state remains the final shortcut guard |
| Hidden document | Visibility is not authoritative completion evidence | Treat hidden as abandonment of application suppression only |
| Timer lifecycle | Retained stale callback clears a newer composition | Inject scheduler, capture callbacks and validate application token before reset |
| Document capture | Native precedence is added only to xterm-local handler | Exercise the prerequisite's real production capture adapters after timeout |
| Tab rename | Document tracker adopts rename composition | Accept starts only from the prerequisite's xterm-source classifier |

## Obligation Ledger

| ID | Claim | Semantics | Defeater | Witness/check | Disposition |
|---|---|---|---|---|---|
| OBL-1 | Recovery never commits or emits input | Blur, hidden and timeout mutate only tracker state | A recovery callback posts, pastes, dispatches a shortcut or synthesizes completion | X: `src/webview/input/TerminalCompositionTracker.test.ts` — tracker dependencies expose only state and scheduler, while integration spies reject ingress effects | supported — D2 excludes terminal/text dependencies from recovery and integration observes no ingress effect |
| OBL-2 | Cross-owner events and stale callbacks cannot clear current composition | Native events require current source; application callbacks require current token | Blur/end from A or a retained timer callback clears active B | X: `src/webview/input/TerminalCompositionTracker.test.ts` — run A/B source schedules and directly invoke superseded callbacks | supported — D1 uses the only native correlation available and D3 independently executes application-owned stale work |
| OBL-3 | Native composing events stay suppressed after timeout | Both production capture adapters and xterm-local handler use `tracker.active || event.isComposing` | Timeout lets an event with `isComposing=true` invoke a shortcut | X: `src/webview/input/TerminalCompositionIntegration.test.ts` and `src/webview/InputHandler.test.ts` — remove native precedence from either layer | unresolved — D4 names both ingress layers, but the prerequisite archive must establish its production adapters before Gate 2 |
| OBL-4 | End/reset leaves no effective application deadline | End/reset invalidates the token and cancels the handle | Old callback mutates state after end or a later start | X: `src/webview/input/TerminalCompositionTracker.test.ts` — capture and invoke retired callbacks after end/reset and replacement | supported — application generation is observable through injected scheduler callbacks without claiming native event correlation |
| OBL-5 | Rename composition remains independent | Non-xterm starts never enter the tracker | Rename lifecycle changes global suppression or recovery affects rename | X: `src/webview/input/TerminalCompositionIntegration.test.ts` with the real rename input plus `src/webview/tabRenameOverlay.test.ts` | unresolved — D1 reuses a prerequisite source boundary that must exist before Gate 2 |
