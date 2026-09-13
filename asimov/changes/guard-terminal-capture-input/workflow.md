# Workflow State: guard-terminal-capture-input

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user approved separate ownership scope and shared image-paste guarding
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
Lane: full (standard) — raw terminal ingress spans shortcut, clipboard-image, editable and modal owners | flags: none
Admission: new-owner — document-capture terminal input ownership
Planned at: 694ea7b2

Must-nots: no xterm-helper false denial, terminal traffic from external editable/modal owners, active-pane routing change or host-protocol change.
Real-dependency: task 1_1 — the focused DOM witness exercises both production capture adapters through one ownership policy.
Delivery order: land before `recover-stale-ime-composition`; both lease `src/webview/main.ts`, with no behavioral dependency.
Selection source: audit candidate VST-02; the user explicitly included clipboard-image probes in the ownership scope.
Plan attack: user accepted modification of the initial ingress, modal-semantics, real-xterm and witness findings; the resumed attack found deferred modal TOCTOU.
Oracle disposition: user selected live modal revalidation before deferred clipboard access and after awaits before cache or messaging; artifacts and witnesses were revised accordingly.
