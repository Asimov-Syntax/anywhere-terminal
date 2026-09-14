# Workflow State: serialize-clipboard-image-operations

> State file, not a procedure — stages live in the asimov-plan/build/archive skills.
> Source of truth: gates → this file · task completion → `tasks.md`
> States: `[ ]` pending · `[x]` done · `[-]` skipped/N/A · `[!]` failed non-blocking

## Plan

- [x] Gate 1: direction approved — user selected one queue for captured write, Windows read plus trigger, and preview read; host grant queue capacity 16, metadata only, drop newest
- [x] `asm change validate` passes
- [x] Gate 2: plan approved — revised correlated-revocation and safety-first indefinite-stall contract accepted by the user on 2026-09-15

## Implement

- [x] All tasks done (`tasks.md`)
- [x] Verify gate: type check / lint / test observed passing — `check-types` exit 0; `biome check src` exit 0 with 7 pre-existing warnings; `test:unit` 341 files / 8,246 tests passed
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
Lane: full (standard) — activation-scoped shared-resource state machine spans webview, both provider families, session authority and extension assembly | flags: cross-boundary, security-privacy, re-review
Admission: new-owner — activation-scoped clipboard-image operation lease and authenticated settlement queue
Planned at: 81083830

Parent: `correlate-clipboard-image-commit` cycle 1 round 1 F001/F003; its review cannot approve or archive until this successor reviews to APPROVE and archives.
Grandparent: `guard-terminal-capture-input` cycle 1 round 1 F002 remains blocked behind the parent.
Review handback: user retained the linearized modal guarantee and selected FIFO serialization across captured-image write, Windows read plus trigger, and preview read; exact admission is host metadata capacity 16, grant before payload, drop newest.
Protocol identity: every admitted request receives a fresh host lease id; reusing one webview request id cannot let an old prepare, settlement, timer, or delivery callback act on its replacement.
Oracle round 1 triage: B1 modified — recovered option description names the three image flows, so non-image clipboard paths are an explicit residual rather than an unapproved scope expansion. B2 scope expansion rejected after independent input-order analysis — deferring native Ctrl+V would reorder later generic PTY input unless this change added a second bounded input barrier; D6 preserves current native delivery and queues preview work only. B3 accepted — terminal authority binds view, webview and PTY incarnation. B4 modified — recovered queue choice explicitly says the host retains 16 metadata entries, so D4 adds one provisional unencoded item per webview and makes no activation-wide byte claim. W1 and W2 are owned by D3 and tasks 1_1, 1_4, 3_2 and 4_1.
Oracle disposition correction: the first attack refuted OBL-1, OBL-2, OBL-3, OBL-5 and left OBL-4, OBL-6, OBL-7, OBL-8 unresolved against the prior draft. The second attack supported every row except OBL-4: Wayland `wl-copy` had no timeout, so logical expiry could either overlap a later writer or stall forever. D4 and task 1_3 now require process abort plus child-close join before successor grant; fresh dispositions require targeted re-attack.
Real-dependency: task 4_1 — a deterministic two-image, divergent-pane production-boundary witness reproduces review F001, proves host settlement writes each retained trigger before successor grant, and rejects stale-PTY plus kill-before-close schedules.
Pattern admission: `createKeyedSerialQueue` proves rejection-safe sequencing but cannot authenticate origin or terminal incarnation, cap admission, own state deadlines, cancel queued identities, or retain a lease beyond Promise completion; use a dedicated FIFO state owner with explicit transitions.
Construction owner: one queue in `extension.ts`, disposed with activation and threaded through sidebar, panel, cold editor, reopen, revive and serializer routes.
Capacity boundary: 16 is the activation host's admitted metadata count. Browser input exists before asynchronous admission, so each webview may hold one provisional unencoded item; distributed pre-admission bytes are not claimed as globally capped.
Native behavior: macOS Ctrl+V keeps immediate xterm-native `\x16`; only its extension-invoked browser probe and host preview read wait for grant and settle without a second trigger.
Residuals: a read-only browser Clipboard API Promise may finish after logical expiry but its stale lease has no effect; immediate macOS Ctrl+V may consume clipboard state from an in-flight image operation; non-image clipboard operations in this extension, other VS Code windows, other extensions and external applications may mutate the OS clipboard; browser paste-event snapshots occur before host admission; a modal may open after a valid settlement post; PTY trigger write is the linearization point because the child CLI provides no clipboard-consumed acknowledgement. A canceled clipboard child keeps the lease until `close`; an OS process that cannot be killed may stall the queue rather than overlap a successor.
Final plan attack: APPROVE — OBL-1 through OBL-9 supported; targeted re-check accepted child-close join, grant-before-browser-probe, immediate native Ctrl+V residual, and concrete disposal seams.
Witnesses: OBL-1 pass; OBL-2 pass; OBL-3 pass; OBL-4 pass; OBL-5 pass; OBL-6 pass; OBL-7 pass; OBL-8 pass; OBL-9 pass; max-pasted-image registry pass — 13 focused files / 295 tests passed on the pre-review tree, including queue, process join, provider assembly, terminal authority, grant client, result validation and cross-provider serialization; full gate 340 files / 8,227 tests passed.
Review cycle 1 round 1: BLOCK — F001 host/client grant-expiry skew and F002 silent authority rejection accepted; F003 bounded abortable Finder read and F005 Windows probe cancellation also accepted. F004 is audit backlog: every shipped construction route passes the singleton; owner extension assembly; reactivate on a new provider construction route or provider dependency API change.
Round-1 impact manifest: F001 adds host `expiresAt` to every clipboard-image grant; producer is the activation queue, consumers are router/coordinator and all three operation kinds; delayed, already-expired and normal grants are covered. F002 adds `rejected` admission from both provider families when queue or terminal authority is absent; accepted and capacity-busy paths remain unchanged. F003 changes only macOS Finder file-URL reads to the shared bounded reader and lets queue abort retire that read-only stage; empty, oversized, failed and stalled reads return no image. F005 cancels only the pending Windows keydown probe before empty-paste host admission; image, text and macOS branches retain their existing behavior. Verification: task 6_1 10 files / 188 tests, final full gate 341 files / 8,238 tests, and type/lint gates passed; remediation revalidated every earlier scope-changed task outcome on the current tree.
Delivery order: build and independently review this successor to APPROVE, archive it, then return its evidence to `correlate-clipboard-image-commit` review continuation.
Review cycle 1 round 2: BLOCK — F001 accepted because host absolute `expiresAt` cannot authorize a remote webview; task 7_1 replaces it with correlated revocation while retaining the physical lease until client acknowledgment or origin cancellation. F003 accepted because abort-racing an uncancellable Finder read detached physical libuv work; task 7_1 removes that race, preserves bounded reading and makes the underlying Promise retain queue ownership. Reclaimable Finder I/O remains filesystem audit backlog; reactivate when introducing a cancellable/isolation mechanism or changing Finder clipboard reads.
Round-2 impact manifest: grants no longer expose host wall-clock time; the queue enters `revocation-pending` at the host deadline and accepts matching settlement only as a no-write acknowledgment. The coordinator clears the correlated lease before that acknowledgment and retains an abandoned admitted tombstone so a late grant is dropped. Preparing drops abort but retain ownership until the Promise settles. Finder file-URL reads restore the regular-file gate and await bounded filesystem work directly, so abort cannot detach it. Verification: task 7_1 passed 9 files / 119 tests plus type check; final gate passed type check, lint with 7 pre-existing warnings, and 341 files / 8,242 tests.
Witnesses after round-2 remediation: OBL-1 pass; OBL-2 pass; OBL-3 pass; OBL-4 pass — independent host/webview clocks, failed revocation delivery, client-dropped preparation, aborted Finder read, and child-close retention; OBL-5 pass; OBL-6 pass — delayed browser probe cannot cache after revocation acknowledgment and successor grant; OBL-7 pass; OBL-8 pass; OBL-9 pass.
Review handback after attempted round 3: verification refused because task 7_1 changed approved D2-D4/D8 and expiry requirements. Gate 2 reopened. Required user decision: accept correlated revocation plus safety-first indefinite stall when an authorized webview cannot acknowledge or Finder filesystem work cannot settle; F001/F003 remain open and F004 remains audit backlog until that decision is approved and discovery review runs.
Revised plan approval: on 2026-09-15 the user explicitly approved the correlated-revocation protocol and safety-first indefinite-stall availability tradeoff, and requested review. Resume with a new discovery review cycle retaining F001/F003 and F004 audit-backlog continuity.
Review cycle 2 round 3: BLOCK — F001/F002/F003/F005 fixed; F006 and F007 accepted as byte-bound blockers. F006 routes generated macOS/Windows clipboard PNGs through the existing bounded reader while retaining physical queue ownership. F007 adds a post-normalization 20 MiB check before base64/preparation and host encoded-length arithmetic before decode; no new pixel-dimension contract is implied. F008 is webview clipboard-lifecycle audit backlog because no primary-flow Reach was reproduced; reactivate on a real repeatedly pending Clipboard/canvas operation or scheduling/cancellation change. F004 remains extension-assembly audit backlog. The automatic review cap is exhausted; fixes and global round 4 require an explicit user lifecycle grant.
Round-4 grant: on 2026-09-15 the user selected “Extend, fix & review,” authorizing one global round 4 for F006/F007 under the existing byte contract. F008 and F004 remain audit backlog and no broader pixel/client-work redesign is authorized.
Round-3 impact manifest: F006 changes both generated clipboard-PNG readers (macOS PNGf preview and Windows OS-image paste) from whole-file `fs.readFile` to `readFileBytesBounded(MAX + 1)`; empty, oversized, abort-after-read and cleanup paths still return no image, and the queue continues awaiting the same Promise. F007 changes captured paste-event and shortcut-probe paths: normalized PNG size is checked before base64/preparation, captured preview cache is written only after bounded preparation posts, native macOS Ctrl+V preview caching remains unchanged, and host preparation rejects overlong raw or trimmed base64 before regex/decode while retaining exact decoded-size validation. Task 8_1 passed 4 files / 66 tests; final gate passed type check, lint with 7 pre-existing warnings, and 341 files / 8,246 tests.
Witnesses after round-3 remediation: OBL-2 pass — one-byte source with over-cap normalized output is dropped before `arrayBuffer`, preparation, or cache; OBL-4 pass — aborted generated-PNG read stays pending through bounded-reader settlement; OBL-7 pass — overlong encoded payload never reaches `Buffer.from`, while exact decoded overflow still drops. Earlier OBL-1 through OBL-9 witnesses remain covered by the full gate.
