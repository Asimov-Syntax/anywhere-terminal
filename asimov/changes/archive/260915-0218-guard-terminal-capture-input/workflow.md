# Workflow State: guard-terminal-capture-input

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user retained live modal ownership and selected the linearized two-phase prerequisite after review
- [x] `asm change validate` passes — five serialized remediation waves
- [x] Gate 2: plan approved — user approved modal xterm paste consumption and requested implementation

## Implement

- [x] All tasks done (`tasks.md`) — round-2 remediation complete
- [x] Verify gate: type check / lint / test observed passing — `check-types` exit 0; `biome check src` exit 0 with 7 pre-existing warnings; `test:unit` 341 files / 8,252 tests passed
- [x] Review done — cycle 2 round 3 APPROVE; F001/F006 fixed, F005 audit backlog retained
- [x] Gate: implementation approved — user selected Approve, sync & archive on 2026-09-15
- [-] Blueprint sync complete — no blueprint for this change

## Archive

- [x] Apply deltas: `bun run asm change apply`
- [x] Archive change: `bun run asm change archive`

> Commit everything after archive. No box: `archive` ticks its own before the commit exists, and a tick is evidence — git history is the record here.

## Notes

<!-- Blueprint source, lane, and the SHA the plan is written against below. Optional: one-line orphan decisions only — scope boundaries, deviations, rejected alternatives with no home elsewhere. -->

Blueprint: none
Lane: full (standard) — review remediation spans DOM propagation, hot-path ownership and a cross-boundary prerequisite | flags: re-review
Admission: new-owner — document-capture terminal input ownership
Planned at: 0ad67fc8

Must-nots: no xterm-helper false denial, modal-owned terminal traffic, native modal/editable suppression, root-tab routing drift, or host-protocol duplication outside the prerequisite.
Review handback: round 1 F001–F004 accepted; D1 now consumes modal-denied xterm shortcuts, D2 depends on correlated host commit, D3 reuses shared pane routing; parent/child IDs `guard-terminal-capture-input` / `correlate-clipboard-image-commit`.
Prerequisite: `correlate-clipboard-image-commit` must build, independently review to APPROVE, archive, and return F002 evidence before task 2_1 starts.
Real-dependency: task 2_1 — a production-wired real xterm witness proves modal capture stops both custom-handler and onData terminal emission.
Delivery order: archive `correlate-clipboard-image-commit`, close this change's F001/F003/F004 and re-review, then start `recover-stale-ime-composition`; all three lease `src/webview/main.ts` serially.
Selection source: audit candidate VST-02; the user explicitly included clipboard-image probes in the ownership scope.
Plan attack: user accepted modification of the initial ingress, modal-semantics, real-xterm and witness findings; the resumed attack found deferred modal TOCTOU.
Oracle disposition: user selected live modal revalidation before deferred clipboard access and after awaits before cache or messaging; artifacts and witnesses were revised accordingly.
Prior plan attack final: superseded by review round 1, which found F001 local propagation and F002 host-continuation gaps despite OBL-1 through OBL-4 being marked supported.
Replan attack: oracle BLOCKs accepted — modal consumption now precedes composition, both xterm emission paths are separately witnessed, and child evidence remains unresolved until archive; WARN/SUGGEST items accepted for production-shaped surfaces, full negative classifier matrix, direct resolver source evidence, and same-node wording.
Oracle disposition: OBL-1 remains supported by unchanged current evidence; OBL-2 through OBL-7 remain unresolved until remediation and archived child OBL-1 through OBL-4 evidence exist.
User decision: selected the linearized two-phase guarantee; strict physical PTY-write veto and OS clipboard cancellation remain outside scope.
Build baseline: plan-only commit `5badeb38`; no production drift from `Planned at` before task 1_1.
Commits: `76a72499` task 1_1; `76bb6b1a` task 1_2.
Prior witnesses: 12/12 passed but review invalidated OBL-2/OBL-4 coverage because the suite omitted production xterm wiring and host-return continuations; revised OBL-1 through OBL-7 are unexecuted.
Gate note: the first full-test invocation exited 1 without a retained failure summary; no code changed, and two subsequent retained/direct runs passed 335 files / 8152 tests. Touched-file Biome was clean; the project lint gate's 7 warnings are in untouched files.
Prerequisite handback: `correlate-clipboard-image-commit` archived at `asimov/changes/archive/260914-2355-correlate-clipboard-image-commit/` after cycle 2 round 2 APPROVE, with its serialization successor archived at `asimov/changes/archive/260914-2308-serialize-clipboard-image-operations/`. This closes round-1 F002 through correlated revocation, authority-bound settlement, 16-entry FIFO ownership, bounded image work, and modal-gated result consumption. Current prerequisite gate passed 341 files / 8,246 tests and the parent integration seam passed 12 files / 216 tests.
Review remediation commits: `0998c146` task 2_1; `3a9d22ef` task 2_2; `cfe6822a` task 2_3; `a7f43e81` task 2_4; `00d542a7` task 2_5.
Primary flow after remediation: `TerminalCaptureOwnership.test.ts` 21/21 passed with installed xterm custom-handler and genuine `onData`, divergent root/pane ids, modal+composition consumption, same-document capture continuation, no-modal positives, production-shaped File Tree/Vault owners, and static `getActiveTerminalTargetId: getActivePaneId` evidence.
Witnesses: OBL-1 pass; OBL-2 pass — local modal/xterm witness plus archived prerequisite evidence; OBL-3 pass; OBL-4 pass — shared local policy plus archived correlated host-result evidence; OBL-5 pass; OBL-6 pass; OBL-7 pass. Final gate: `check-types` exit 0; `biome check src` exit 0 with 7 untouched warnings; `test:unit` 341 files / 8,247 tests passed.
Review cycle 2 round 2: BLOCK — F001 recurred at the image-bearing paste event boundary; installed xterm reproduced image-plus-text paste reaching `onData` behind a modal. F002/F003/F004 closed. F005 is clipboard correlation/serialization audit backlog; reactivate on live selective grant/revocation loss or tombstones exceeding host capacity. F006 found accepted D1/D5 composition ordering conflicts with task 2_2's no-composition-change boundary; remediation returned to plan for a user-owned choice.
Round-2 user decisions: selected the recommended composition gate — after ownership and modal consumption, active composition suppresses only delayed clipboard-image probe setup while native paste remains unconsumed; then approved consuming every xterm-targeted paste while a semantic modal is active, because payload kind cannot be known before the required no-inspection boundary. No-modal paste, modal-internal/external-editable paste, and stale-composition recovery remain unchanged. F001/F006 share one close-round task.
Review handback: cycle 2 round 2 F001/F006 accepted for one local remediation task; F005 remains audit backlog under the archived clipboard correlation/serialization owner.
Final round-2 plan attack: APPROVE — OBL-1/3/6/7 supported on baseline; OBL-2/4/5/8 have feasible non-vacuous task 3_1 closure. The witness distinguishes modal under-consumption, overbroad paste suppression, no-modal text/image preservation, non-xterm editable preservation, propagation order, no clipboard inspection, and composition zero-work behavior within the existing source/test lease.
Round-2 remediation commits: `917cb2db` task 3_1; `4766e7d3` task 3_2.
Primary flow after round-2 remediation: `TerminalCaptureOwnership.test.ts` 26/26 passed. Installed xterm proves image-plus-text reaches genuine `onData` without capture; modal xterm image-plus-text and text-only paste are consumed before `clipboardData` inspection and target delivery; no-modal image precedence and native text paste remain; modal-internal/external editable paste remains native; permitted composition performs zero probe work without consuming; modal+composition consumes before consulting composition.
Witnesses after round-2 remediation: OBL-1 pass; OBL-2 pass; OBL-3 pass; OBL-4 pass; OBL-5 pass; OBL-6 pass; OBL-7 pass; OBL-8 pass. Static shared resolver check passes. Final gate: `check-types` exit 0; `biome check src` exit 0 with 7 untouched warnings; `test:unit` 341 files / 8,252 tests passed.
Review cycle 2 round 3: APPROVE — final arbiter reproduced 26/26 focused ownership tests and static resolver evidence, closed F001/F006, retained F002/F003/F004 fixes, and kept F005 as clipboard correlation/serialization audit backlog with no new Reach. OBL-1 through OBL-8 supported; 0 blockers, 0 warnings, 0 suggestions.
