## ADDED Requirements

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
