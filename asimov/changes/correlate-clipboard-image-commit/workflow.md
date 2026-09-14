# Workflow State: correlate-clipboard-image-commit

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user selected the linearized two-phase guarantee and accepted host protocol expansion after review round 1
- [x] `asm change validate` passes — five serialized implementation waves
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
Lane: full (standard) — correlated terminal commit spans webview, host providers and PTY routing | flags: cross-boundary, re-review
Admission: new-owner — correlated clipboard-image request/result and terminal commit protocol
Planned at: df9f5c90

Parent: `guard-terminal-capture-input` cycle 1 round 1 F002; this prerequisite must build, review to APPROVE and archive before parent remediation starts.
Review handback: D2 live modal veto is retained; the former D3 no-host-protocol boundary is replaced by a two-phase correlated host preparation/webview commit; parent/child IDs `guard-terminal-capture-input` / `correlate-clipboard-image-commit`.
Real-dependency: task 3_1 — a controlled host result must cross the production message router and be rejected before cache/input when a modal is active.
Delivery order: build and independently review this change, return its evidence to the parent review continuation, then close parent F001/F003/F004.
Residual boundary: an OS clipboard primitive already started may settle and generic host delivery may occur after the linearized modal-free `input` post; strict physical veto is outside the user-selected guarantee.
Plan attack: oracle BLOCK B1–B4 accepted — ledger evidence, legacy replies, correlation lifecycle and production-boundary witness revised; WARN W1–W3 and S1 accepted — timeout premise corrected, linearization explicitly approved, payload caps and Windows cache-failure ordering funded.
Oracle disposition: OBL-1 through OBL-5 remain unresolved until target code and the declared production witnesses exist; no planned test is treated as present evidence.
Build baseline: approved plan commit `d8131219`; no production drift from `Planned at` (`df9f5c90`) before task 1_1.
