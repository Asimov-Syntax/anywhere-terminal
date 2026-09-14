# Design: correlate-clipboard-image-commit

## Decisions

### D1: Host preparation and webview commit form two phases

#### Contract

Each clipboard-image request SHALL carry an opaque request id and its captured terminal id. The extension host performs only the required OS clipboard read or write and computes any CLI/platform-specific PTY trigger; it then returns a typed result to the originating webview and SHALL NOT write the PTY from that asynchronous continuation.

The webview atomically consumes the matching pending request, rechecks semantic-modal ownership, and only then attempts returned-image caching or posts the existing terminal `input` message. That synchronous, modal-free `input` post is the linearized terminal commit point; no clipboard-image await follows it. An OS clipboard primitive already started may settle because it cannot be rolled back, and generic host delivery may occur after the linearization point, but no result observed under modal ownership can commit cache or terminal effects.

For the Windows dual-effect result, one modal check governs both effects. Cache insertion is attempted first, but its failure SHALL be isolated so the terminal trigger still commits.

#### Rationale

The existing one-way handoff loses the only realm that can observe modal state before the host await completes. A two-phase result restores that decision point without adding host-side modal state or a cancellable subprocess protocol. The user explicitly selected this linearized guarantee over a stricter physical-write veto.

### D2: One bounded webview coordinator owns pending correlation

#### Contract

One webview-scoped coordinator SHALL create request ids and retain only `{ requestId, terminalId, operationKind, expiresAt, timer }` metadata. Registration occurs immediately before the outbound host post. A duplicate live request id SHALL be rejected without replacing either entry.

Result handling SHALL validate schema, request id, terminal id, and operation kind before settlement. Mismatched or malformed results do not consume a valid pending request. A matching result is live only while `now < expiresAt`; consume-time comparison is authoritative even when the cleanup timer is delayed. A matching live hit, miss, or modal-denied result is removed and its timer cleared before any modal check or effect, so replay is ineffective. Every entry expires 15,000 milliseconds after registration, and coordinator disposal clears every remaining timer and entry.

Multiple requests MAY remain pending concurrently; none supersedes another. Focus changes do not retarget an accepted operation. Pending state MUST NOT retain image bytes, MIME payloads, or PTY input.

#### Rationale

The existing scrollback request coordinator uses a 15-second response timeout. Reusing that webview/host response window bounds abandoned metadata independently of OS clipboard process lifetime while leaving legitimate concurrent image pastes unsuperseded. Consume-time expiry closes the delayed-event-loop schedule that timer-only cleanup misses.

### D3: One discriminated result protocol covers all image paths

#### Contract

The three existing requests SHALL add `requestId`. The host SHALL answer with one correlated clipboard-image result discriminated by operation kind and outcome:

- webview-captured image preparation returns the host-selected PTY trigger;
- macOS host preview returns image bytes or a miss and no trigger;
- Windows host paste returns image bytes plus the host-selected PTY trigger, or a miss.

The result SHALL echo `requestId` and `tabId`. The webview SHALL reject a result whose discriminant or required fields do not match the pending operation. Trigger selection remains host-owned through the existing CLI/platform mapping; the webview only forwards the returned bytes through the existing `input` protocol after D1 revalidation.

The legacy `clipboardImagePreview` and `osClipboardPasteMiss` response union members, router cases, and direct cache handler SHALL be removed or rendered permanently inert. No uncorrelated host-image result may reach cache or input effects.

#### Rationale

A single discriminated result keeps request identity and operation semantics together and closes every old uncorrelated response path. It avoids host pending commit state while preserving host-owned trigger selection.

### D4: Both providers use the same observable protocol

#### Contract

Sidebar and editor providers SHALL validate, prepare, and return the same correlated result shapes to the webview handle captured for the originating request. A later sidebar webview instance MUST NOT receive a result started by a disposed predecessor, even if request, terminal, and operation fields collide. `tabId` remains the captured pane/session target. Session closure before final input remains governed by `SessionManager.writeToSession`'s existing stale-id no-op.

#### Rationale

The providers own different webview handles but duplicate the same clipboard dispatch. The protocol must not diverge or retarget a late result through mutable provider state, even though this change does not broaden into provider-wide consolidation.

### D5: Verification crosses the production request/result boundary

#### Contract

The primary witness SHALL defer real provider clipboard preparation, activate a semantic modal after the outbound request, resolve preparation, route the typed result through the production webview message router, and prove no cache mutation or generic `input`. It SHALL close the modal and replay the result to prove consume-before-check, and cover hit and miss outcomes through both providers.

The sidebar witness SHALL recreate its webview while the first request is pending and prove the old result posts only to the captured origin. Host helper witnesses SHALL retain malformed, empty, decoded-over-20-MiB, host-read-over-20-MiB, and CLI/platform trigger cases. A Windows witness SHALL make cache insertion throw and still observe the modal-free trigger commit.

#### Rationale

Isolated helper and coordinator tests can pass while production registration, provider origin capture, routing, or legacy message paths bypass the invariant. The joint schedule is the real dependency required by parent review F002.

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| Host clipboard await | Late completion writes behind a modal | Host returns preparation only; webview owns final modal check and linearized commit |
| Result correlation | Late or malformed reply affects another request/session | Exact request, terminal, kind, schema, expiry, and single-use settlement |
| Legacy replies | Old router path bypasses correlation and modal ownership | Remove or permanently inert old union members, routes, and direct cache handler |
| Pending metadata | Missing host reply grows retained state | 15-second authoritative deadline; settle/dispose clear timers and entries; no image bytes retained |
| Trigger selection | Moving commit exposes the wrong CLI key sequence | Host still computes the existing trigger; focused platform/agent witnesses remain |
| Provider variants | Sidebar/editor drift or late result targets replacement view | Equivalent flow witnesses and captured originating webview handles |
| Windows cache failure | Object-URL failure suppresses image paste | Catch cache insertion failure and still post the already-authorized trigger |
| Physical timing | Modal opens after linearized post but before host delivery | Accepted linearized guarantee; strict physical veto is explicitly outside this change |

## Obligation Ledger

| ID | Claim | Semantics | Defeater | Witness/check | Disposition |
|---|---|---|---|---|---|
| OBL-1 | Host clipboard continuations are prepare-only | No clipboard-image await path calls `SessionManager.writeToSession` | Either normal or Windows host helper invokes a PTY callback after its await | X: `src/providers/clipboardImageSync.test.ts` plus both provider tests — reintroduce a host PTY write | unresolved — current production performs both forbidden post-await writes; target code and witness are pending |
| OBL-2 | Modal ownership vetoes returned effects permanently | Matching result is consumed first; modal then yields no cache/input and replay remains inert | Handler checks modal before consume or a legacy route bypasses correlation | X: production-boundary witness — activate modal before result, close it, replay, and probe legacy reply | unresolved — current returned preview is uncorrelated and ungated; target code and witness are pending |
| OBL-3 | Correlation cannot cross request or terminal identity | Schema, request id, terminal id, kind, and consume-time expiry match exactly once | Collision, mismatch, delayed timer, or duplicate result is accepted | X: `src/webview/input/ClipboardImageRequestCoordinator.test.ts` — cover collision, each mismatch, 14,999/15,000 ms, and replay | unresolved — no coordinator exists yet and the complete state machine is unexecuted |
| OBL-4 | All three clipboard-image flows preserve their intended result | Forward commits trigger; preview caches only; Windows caches and commits; miss does neither | Operation kind receives another kind's effects, wrong trigger, or cache failure suppresses Windows input | X: joint provider/webview matrix plus helper suites — swap kinds, outcomes, caps, and agent/platform triggers | unresolved — current one-way flows do not implement the target result protocol |
| OBL-5 | Pending correlation state does not outlive its usefulness | Metadata expires at 15,000 ms and all state clears on settlement/disposal | Delayed timers accept stale results, settled timers survive, or entries retain payload bytes | X: coordinator tests with injected clock/scheduler and disposal inspection | unresolved — the intended bound is specified but target state and witness do not exist |
