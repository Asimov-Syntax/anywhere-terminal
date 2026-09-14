## ADDED Requirements

### Requirement: Active Modal Capture Ownership

While a connected, non-hidden modal dialog marked `aria-modal="true"` is active, the webview SHALL emit no document-capture terminal shortcut or clipboard-image ingress effect regardless of event origin. An owned shortcut originating in xterm MUST NOT reach an xterm-local handler that can emit terminal input, including while application composition tracking is active.

### Requirement: Xterm and Editable Capture Ownership

When no modal is active, an event originating within xterm, including its helper textarea, SHALL remain terminal-owned. A text-editable control outside xterm MUST receive no terminal-directed message or clipboard-image side effect from document capture.

### Requirement: Non-Editable Global Shortcut Continuity

A non-editable File Tree or Vault surface SHALL preserve existing active-pane terminal shortcuts when no modal is active.

### Requirement: Deferred Clipboard-Image Modal Revalidation

A permitted clipboard-image operation that continues after a timer, asynchronous boundary, or correlated extension-host result SHALL recheck active-modal ownership before clipboard access and before each cache or terminal-messaging effect. If a modal has become active, the remaining operation MUST be abandoned.
