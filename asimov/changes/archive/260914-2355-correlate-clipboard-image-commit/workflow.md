# Workflow State: correlate-clipboard-image-commit

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user selected the linearized two-phase guarantee and accepted host protocol expansion after review round 1
- [x] `asm change validate` passes — five serialized implementation waves
- [x] Gate 2: plan approved — archived successor integration accepted; user selected resume of this blocked parent review on 2026-09-15

## Implement

- [x] All tasks done (`tasks.md`) — original tasks complete; archived successor supplies review remediation
- [x] Verify gate — type check and Biome passed; unit gate 341 files / 8,246 tests; current clipboard integration seam 12 files / 216 tests passed
- [x] Review done — cycle 2 round 2 APPROVE, 0 blockers
- [x] Gate: implementation approved — user selected Approve, sync & archive on 2026-09-15
- [-] Blueprint sync complete — no blueprint for this change

## Archive

- [x] Apply deltas: `bun run asm change apply`
- [x] Archive change: `bun run asm change archive`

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
Delivery order: plan/build/review/archive successor `serialize-clipboard-image-operations`; integrate its settled queue contract here, close F002/F004/F005, re-review this change, then return approved evidence to `guard-terminal-capture-input`.
Residual boundary: an OS clipboard primitive already started may settle and generic host delivery may occur after the linearized modal-free `input` post; strict physical veto is outside the user-selected guarantee.
Plan attack: oracle BLOCK B1–B4 accepted — ledger evidence, legacy replies, correlation lifecycle and production-boundary witness revised; WARN W1–W3 and S1 accepted — timeout premise corrected, linearization explicitly approved, payload caps and Windows cache-failure ordering funded.
Oracle disposition: OBL-1 through OBL-5 remain unresolved until target code and the declared production witnesses exist; no planned test is treated as present evidence.
Build baseline: approved plan commit `d8131219`; no production drift from `Planned at` (`df9f5c90`) before task 1_1.
Commits: `ccc949c3` task 1_1; `5c302353` task 2_1; `60bf9c84` task 3_1; `8b2b4963` task 3_2; `4a946c33` task 4_1; `8a4f97ea` source-byte verification correction.
Witnesses: OBL-1 pass — both provider/helper suites prove prepare-only results; OBL-2 pass — modal result consumption, replay and legacy-route inertness; OBL-3 pass — exact identity/kind/deadline/single-use coordinator; OBL-4 pass — all three paths, both providers, trigger/cap and Windows cache-failure cases; OBL-5 pass — 15,000 ms consume-time expiry plus settlement/disposal timer cleanup. Focused aggregate: 8 files / 149 tests.
Evidence reconciliation: task 3_1 later shared-file edits from task 3_2 were covered by the final 149-test focused run; task 1_1 and 2_1 test-only control-byte corrections were covered by 77 focused tests and the full gate.
Gate note: first full test run failed only `sourceBytes.test.ts` because three new tests contained literal Ctrl+V bytes; escaped as `\\x16`, then source hygiene passed 3/3 and full test:unit passed 337 files / 8175 tests.
Review handback round 1: F001 found process-global clipboard overwrite before linearized commit; user selected an extension-scoped queue covering every OS clipboard operation through correlated commit/drop settlement. New invariant owner: `serialize-clipboard-image-operations`.
Review round 1 triage: F001–F005 accepted; successor owns F001/F003, while this change later owns pre-consume payload validation, abandonment-timer evidence, and removal of optional uncorrelated sender seams.
Successor handback: `serialize-clipboard-image-operations` archived at `asimov/changes/archive/260914-2308-serialize-clipboard-image-operations/` after cycle 2 round 4 APPROVE. It closes F001 with activation FIFO and authority-bound host settlement; F003 with capacity 16, grant-before-payload, physical process/filesystem ownership and bounded image reads; F002 with pre-consume base64/20 MiB validation; F004 with exact 15,000 ms abandonment and stale-token witnesses; F005 with required coordinator/lease boundaries and legacy protocol removal. Its final gate passed 341 files / 8,246 tests. Parent continuation witness on the archived tree passed 12 integration files / 216 tests across queue, providers, coordinator, result handler, assembly and cross-provider serialization.
Successor residuals: F004 provider dependency defaults remain extension-assembly audit backlog; F008 physically detached browser work remains webview clipboard-lifecycle audit backlog. Neither has current primary-flow Reach or falsifies this change's correlated commit guarantee.
Review cycle 2 round 2: APPROVE — parent F001–F005 fixed by the archived successor integration; no new findings. Chair reused the 341-file / 8,246-test successor gate and current 12-file / 216-test parent seam witness.
