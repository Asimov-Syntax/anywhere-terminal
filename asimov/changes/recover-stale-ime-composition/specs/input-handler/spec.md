## ADDED Requirements

### Requirement: Terminal Composition Source Ownership

The global terminal-composition tracker SHALL accept lifecycle events only when they originate within an xterm surface. Composition in tab rename or another external editable control MUST NOT alter global terminal-shortcut suppression.

### Requirement: Composition Owner Correlation

While a composition is active, update, end, or blur from an element other than the current initiating element MUST NOT alter it. A valid new start SHALL replace the current owner, and an end received while no composition is active SHALL have no effect.

### Requirement: Recovery Callback Generation

Every application-owned recovery deadline SHALL capture a generation token that is invalidated by start, matching update, matching end, recovery, or disposal. A callback with a stale token MUST NOT alter composition state.

### Requirement: Stale IME Composition Recovery

The webview SHALL abandon its global terminal-shortcut suppression when the current initiating element loses focus, the document becomes hidden, or 30 seconds pass without a matching `compositionstart` or `compositionupdate` event. Matching start and update SHALL restart that deadline; matching end or recovery SHALL cancel it.

### Requirement: IME Recovery Is Abort Only

Recovery MUST NOT synthesize terminal input, invoke a terminal shortcut or commit provisional text. A native `compositionend` received while no composition is active SHALL be tolerated without another observable effect.

### Requirement: Native Composition Signal Precedence

A keyboard event whose native `isComposing` signal is true SHALL bypass terminal shortcut handling even when the webview's global composition state has already recovered.
