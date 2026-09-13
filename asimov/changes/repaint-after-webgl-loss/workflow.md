# Workflow State: repaint-after-webgl-loss

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user approved the independent three-change split
- [x] `asm change validate` passes
- [x] Gate 2: plan approved — user selected Approve & build

## Implement

- [ ] All tasks done (`tasks.md`)
- [ ] Verify gate: type check / lint / test observed passing _(`[-]` per command not in project.md)_
- [ ] Review done _(user-initiated; `[-]` + reason if skipped)_
- [ ] Gate: implementation approved
- [ ] Blueprint sync complete _(`[-]` + reason only when `Blueprint: none`)_

## Archive

- [ ] Apply deltas: `bun run asm change apply`
- [ ] Archive change: `bun run asm change archive`

> Commit everything after archive. No box: `archive` ticks its own before the commit exists, and a tick is evidence — git history is the record here.

## Notes

<!-- Blueprint source, lane, and the SHA the plan is written against below. Optional: one-line orphan decisions only — scope boundaries, deviations, rejected alternatives with no home elsewhere. -->

Blueprint: none
Lane: light (small) — one existing renderer-recovery contract and factory-local behavior | flags: none
Admission: in-contract — webgl-renderer-hardening context-loss recovery
Planned at: 694ea7b2

Must-nots: no renderer setting, retry-policy change, warning change or new WebGL attempt after factory failure memory is set.
Real-dependency: none — normal and deferred terminals share one factory-local invariant with a focused fake-addon witness.
Selection source: audit candidate VST-01 in `docs/audit/2026-09-13-vscode-sidebar-terminal-learnings.md`.
