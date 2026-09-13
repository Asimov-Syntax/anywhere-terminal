# Proposal: guard-terminal-capture-input

## Why

Document-capture terminal shortcuts currently run before editable controls and modal handlers can stop propagation. Search, rename, dialog and paste interactions can therefore emit raw terminal or clipboard-image traffic to the active pane while another UI surface owns input.

## Appetite

S (≤1d)

## Scope

### In scope

- One ownership policy for terminal-directed document-capture shortcuts and clipboard-image probes.
- Preserve xterm input, including its helper textarea.
- Preserve existing active-pane shortcuts from non-editable File Tree and Vault surfaces.
- Focused DOM tests and keyboard-input documentation.

### Out of scope

- Terminal-local `attachCustomKeyEventHandler` behavior.
- Tab cycling, modal implementation, focus-trap behavior or active-pane selection.
- Host message schemas, PTY routing or terminal keybinding configuration.
- General event-dispatch refactoring outside terminal-directed capture paths.

### Must not

- Classify xterm's helper textarea as an external editable owner.
- Emit terminal input or clipboard-image traffic while an external editable control or modal owns input.
- Disable global terminal shortcuts on non-editable File Tree or Vault controls.
- Add a dependency or broaden host capabilities.

## Risk Level

MEDIUM — a false allow sends input to the wrong process, while a false deny breaks established terminal shortcuts.
