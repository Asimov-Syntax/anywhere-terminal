# Workflow State: read-opencode-v2-sessions

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved _(only if a real fork; else `[-]`)_
- [x] `asm change validate` passes
- [x] Gate 2: plan approved

## Implement

- [ ] All tasks done (`tasks.md`)
- [ ] Verify gate: type check / lint / test observed passing _(`[-]` per command not in project.md)_
- [ ] Review done _(user-initiated; `[-]` + reason if skipped)_
- [ ] Gate: implementation approved
- [ ] Design sync complete _(`[-]` + reason when no shared design changed)_

## Archive

- [ ] Apply deltas: `bun run asm change apply`
- [ ] Archive change: `bun run asm change archive`

> Commit everything after archive. No box: `archive` ticks its own before the commit exists, and a tick is evidence — git history is the record here.

## Notes

<!-- For a selected outcome replace none with docs/ROADMAP.md outcome O-001, then add Roadmap basis and Contribution from planning. Build records Outcome assessment: partial|candidate|unmet — evidence and remaining work. Omit these fields for standalone changes. Legacy PLAN-linked changes retain their original Blueprint field and sync gate. -->

Roadmap: none
Lane: full (standard) — a new on-disk store format across list, lookup, detail, record and rename | flags: data-migration (reading a compatibility transition between OpenCode stores), unresolved-unknown resolved by source reading (no 2.x store on this machine)
Admission: new-owner — the OpenCode 2.x store reader (design.md D1-D3)
Gate 1 (2026-12-04, user): second of two changes for OpenCode V2 support (after adapt-opencode-launch-to-v2); independent of it, since the store, not the CLI version, decides.
Shipped state: supported users hold 1.x-only stores (this machine: 2447 sessions, 2 archived, no session_v2), 2.x stores with frozen 1.x copies, and possibly downgraded stores where 1.x copies are newer (design.md D1).
Real-dependency: task 1_4 — real local opencode.db (1.x only). The 2.x paths are verified against a fixture built from opencode a0a2acde0 DDL; there is no real 2.x store until a V2 binary is installed (open).
Knowledge candidate: OpenCode 2 keeps 1.x session rows after its one-time copy into session_v2, with the same ids | Surprise: a reader of either table alone shows a frozen or a duplicated list | Evidence: opencode:packages/core/src/database/v1-migration.bun.ts#L611-L684 | Consumer: plan | Action: any OpenCode store reader must pick one copy per id (2.x unless 1.x is strictly newer).
Planned at: 16ceff24
