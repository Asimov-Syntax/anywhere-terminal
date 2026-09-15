# Workflow State: repaint-after-webgl-loss

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user approved the independent three-change split
- [x] `asm change validate` passes
- [x] Gate 2: plan approved — user selected Approve & build

## Implement

- [x] All tasks done (`tasks.md`)
- [x] Verify gate: check-types passed; check-mode Biome passed with 7 untouched warnings; test:unit passed 335 files / 8152 tests; focused witness passed 4/4
- [-] Review done — skipped: localized two-line renderer recovery with focused normal/deferred witnesses and full gates
- [x] Gate: implementation approved — user confirmed the completed repaint change
- [-] Blueprint sync complete — no blueprint for this change

## Archive

- [x] Apply deltas: `bun run asm change apply`
- [x] Archive change: `bun run asm change archive`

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
Build baseline: plan-only commit `5badeb38`; no production drift from `Planned at` before task 1_1.
Commits: `de034fdb` task 1_1; `8783801b` task 1_2.
Witnesses: WebGL normal/deferred context-loss repaint pass 4/4; factory failure memory and construction-failure non-refresh included.
Gate note: the first full-test invocation exited 1 without a retained failure summary; no code changed, and two subsequent retained/direct runs passed 335 files / 8152 tests. Touched-file Biome was clean; the project lint gate's 7 warnings are in untouched files.
