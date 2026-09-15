# Proposal: recover-stale-ime-composition

## Why

The webview's global terminal-composition flag clears only on `compositionend`. If that event is missed, document-level terminal shortcuts can remain disabled until the webview reloads.

## Appetite

S (≤1d)

## Scope

### In scope

- Track the element that began global terminal composition.
- Abort stale application suppression on owner blur, hidden document, or 30 seconds without composition activity.
- Refresh the inactivity deadline on composition start/update and cancel it on end/reset.
- Preserve native per-event composition suppression and the separate tab-rename composition owner.
- Focused fake-timer, DOM and key-handler verification plus documentation.

### Out of scope

- Synthesizing committed IME text or browser composition events.
- Changing xterm's internal composition helper.
- Changing the tab-rename overlay's local composition state.
- General focus management, keyboard ownership or terminal message routing.
- Configurable timeout settings.

### Must not

- Emit terminal input, invoke a shortcut or commit text from a recovery event.
- Let a key event still marked `isComposing` execute terminal shortcuts after application-state recovery.
- Leave a recovery timer alive after composition ends or resets.
- Couple the global terminal-composition tracker to inline rename composition.

## Risk Level

MEDIUM — the user accepted a 30-second recovery deadline despite no browser-standard maximum composition duration; event-local composition state must mitigate premature recovery.
