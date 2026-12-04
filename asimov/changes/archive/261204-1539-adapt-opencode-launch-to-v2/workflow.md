# Workflow State: adapt-opencode-launch-to-v2

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved _(only if a real fork; else `[-]`)_
- [x] `asm change validate` passes
- [x] Gate 2: plan approved

## Implement

- [x] All tasks done (`tasks.md`)
- [x] Verify gate: type check / lint / test observed passing _(`[-]` per command not in project.md)_
- [x] Review done _(round 1 BLOCK → fixed; round 2 APPROVE at 945acc0f, .reviews/round-2.md)_
- [x] Gate: implementation approved
- [-] Design sync complete — no shared DESIGN.md contract changed; the OpenCode config-dir behaviour lives in specs/agent-hook-identity (applied at archive)

## Archive

- [x] Apply deltas: `bun run asm change apply`
- [x] Archive change: `bun run asm change archive`

> Commit everything after archive. No box: `archive` ticks its own before the commit exists, and a tick is evidence — git history is the record here.

## Notes

<!-- For a selected outcome replace none with docs/ROADMAP.md outcome O-001, then add Roadmap basis and Contribution from planning. Build records Outcome assessment: partial|candidate|unmet — evidence and remaining work. Omit these fields for standalone changes. Legacy PLAN-linked changes retain their original Blueprint field and sync gate. -->

Roadmap: none
Lane: full (standard) — launch argv and every terminal's env change by detected OpenCode generation | flags: new-api-contract (supported CLI launch forms), cross-boundary (vault launch + agent hooks)
Admission: new-owner — OpenCode generation probe (design.md D1); launch forms and hook env are its two consumers
Gate 1 (2026-12-04, user): split V2 support into this change (first) + read-opencode-v2-sessions; drop -m/--agent on V2 (not OPENCODE_CONFIG_CONTENT + --standalone); defer V2 identity reporting to a later change.
Request: peer session relaying the user's CLI drift audit task #1 (2026-12-04); research: docs/research/20261204-opencode-v2-terminal-integration.md.
Real-dependency: task 1_2 — real installed opencode 1.19.6 through the real `--version` probe. V2 is not installed on this machine (opencode.db has no session_v2), so the V2 path is verified only against recorded outputs (`opencode v2.0.18`, t3code fixtures); a manual V2 launch check stays open until a V2 binary is available.
Follow-up: report-opencode-v2-identity — dual-export plugin (default {id, server, setup}) + per-pane TUI copy (orca status-plugin-factory-source.ts:256-260, status-plugin-tui-source.ts), delivered without OPENCODE_CONFIG_DIR; it also fixes the residual where a shell started on V1 keeps OPENCODE_CONFIG_DIR after an in-terminal upgrade.
Knowledge candidate: OpenCode 2 reads OPENCODE_CONFIG_DIR as a replacement for ~/.config/opencode, not an addition | Surprise: V1 (1.18) treated it as one more dir and our design relied on it | Evidence: opencode:packages/util/src/global.ts#layer | Consumer: plan | Action: never set OPENCODE_CONFIG_DIR for a V2 OpenCode; use a per-pane delivery instead.
Planned at: 16ceff24
Verify gate (2026-12-04, ecb51496): check-types exit 0; `pnpm exec biome check src` exit 0 (7 warnings, none in changed files); `pnpm run test:unit` exit 0 — 358 files passed, 1 skipped (generation.installed.test.ts, opt-in), 8393 tests passed; real dependency `OPENCODE_REAL_PROBE=1 … generation.installed.test.ts` exit 0 against opencode 1.19.6.
Witnesses: none — no obligation ledger in design.md, and no DESIGN.md cross-cutting invariant rows are touched.
Review handback: round-1 F001 accepted within D1; F002 split — D3 changed (install warms the probe instead of awaiting it), proposal Must-not narrowed to spawn-time env and activation, D2 states the bounded launch wait (rebuttal goes to re-review); budget unchanged; parent/child IDs none. The user confirmed this revision in triage on 2026-12-04.
Verify gate re-run after round-1 fixes (2026-12-04, 9aafc3fe): check-types exit 0; `pnpm exec biome check src` exit 0 (7 pre-existing warnings, none in changed files); `pnpm run test:unit` exit 0 — 359 files passed, 1 skipped (opt-in installed probe), 8396 tests passed; real probe against opencode 1.19.6 exit 0. Tasks 1_1, 3_1 and 3_2 were stale after the fix edits, so their Verify files were re-run on this tree: generation.test.ts, opencodeConfigDir.generation.test.ts, opencodeConfigDir.refresh.test.ts exit 0.
Review round 1: `asm review rework F001` refused ("unresolved test scope", because the witness is a `bun -e` command rather than a test path), so F001 goes to re-review along with the F002 rebuttal.
Knowledge approval: OpenCode 2 OPENCODE_CONFIG_DIR replacement candidate (user, 2026-12-04)
