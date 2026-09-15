# Workflow State: recover-stale-ime-composition

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user accepted abort-only recovery with a 30-second inactivity deadline
- [x] `asm change validate` passes
- [x] Gate 2: plan approved — user selected Approve & build

## Implement

- [x] All tasks done (`tasks.md`)
- [x] Verify gate: `pnpm run check-types` passed; `pnpm exec biome check src` passed with 7 pre-existing warnings; `pnpm run test:unit` passed — 343 files / 8,270 tests
- [x] Review done — cycle 1 round 1 WARN; non-gating F001/F002 fixed in `b754da16` and all affected witnesses re-verified
- [x] Gate: implementation approved — user selected Approve, sync & archive
- [-] Blueprint sync complete — no blueprint for this change

## Archive

- [x] Apply deltas: `bun run asm change apply`
- [x] Archive change: `bun run asm change archive`

> Commit everything after archive. No box: `archive` ticks its own before the commit exists, and a tick is evidence — git history is the record here.

## Notes

<!-- Blueprint source, lane, and the SHA the plan is written against below. Optional: one-line orphan decisions only — scope boundaries, deviations, rejected alternatives with no home elsewhere. -->

Blueprint: none
Lane: full (standard) — composition state, focus, visibility, timer and two shortcut layers interact | flags: none
Admission: new-owner — stale global terminal-composition recovery
Planned at: 1cfa7e75

Must-nots: no synthetic input/text commit, shortcut dispatch from recovery, stale timer mutation or coupling to tab-rename composition.
Real-dependency: task 1_2 — the focused integration witnesses both document-capture and xterm-local native composition precedence.
Dependency handback: prerequisite `guard-terminal-capture-input` archived at `asimov/changes/archive/260915-0218-guard-terminal-capture-input/` after cycle 2 round 3 APPROVE. Its exported xterm-source classifier, production capture adapters, modal ownership and native-paste boundaries are available for Gate 2.
Delivery order: reuse the archived prerequisite's classifier and production capture adapters while holding the shared `src/webview/main.ts` lease.
Risk acceptance: user selected a 30-second inactivity timeout despite no browser-standard maximum composition duration; native event precedence mitigates premature recovery.
Knowledge candidate: xterm 6 has no blur/visibility/timeout recovery for the app-owned composing flag | Surprise: VS Code aborts on focused-input blur but defines no wall-clock expiry | Evidence: installed `CompositionHelper.ts`; upstream `TextAreaEditContextInput` | Consumer: plan | Action: use abort-only recovery and preserve native `isComposing` precedence.
Witnesses: OBL-1 pass — production installer blur/hidden/timeout emitted no message, xterm data, input, key or composition end; OBL-2 pass — exact-owner and retained-callback tracker suite; OBL-3 pass — tracker/native precedence in both capture adapters and xterm-local handler plus static single-instance wiring; OBL-4 pass — every invalidation protected observable successor state; OBL-5 pass — real rename overlay lifecycle preserved terminal owner/deadline and local commit semantics. Focused witness run after review remediation: 5 files / 84 tests passed, including literal deadline and listener-removal identity checks.
Plan attack: user accepted source qualification, production-adapter witnesses and captured stale-callback testing. Follow-up evidence established that native CompositionEvent has no generation ID and UI Events mandates start→updates→end ordering.
Oracle disposition: user selected application generations for timer callbacks only; native lifecycle correlates by active xterm source, inactive end is a no-op, and nonconforming same-textarea overlap remains a documented residual.
Prior Gate 2 blocker resolved: archived `guard-terminal-capture-input` supplies the required adapters/classifier; OBL-3 and OBL-5 now depend only on this change's planned implementation witnesses.
Resumed plan attack: BLOCK — exact production lifecycle installation, abort-only integration effects, paste-adapter native precedence, mutation-sensitive end/recovery/disposal callbacks, and joint bubbling rename isolation were under-specified. Accepted for plan revision without changing the user-selected recovery contract.
Second attack: BLOCK — add native-composing modal precedence for both capture adapters and prove main removes old state/listeners, feeds one tracker to both consumers, and invokes the installer disposer. Accepted as witness/wiring clarification; no contract change.
Final plan attack: APPROVE — OBL-2 and OBL-4 supported by construction; OBL-1, OBL-3 and OBL-5 have non-vacuous closure witnesses for the production installer, native precedence in all three shortcut paths, abort-only effects, teardown and real rename isolation. No additional path or scope expansion required.
Review round 1: WARN — accepted F001/F002 as test-only remediation under existing D1–D3: pin the literal 30-second contract and make all five listener removals mutation-sensitive. Prior Verify gate passed before remediation: type check; lint with 7 pre-existing warnings; 343 files / 8,269 tests.
