# Proposal: serialize-clipboard-image-operations

## Why

Correlated request identity does not protect the process-global OS clipboard from overlapping image operations. One request can overwrite the clipboard after another request prepares it but before that request commits its terminal trigger, causing a pane to consume another pane's image.

## Appetite

L (≤2w)

## Scope

### In scope

- One activation-scoped FIFO queue shared by sidebar, panel, and every editor, reopen, and revive path.
- Serialize the three accepted clipboard-image flows: captured-image write, Windows image read plus terminal trigger, and macOS Ctrl+V image preview read.
- Grant an operation before extension-invoked browser image probing, captured-image normalization, encoding, or payload transmission.
- Bound host-admitted queue metadata to 16 operations across the activation and drop the newest request explicitly when full.
- Retain at most one unencoded provisional captured `File` per webview while its host admission response is pending.
- Authenticate grants, preparation, results, settlement, and origin disposal by request, host-minted lease id, terminal, operation kind, originating webview, owning view, and PTY incarnation.
- Bound queued, granted, preparing, and result-settlement stages; cancel and join timed-out clipboard processes before successor grant.
- Preserve modal denial, immediate native macOS Ctrl+V behavior, Windows cache-failure resilience, image-size defenses, and host-owned trigger selection.
- Close `correlate-clipboard-image-commit` review round 1 F001–F005 through integration evidence.

### Out of scope

- Non-image clipboard reads and writes, including terminal selection copy, vault copy, file-tree copy, worktree copy, URL copy, and browser-provided paste-event snapshots.
- Coordination with other VS Code windows, extension-host processes, other extensions, or external applications that mutate the system clipboard.
- Native macOS Ctrl+V terminal delivery, which remains immediate before the queued preview read and can consume clipboard state prepared by another in-flight image operation.
- Physical cancellation of read-only browser Clipboard API Promises after logical expiry.
- A strict physical-write veto after the modal-free webview settlement has been posted, or confirmation that the child CLI has consumed the OS clipboard after the host writes its PTY trigger.
- General task scheduling, provider-wide message-dispatch consolidation, or generic terminal input routing.
- An activation-wide byte bound before asynchronous host admission; the selected 16 limit applies to host-admitted metadata, with one provisional unencoded capture allowed per webview.
- Changing the 16-entry per-terminal pasted-image preview cache.

### Must not

- Start a later clipboard-image operation while an earlier image operation can still commit or mutate clipboard state.
- Retain queued captured-image base64 payloads in the host queue.
- Accept prepare or settlement with another or stale host lease id, webview, owning view, terminal, operation kind, or PTY incarnation.
- Release a preparing operation and start its successor before the underlying OS operation settles.
- Commit a captured-image trigger when writing that request's image to the OS clipboard failed.
- Resolve a timed-out mutating clipboard process before it exits, or let delivery failure, PTY-write failure, disposal, or replay settle another operation.
- Let queue saturation silently fall through to an uncorrelated or direct host path.

## Risk Level

HIGH — this introduces a cross-provider state machine whose release ordering and terminal authority guard terminal-context data on a shared OS resource.
