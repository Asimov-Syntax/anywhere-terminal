# Proposal: read-opencode-v2-sessions

## Why
OpenCode 2.x stores sessions in `session_v2` / `session_message` / `session_part` inside the same `opencode.db`. Its first run copies the 1.x rows and leaves them in place. After an upgrade the vault keeps showing a frozen 1.x snapshot and never lists new sessions. It also lists sessions the user archived, on both versions.

## Appetite
M (≤3d)

## Scope

### In scope
- Listing, point lookup, detail preview and message records for 2.x sessions.
- Exactly one entry per session id when both stores hold a copy.
- Hiding archived sessions on 1.x and 2.x.
- Renames of 2.x sessions going through the sidecar overlay.

### Out of scope
- Launch argv and hook environment on 2.x: `adapt-opencode-launch-to-v2`.
- Identity reporting on 2.x.
- Writing titles into the 2.x store.
- OpenCode channel databases other than `opencode.db`.

### Must not
- Change what a 1.x-only store lists or previews, apart from hiding archived sessions.
- Write to any 2.x table.
- Depend on the installed CLI version: the store itself decides.

## Risk Level
MEDIUM — the 2.x row shapes are new to us and no 2.x store exists on this machine. Tests run against a fixture built from OpenCode's own DDL, so a shape drift in a later 2.x release would only show in the field.
