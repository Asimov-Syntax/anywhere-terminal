## ADDED Requirements

### Requirement: Correlated Clipboard Image Result

Every extension-host clipboard-image result SHALL identify its originating request, operation kind, and terminal. An unknown, expired, duplicate, wrong-kind, wrong-terminal, malformed, or legacy uncorrelated result MUST produce no cache or terminal-input effect.

### Requirement: Modal-Gated Clipboard Image Commit

After extension-host clipboard preparation returns, the webview SHALL consume the matching request before rechecking ownership. It SHALL commit preview-cache or terminal-input effects only while no semantic modal owns input; a modal-denied result MUST remain ineffective if replayed after the modal closes.

### Requirement: Prepare-Only Host Clipboard Handling

An asynchronous extension-host clipboard-image handler MUST NOT write terminal input directly. A terminal paste trigger SHALL be committed only after the correlated result returns to the originating webview for ownership revalidation.

### Requirement: Windows Clipboard Image Commit Resilience

For a correlated Windows host-image result, a preview-cache failure MUST NOT suppress the matching terminal paste trigger when modal ownership otherwise permits commit.
