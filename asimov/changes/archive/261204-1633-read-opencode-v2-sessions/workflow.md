# Workflow State: read-opencode-v2-sessions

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
- [x] Review done _(user-initiated; `[-]` + reason if skipped)_ — rounds 1-3, final APPROVE (.reviews/round-3.md)
- [x] Gate: implementation approved
- [-] Design sync complete — no shared DESIGN.md contract changed; the OpenCode 2.x store behaviour lives in specs/{agent-session-index,vault-session-preview,vault-session-rename} (applied at archive)

## Archive

- [x] Apply deltas: `bun run asm change apply`
- [x] Archive change: `bun run asm change archive`

> Commit everything after archive. No box: `archive` ticks its own before the commit exists, and a tick is evidence — git history is the record here.

## Notes

<!-- For a selected outcome replace none with docs/ROADMAP.md outcome O-001, then add Roadmap basis and Contribution from planning. Build records Outcome assessment: partial|candidate|unmet — evidence and remaining work. Omit these fields for standalone changes. Legacy PLAN-linked changes retain their original Blueprint field and sync gate. -->

Roadmap: none
Mode: fastlane (user, 2026-12-04, mid-build of 2_5; also relayed by the coordinator session incl. review and re-reviews) — gate choices auto-taken within accepted contracts; knowledge writes still need named approval.
Lane: full (standard) — a new on-disk store format across list, lookup, detail, record and rename | flags: data-migration (reading a compatibility transition between OpenCode stores), unresolved-unknown resolved by source reading (no 2.x store on this machine)
Admission: new-owner — the OpenCode 2.x store reader (design.md D1-D3)
Gate 1 (2026-12-04, user): second of two changes for OpenCode V2 support (after adapt-opencode-launch-to-v2); independent of it, since the store, not the CLI version, decides.
Shipped state: supported users hold 1.x-only stores (this machine: 2447 sessions, 2 archived, no session_v2), 2.x stores with frozen 1.x copies, and possibly downgraded stores where 1.x copies are newer (design.md D1).
Real-dependency: task 1_4 — real local opencode.db (1.x only). The 2.x paths are verified against a fixture built from opencode a0a2acde0 DDL; there is no real 2.x store until a V2 binary is installed (open).
Knowledge candidate: OpenCode 2 keeps 1.x session rows after its one-time copy into session_v2, with the same ids | Surprise: a reader of either table alone shows a frozen or a duplicated list | Evidence: opencode:packages/core/src/database/v1-migration.bun.ts#L611-L684 | Consumer: plan | Action: any OpenCode store reader must pick one copy per id (2.x unless 1.x is strictly newer).
Planned at: 16ceff24
Verify gate (2026-12-04, HEAD 575b2d40): check-types exit 0; biome check src exit 0 (7 pre-existing warnings, none in changed files); test:unit exit 0 — 369 files / 8430 tests passed, 2 skipped (opencodeReader.installed and one pre-existing skip). Real-dependency task 1_4 ran against the real store (OPENCODE_REAL_DB=1) and passed.
Review round 1 (REJECT, 7 BLOCK): all accepted and fixed in 4f15e09a (task 4_1). Rework refused F003-F007 (witness test files changed, by design) and F001/F002 have no witness, so all go to re-review. Re-verify (HEAD 4f15e09a): check-types 0; biome check src 0 (7 pre-existing warnings); test:unit 370 files / 8442 tests passed, 2 skipped; real store (OPENCODE_REAL_DB=1) passed.
Review round 2 (BLOCK, 1): F001-F003 and F005-F007 verified fixed; F004 recurred (carried part with an older timestamp at a later ordinal). Fixed in 04250a6f (task 4_2). Re-verify (HEAD 04250a6f): check-types 0; biome check src 0 (7 pre-existing warnings); test:unit 370 files / 8443 tests passed, 2 skipped.
Review round 3 (APPROVE): F004 verified fixed; all F001-F007 closed. Arbiter rejected a proposed tool/text interleaving blocker (established D3 shared-mapper representation).
Fastlane auto-decision (2026-12-04): implementation approved and archive invoked, under the user's fastlane goal (review APPROVE, verify gate green, no X: unverified rows, no accepted risk). Unapproved knowledge candidates stay in Notes, not promoted.
Witnesses: none — design.md has no obligation ledger and docs/DESIGN.md has no Cross-Cutting Invariants registry.
Build drift (2026-12-04): HEAD d07cb741 vs planned 16ceff24 — the intervening commits (adapt-opencode-launch-to-v2) touch launch/agentHooks files only, not the reader; no material drift.
Deviation (1_1): the list first probes `sqlite_master` for `session`/`session_v2`, because a fresh 2.x store has no 1.x `session` table and the 1.x query would fail there. The inherited list stub in opencodeReader.test.ts answers that probe as a 1.x store.
Deviation (2_1): the 2.x detail adapts 2.x rows into the 1.x row shape and reuses `mapOpencodeRows` unchanged (one timeline mapper and correlation rule for both stores, D3). `opencodeToolLabel` also reads 2.x's `path` argument and the `shell` tool (opencode a0a2acde0 core/src/tool/plugin/{read,edit,write}.ts `path`, shell.ts `name = "shell"`). 2.x edit metadata carries `files`, not a `diff` string, so 2.x edits show no diff stat.
Shipped state (1_3): `session.time_archived` is in the first 1.x SQLite migration (opencode 6d95f0d14, migration/20260127222353_familiar_lady_ursula/migration.sql:59), so every 1.x store has it; the archive filter needs no column probe.
Knowledge candidate: A fresh OpenCode 2.x store has no 1.x `session` table; only a migrated one keeps it | Surprise: a reader assuming `session` always exists fails with "no such table" on a 2.x-only install | Evidence: opencode:packages/core/src/database/v1-migration.bun.ts#hasLegacySessions | Consumer: plan | Action: probe sqlite_master for each store table before querying it.
