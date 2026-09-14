# Proposal: guard-terminal-capture-input

## Why

Document-capture terminal shortcuts run before editable controls and modal handlers can stop propagation. Review round 1 also proved that returning on modal denial still lets xterm-local handling emit terminal input, while asynchronous clipboard-image host work needs a correlated prerequisite before ownership can be revalidated.

## Appetite

M (≤3d, including the prerequisite delivery)

## Scope

### In scope

- One ownership policy for terminal-directed document-capture shortcuts and clipboard-image probes.
- Consume modal-denied shortcuts that originate in xterm before xterm-local handlers can emit them.
- Preserve xterm input without a modal, including its helper textarea.
- Preserve active-pane shortcuts from non-editable File Tree and Vault surfaces through the shared pane resolver.
- Keep unsupported raw keydowns off the modal-query hot path.
- Consume the correlated clipboard-image commit contract supplied by `correlate-clipboard-image-commit`.
- Focused production-wiring tests and keyboard-input documentation.

### Out of scope

- Terminal-local key behavior that does not overlap a document-capture shortcut.
- Tab cycling, modal construction, focus-trap behavior, or active-pane selection.
- Host correlation protocol implementation, owned by prerequisite `correlate-clipboard-image-commit`.
- Terminal keybinding configuration or general event-dispatch refactoring.

### Must not

- Classify xterm's helper textarea as an external editable owner.
- Let a modal-denied owned shortcut reach xterm-local input handling.
- Consume native editable or modal-internal behavior unnecessarily.
- Route an allowed shortcut to the root tab when an active split pane exists.
- Query the document for modal ownership before determining that a raw keydown is relevant.
- Disable global terminal shortcuts on non-editable File Tree or Vault controls.

## Risk Level

HIGH — a false allow can write to an obscured or wrong PTY, while a false deny can break native modal/editable behavior or established terminal shortcuts.
