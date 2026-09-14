# Design: serialize-clipboard-image-operations

## Decisions

### D1: One activation owner serializes the accepted image flows

#### Contract

One `ClipboardImageOperationQueue` SHALL be constructed in extension activation, registered for activation disposal, and injected into both `TerminalViewProvider` instances plus every cold, reopened, and deserialized `TerminalEditorProvider`. It owns one FIFO across all sidebar, panel, and editor webviews in that extension host.

The queue covers exactly three host-facing image flows:

1. a webview-captured image written to the OS clipboard before a terminal trigger;
2. a Windows OS-clipboard image read whose result is followed by a terminal trigger;
3. a macOS Ctrl+V image preview read, including its extension-invoked browser probe and host fallback read, after native Ctrl+V delivery.

The originating `vscode.Webview` object and its provider view identity are part of every entry. `WebviewView.onDidDispose`, `WebviewPanel.onDidDispose`, and origin replacement or rebind cancel the predecessor origin through the same queue.

#### Rationale

The exact accepted option described captured write, Windows read plus trigger, and preview read. Non-image clipboard paths are not silently imported by its abbreviated “all OS operations” label. Provider and webview lifetimes are narrower than the shared OS clipboard, while extension activation is their sole common owner.

### D2: One queue owns every state transition through settlement

#### Contract

Each operation carries one webview request id, one host-minted lease id, terminal id, operation kind, origin webview, owning view id, and host-captured terminal authority through these transitions:

1. The webview retains local unencoded work and posts metadata-only admission with its request id.
2. The host either returns correlated `busy`, or admits the request, mints a fresh lease id, and returns that id to the origin. Reusing a request id cannot reuse a lease id.
3. The FIFO head enters `granted`; its host-owned prepare deadline is installed before the grant carrying that lease id is posted. The grant carries no host wall-clock timestamp.
4. The originating webview rechecks modal ownership and runs only the granted work. An extension-invoked browser image probe starts here; captured bytes are normalized and encoded only after this grant.
5. For a host operation, the queue validates the active grant and terminal authority, enters `preparing`, then starts exactly one clipboard Promise. A browser-only preview reports completion through the same lease without a host trigger.
6. On an eligible host result, the queue retains only its host-selected trigger when applicable, enters `awaiting-settlement`, installs the settlement deadline, and posts the correlated result.
7. The webview validates and consumes the result, applies any local preview effect, rechecks modal ownership, and posts one settlement with disposition `commit`, `complete`, or `drop`. If the host deadline wins, the host posts a lease-bearing revocation; the webview clears that exact local entry before acknowledging with `drop`.
8. The queue validates settlement against the active entry and current terminal authority. `commit` synchronously writes a retained trigger; `complete` acknowledges preview-only work; `drop` writes nothing. A revocation-pending entry accepts the matching settlement only as a no-write acknowledgment. The entry is terminal before any write and is released exactly once afterward.

A settlement never carries terminal bytes. A trigger comes only from host preparation. Prepare and settlement must carry the current host lease id; invalid state, identity, disposition, replay, or late messages are inert and do not release the active entry.

#### Rationale

Retaining the lease through host settlement closes the reviewed two-image schedule. Making the queue the sole state owner keeps delivery callbacks, timeouts, cancellation, preparation completion, and settlement from independently releasing the same lease.

### D3: Delivery is deadline-backed and settlement is atomic

#### Contract

Admission-accepted, grant, and result states with their host-owned deadlines, plus the deadline-triggered revocation-pending state SHALL be installed before calling `webview.postMessage`. A queued acceptance or immediate grant carries the fresh host lease id; a busy response retains no entry. Grant authority never depends on comparing extension-host and webview clocks. The queue SHALL call the concrete post function directly rather than `postOnce` or `postWithRetry`, and SHALL handle:

- synchronous throw;
- resolved `false`;
- rejected Thenable;
- a Thenable that never settles;
- a prepare or settlement message that advances the entry before the delivery Thenable settles.

Delivery completion handlers re-read the entry by an opaque queue token. A throw, `false`, or rejection revokes only the same entry while it remains in that delivered state; it cannot undo a later grant, prepare, or settlement. A never-settling admission, grant, or result Thenable does not own progress because the independently installed state deadline remains authoritative. Revocation delivery is different: failure cannot prove the cache-capable webview stopped, so the host retains `revocation-pending` until matching acknowledgment or concrete-origin cancellation rather than releasing a successor.

Settlement SHALL mark the entry terminal, validate its terminal authority, invoke the authority-bound synchronous PTY write, and release in one queue-owned transition. A PTY write throw records a failed commit, releases in `finally`, and cannot be replayed. The successor is granted only after that transition returns.

#### Rationale

Existing fire-and-forget delivery hides failure, while the retry helper can await a non-settling Thenable forever. A state token and independent deadline make delivery observation advisory without allowing a late callback to corrupt newer queue state.

### D4: Admission and retained work have explicit bounds

#### Contract

The host queue SHALL retain at most 16 admitted entries total, including the active entry. Admission at capacity drops the newest request, retains no host entry, and posts a correlated `busy` status. FIFO order among admitted entries is stable.

Queued grant wait, granted prepare wait, active preparation, and delivered-result settlement each have a 15,000 ms host-owned logical deadline beginning on state entry. Queued work has never received effect authority and may retire immediately after a best-effort correlated revocation. Granted or result-delivered work enters `revocation-pending`: the host posts a correlated revocation and retains the physical lease until the webview clears that exact lease and acknowledges `drop`, or concrete-origin cancellation proves the webview cannot act. Client cleanup timers use only their own duration and can invalidate local work, but they never authorize host release. No protocol field compares host and webview wall clocks.

Expired active host preparation enters `revoked-preparing`, aborts, discards its result, and retains the physical lease until the underlying Promise settles and can no longer affect a successor. This includes Finder file-URL work: the host checks that the target is a regular file, reads at most 20 MiB plus one byte, and does not race abort against uncancellable `stat`, `open`, or `read`; a stalled filesystem operation stalls the queue instead of becoming detached work. Every spawned clipboard process SHALL have a finite process deadline. Timeout or abort requests termination but does not resolve the preparation; the Promise settles only after spawn failure proves no child exists or the child emits `close`. Wayland and X11 writers SHALL kill and join rather than resolving from the timeout callback, stdin error, or an unconfirmed kill request. Existing macOS and Windows `execFile` operations SHALL receive the queue abort signal in addition to their current process timeouts.

Before host admission is known, each webview MAY retain at most one provisional captured `File` or browser-probe closure. It receives its own 15,000 ms admission-response deadline. Once admitted, all local entries correspond one-to-one with the host's maximum 16 entries. Provisional and admitted work SHALL not invoke `navigator.clipboard.read()`, normalize, or encode before active grant. Busy, expiry, result, settlement, page disposal, or origin replacement clears the matching local work exactly once.

The selected 16 bound is a host-admitted metadata and work-fan-out bound. It is not claimed as a byte bound across an unbounded number of webview documents during the admission round trip.

#### Rationale

The user's exact queue choice was “Host xếp tối đa 16 metadata.” A browser paste event creates a `File` before any asynchronous host response can exist, so claiming a strict activation-wide pre-admission byte cap would be false. One provisional unencoded item per origin bounds each document while the central host count bounds admitted work.

### D5: Terminal authority binds origin, owning view, and PTY incarnation

#### Contract

`SessionManager` SHALL issue an opaque `TerminalInputAuthority` only when all of these are true at admission:

- the terminal exists and is live;
- its `viewId` equals the provider's host-owned view id;
- its current `webview` is the concrete origin webview;
- the authority captures the current PTY incarnation.

Session creation installs a fresh incarnation. Any in-place PTY replacement, including agent-to-shell fallback under the same session id, rotates it before the replacement accepts input. Webview rebind invalidates authorities issued to the prior webview object even when the PTY incarnation is unchanged.

The queue stores the opaque authority, revalidates it before host preparation, before result delivery, and during settlement, and drops without terminal input on any mismatch. The final commit uses an authority-bound `SessionManager` method that revalidates and writes synchronously in one call; it never resolves the target by untrusted terminal id alone.

#### Rationale

Current sessions expose stable ids and view ids while fallback respawn swaps `session.pty` in place. Origin-message authentication without host terminal ownership and incarnation would allow a foreign session id or replacement PTY to receive a stale trigger.

### D6: macOS native Ctrl+V remains outside preview serialization

#### Contract

macOS Ctrl+V SHALL keep its current xterm-native `\x16` delivery before the delayed image preview. The queue owns only the extension-invoked browser image probe and host fallback preview read; neither preview branch sends a terminal trigger.

The paste shortcut registers metadata before the extension invokes `navigator.clipboard.read()`. After grant, a browser-probe hit adds the bounded preview and settles `complete`; a miss may continue to the host fallback under the same lease. A valid host hit adds the preview then settles `complete`; a miss settles `complete` with no cache effect. Text-paste supersession, probe permission failure, modal denial, busy, expiry, disposal, invalid result, or delivery failure settles or implies `drop` without a second terminal effect.

Browser-provided paste-event snapshots remain pre-admission immutable input. macOS Cmd+V text paste remains browser-native. For forwarding shortcuts such as macOS Cmd+V, a captured image found by an event snapshot or granted browser probe enters the captured-image host write under the same active lease before normalization or encoding; native Ctrl+V remains preview-only.

#### Rationale

The exact selected preview scope did not include replacing native terminal input. Deferring `\x16` would also reorder later generic terminal input unless this change grew a separate bounded input barrier. Preserving native delivery avoids that unapproved expansion and records its cross-operation clipboard race as a residual.

### D7: Result validation precedes consumption and write failure cannot commit

#### Contract

A matching image result SHALL validate base64 form and the decoded 20 MiB bound before the local request is consumed. Malformed or oversized results leave the request pending for a valid result or expiry and send no settlement.

For captured-image and Windows host-paste flows, a valid miss settles `drop`; a valid hit settles `commit` only after modal and local-effect handling. For macOS preview, a valid hit or miss settles `complete` after any cache attempt and sends no trigger. Windows cache failure remains isolated and still permits its authorized commit. Modal denial, decoding failure after structural validation, or page disposal settles `drop`. Replay is inert.

Captured-image preparation SHALL return a committable trigger only when writing that request's image to the OS clipboard succeeds. A failed write returns a miss and cannot commit against unrelated pre-existing clipboard contents.

The completed migration SHALL require the coordinator and request id at every production and helper API boundary. Legacy uncorrelated reply types and the no-coordinator captured-image fallback SHALL be removed from the production message union and router.

#### Rationale

Validation-before-consume closes review F002. Successful-write gating closes the helper bypass. Required boundaries turn future correlation omission into a compile-time failure rather than a silent runtime drop.

### D8: The queue coordinates image flows in one extension host

#### Contract

The invariant covers the active effects of the three D1 image flows routed through one extension activation. Immediate macOS native Ctrl+V terminal delivery, non-image clipboard operations owned by this extension, another VS Code window, another extension, or an external application remain outside the lease and can consume or replace clipboard contents. Browser paste-event snapshots are captured before asynchronous host admission and are treated as immutable local input, not as an extension-invoked queued read.

The accepted modal residual remains: a modal may open after the webview posts a valid settlement and before the host handles it. Mutating, cache-capable, or trigger-bearing work may outlive the 15,000 ms deadline, but the queue keeps physical ownership until the child closes, the uncancellable filesystem Promise settles, or the webview acknowledges correlated revocation after clearing its lease. A read-only browser probe may finish while revocation is in transit, but no successor starts before its effect authority is cleared or naturally settled. An OS process or filesystem operation that cannot finish stalls the queue rather than overlapping a successor. The host PTY write is the commit linearization point; the extension receives no acknowledgement that the child CLI has physically consumed the clipboard before the next lease begins.

#### Rationale

This preserves the exact selected image-flow boundary rather than silently expanding into every copy feature in the extension. Cross-process locking, non-image clipboard mediation, and host modal-generation ownership are separate capabilities.

### D9: Verification reproduces the cross-request and authority schedules

#### Contract

A deterministic production-boundary witness SHALL use two divergent panes and two captured images. It holds request B's result, attempts request A, and proves A receives no preparation grant until B's matching settlement synchronously writes B's retained trigger. It then releases A and proves each commit is paired with its own prepared clipboard identity.

Additional witnesses SHALL cover:

- all three D1 flows and both provider families;
- sidebar, panel, cold editor, reopen, revive, and serializer construction;
- capacity 16 and 17 plus one provisional item per origin;
- FIFO, busy, every 15,000 ms callback, and origin disposal in each state;
- synchronous throw, false, rejection, and never-settling delivery Thenables;
- logical revocation while preparation is pending;
- independent host/webview clocks, correlated client revocation, and no successor grant before acknowledgment;
- an aborted Finder bounded read whose successor stays blocked until the underlying filesystem Promise settles;
- foreign-view terminal ids, prior webview origins, and PTY replacement under one session id;
- no extension-invoked browser image probe, normalization, or encoding before grant;
- macOS preview hit and miss with no second terminal trigger;
- captured write failure, malformed result non-consumption, cache failure, abandonment callback, and protocol fallback removal;
- a timed-out Wayland or X11 writer whose successor stays blocked until child `close`.

#### Rationale

Component tests alone do not prove shared-resource ordering. The primary witness crosses provider, webview, clipboard, settlement, authority, and terminal-commit boundaries, while focused tests exhaust the state machine's failure transitions.

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| Shared OS clipboard | Image request B commits after image request A overwrites it | One activation FIFO lease retained through authenticated host settlement |
| Queue capacity | Burst retains unbounded admitted metadata or encoded payload | Host count 16, one provisional unencoded item per origin, grant before encode |
| Active host preparation | Timeout starts a successor while old OS or filesystem work remains live | Abort cancellable work; retain lease until child close or the underlying Promise settles |
| Cache-capable webview work | Host deadline releases while a remote-clock browser probe can still cache | Correlated revocation; retain lease through client acknowledgment or origin cancellation |
| Delivery | Throw, false, rejection, or non-settling Thenable leaks or releases wrong entry | Install state and deadline first; token-checked callbacks; revocation failure retains ownership |
| Origin lifecycle | Replacement webview advances predecessor work | Concrete origin identity plus cancellation and webview-bound authority |
| Terminal target | Foreign session or replacement PTY receives stale trigger | View and webview authorization plus rotating PTY incarnation |
| Settlement | Forged or replayed message writes or releases wrong work | Match active state, host lease id, origin, request, terminal, kind, authority, disposition |
| PTY write | Throw deadlocks queue or replay writes twice | Mark terminal before write and release in `finally` |
| Result payload | Malformed or oversized data consumes pending request | Validate base64 and decoded bound before local consumption |
| Clipboard write failure | Terminal reads unrelated existing content | Failed captured write yields miss, never retained trigger |
| Extension assembly | One editor path creates a private or missing queue | Cover every enumerated construction and revival route |
| Native, non-image, or cross-process access | macOS Ctrl+V consumes or another writer replaces clipboard | Explicit residual outside this accepted change boundary |

## Obligation Ledger

| ID | Claim | Semantics | Defeater | Witness/check | Disposition |
|---|---|---|---|---|---|
| OBL-1 | Accepted image effects never overlap their protected lease | Exactly one D1 operation can mutate, cache, or commit; successor effect starts only after safe settlement or physical writer revocation completion | A second D1 effect begins while the first can still mutate or commit | X: `src/providers/ClipboardImageOperationQueue.test.ts` — defer two prepares and attempt every release path | supported — D2 has one transition owner and D3/D4 make every release token-checked; existing provider image branches are the complete host-facing D1 set; witness unexecuted |
| OBL-2 | Host-admitted work is bounded before expensive client work | At most 16 host entries; admitted local work maps one-to-one; one unencoded provisional item per origin | Seventeenth host entry retained, two provisional items retained by one origin, or browser probe, normalization, or encoding starts before grant | X: queue and coordinator tests — inspect 16/17 admission, per-origin provisional rejection, browser-read spy, and encoder spies | supported — D4 distinguishes enforceable central and per-origin bounds, moves extension-invoked probing behind grant, and makes no false activation-wide byte claim; witness unexecuted |
| OBL-3 | Only the active originating terminal incarnation can prepare or settle | Host lease id, origin object, provider view, session view, session webview, request, terminal, kind, state, and PTY incarnation match | Reused request id, foreign session id, replaced webview, or fallback PTY advances or receives commit | X: queue, session, and provider tests — reuse request ids, mutate every authority dimension, and rotate PTY | supported — D2 supplies a fresh host lease id while current session state contains the required view/webview/PTY facts, and D5 adds renewable terminal authority at irreversible boundaries; witness unexecuted |
| OBL-4 | Timeout and disposal preserve safety while recovering eligible capacity | Host work aborts and joins; filesystem work remains owned until settlement; browser work clears through correlated revocation before release | Host releases before child close, filesystem settlement, or webview acknowledgment, or a stale callback affects replacement | X: queue, coordinator, integration, and clipboard-helper tests — use independent clocks; hold browser revocation, Finder read, and Wayland/X11 child past deadline; require acknowledgment, Promise settlement, or child `close` before successor grant | supported — D2-D4 separate request and lease identity and retain physical ownership for every unfinished effect class; witness unexecuted |
| OBL-5 | Delivery and PTY failure cannot deadlock, double-settle, or release another entry | Admission, grant, and result state precede post; callbacks re-read token; settlement is terminal before write and retires once | Throw, false, reject, or hanging Thenable leaks; PTY throw permits replay or blocks successor | X: queue tests — inject every delivery outcome, early replies, and throwing writes | supported — D3 gives each delivery observer only a token-checked conditional transition while the synchronous settlement transition owns release; witness unexecuted |
| OBL-6 | Selected preview work starts only after grant and never sends a second trigger | Extension-invoked browser probe and host preview read are leased; native `\x16` remains the sole terminal effect | Browser read starts before grant or preview hit/miss sends generic or settled terminal input | X: coordinator and integration tests — hold grant, spy browser read, then exercise preview hit/miss | supported — D2/D4/D6 place extension-invoked probing after grant and define preview settlement as `complete` without host trigger; witness unexecuted |
| OBL-7 | Valid result outcomes settle exactly once without malformed consumption | Captured/Windows hit/miss map to commit/drop; macOS preview hit/miss maps to complete; malformed remains pending | Miss leaks, malformed consumes, Windows cache exception drops trigger, preview emits trigger, or replay settles twice | X: coordinator and result-handler tests — exhaustive outcome and malformed/replay matrix | supported — D7 defines total valid transitions, leaves invalid payloads outside consumption, and keeps preview terminal-inert; witness unexecuted |
| OBL-8 | Captured write failure cannot trigger unrelated clipboard contents | Host retains a captured trigger only after successful image write | Failed write still stores a committable trigger | X: `src/providers/clipboardImageSync.test.ts` plus queue integration — force false and throw outcomes then attempt commit | supported — D7 places successful write as the sole construction of captured trigger state; witness unexecuted |
| OBL-9 | Every provider construction route shares one queue instance | Sidebar, panel, cold editor, reopen, revive, and serializer receive activation owner | Any route creates a private/default queue or omits it | X: provider/serializer tests plus `src/extension.clipboardQueueAssembly.test.ts` | supported — extension activation is the common constructor and all production routes are enumerated in D1/D9; witness unexecuted |
