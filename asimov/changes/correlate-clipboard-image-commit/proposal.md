# Proposal: correlate-clipboard-image-commit

## Why

Clipboard-image requests cross from the webview into asynchronous extension-host work. The host currently writes the PTY or returns cache bytes after that work without a correlated response boundary, so a modal that opens meanwhile cannot veto the remaining terminal effect.

## Appetite

M (≤3d)

## Scope

### In scope

- Correlate all three clipboard-image request paths with their host results.
- Make extension-host clipboard work preparation-only; terminal input commits from the originating webview after live ownership revalidation.
- Reject unknown, expired, duplicate, wrong-kind, and wrong-terminal results.
- Bound and dispose pending request metadata.
- Cover sidebar and editor providers, Windows host paste, macOS host preview, and webview-captured images.

### Out of scope

- Modal construction, focus traps, tab cycling, or active-pane selection.
- Cancellation or rollback of an OS clipboard primitive that already started.
- A strict physical-write veto after the modal-free webview `input` post has linearized the operation.
- Image payload limits, cache retention policy, CLI trigger mapping, or generic terminal input routing changes.
- Provider-wide message-dispatch consolidation.

### Must not

- Write a PTY from an asynchronous host clipboard continuation.
- Apply a host result to a different request or terminal.
- Cache returned image bytes or commit terminal input while a semantic modal owns input.
- Retain image bytes in pending correlation state.
- Weaken malformed-image validation or the existing 20 MiB payload cap.

## Risk Level

HIGH — the change moves the terminal commit point across the webview/host IPC boundary, where stale correlation can write to the wrong PTY.
