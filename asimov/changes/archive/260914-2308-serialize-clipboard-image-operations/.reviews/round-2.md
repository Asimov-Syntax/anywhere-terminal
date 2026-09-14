# Review round 2
- Date: 2026-09-14
- Cycle: 1
- Mode: verification
- Head: a20532af332f0c33b3d0ba7a2c31eee667ec5a23
- Dirty: yes; tracked `asimov/changes/serialize-clipboard-image-operations/analytics.json` only, outside reviewed production/source scope
- Reviewable-lines: 113
- Specialists: 5; contracts, data-security, logic, frontend, and performance on the round-1 remediation cones
- Coverage: Reviewed committed remediation `7b3185e241dc91ece4ea0be89e7288550ef2ad6e..HEAD`, round-1 findings, rebuttal/triage, and the workflow impact manifest. `asm change verify-status` reports every task exit 0 and the recorded final gate reports 341 files / 8,238 tests. Chair reran task 6_1's 10 files / 188 tests, all passing. Chair also ran separate read-only probes: distinct host/client clocks reproduced a host-expired grant remaining locally current; two abort-raced FIFO opens with `UV_THREADPOOL_SIZE=2` released their wrappers while blocking an unrelated `fs.stat` until the FIFO operations were physically unblocked. Real Remote SSH/webview delivery and a real macOS pasteboard-backed stalled mount were not exercised. F001 and F003 remain gating; F002 and F005 close; F004 remains audit backlog.
- Verdict: BLOCK
- Blocking: 2
- Warnings: 0
- Suggestions: 0

### F001
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-contracts; chair corroborated
- Class: feature
- File: src/webview/input/ClipboardImageRequestCoordinator.ts:203
- Title: Host expiry is interpreted using an uncorrelated webview clock
- Evidence: The queue now carries `expiresAt`, but constructs it from extension-host `Date.now()` and the coordinator compares/schedules it against webview `Date.now()`. No protocol field establishes a shared clock domain or offset. This extension is not constrained to a UI-only host, and its design explicitly honors remote extension hosts; in a remote window the extension host and renderer can have different wall clocks. A backward clock correction before grant handling creates the same defect locally. With the client clock 60,000 ms behind, the chair's production queue/coordinator probe reached host expiry and queue release at host time 15,000 while `grant.isCurrent()` still returned true and the client timer was armed for 75,000 ms.
- Impact: The original stale-preview wrong-target path remains in cross-clock deployments; a client clock ahead of the host can instead reject fresh valid grants and break all three image flows.
- Reach: 1. Host and webview clocks differ, or the wall clock moves between host deadline creation and client grant handling. 2. Host sends its absolute epoch deadline. 3. Coordinator interprets it in the client clock domain and arms a later deadline. 4. Host expires and releases the old lease, then grants a successor. 5. Old browser work still passes `grant.isCurrent()`. 6. The old pane can cache successor-owned clipboard data, producing a wrong-target preview and overlapping the accepted FIFO effect boundary.
- Adjudicated-by: chair
- Adjudication: Independently inspected deployment contracts and ran the production queue/coordinator with distinct injected clocks. Observed `{"queueSize":0,"staleGrantCurrent":true,"hostNow":15000,"clientNow":-45000,"clientTimerDelay":75000}` after host expiry.
- Witness: none — no checked-in witness exercises distinct extension-host and webview clock domains; the chair reproduced the defect with an inline read-only Bun probe.
- SuggestedFix: Do not authorize client effects by comparing absolute wall-clock timestamps across contexts. Use a host-validated, correlated protocol whose client-side effect window is established without a cross-clock assumption and cannot outlive host lease release; preserve immediate native macOS Ctrl+V and the exact three-flow scope.
- Status: accepted
- Triage: Accept — remove the cross-clock grant deadline. At the host deadline, send a correlated revocation and retain the physical lease until the client acknowledges or its origin is canceled; a client effect may finish only before that release. Add independent host/webview clock witnesses.
- Provenance: same-change

### F002
- Status: fixed
- Evidence: Both provider families now emit a correlated lease-free `rejected` result when the queue or terminal authority is unavailable, and the coordinator clears a matching non-accepted provisional entry immediately. `pnpm exec vitest run src/providers/TerminalViewProvider.test.ts src/providers/TerminalEditorProvider.test.ts src/webview/input/ClipboardImageRequestCoordinator.test.ts` passed within the 188-test remediation witness.
- Triage: Accept — add a distinct correlated rejected admission so capacity `busy` keeps its existing meaning.

### F003
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-logic; asm-review-performance; chair corroborated
- Class: feature
- File: src/providers/clipboardImageSync.ts:323
- Title: Abort releases the FIFO while physical file reads accumulate without a cap
- Evidence: `readFileBytesBounded(...)` starts `nodeFs.open(filePath, "r")` before `raceReadOnlyWorkWithAbort` observes the signal. Abort rejects only the wrapper; Node's in-flight open/read remains uncancelled, and its `finally` cannot close a handle until that physical operation returns. The queue then leaves `revoked-preparing` and admits another request, so the 16-entry logical cap does not bound detached filesystem work. The remediation also removed the prior `stat.isFile()` gate, allowing an image-suffixed FIFO or special file to enter the blocking open/read path. With two FIFO reads and `UV_THREADPOOL_SIZE=2`, the chair observed both abort wrappers released while an unrelated `fs.stat` remained unresolved; it completed only after writers physically unblocked both reads.
- Impact: Repeated timed-out Finder reads can occupy the process-wide libuv worker pool and retain descriptors, stalling unrelated filesystem-backed terminal, file-tree, vault, and extension-host flows.
- Reach: 1. The macOS pasteboard supplies an image-suffixed FIFO, special file, or stalled mounted image path. 2. Host starts the non-cancellable bounded open/read. 3. Queue expiry aborts the wrapper and releases the logical lease while the physical operation remains blocked. 4. Repeated previews create additional detached reads because no live-entry or orphan cap retains them. 5. The libuv worker pool fills. 6. Unrelated asynchronous filesystem operations stop completing, breaking primary extension flows.
- Adjudicated-by: chair
- Adjudication: Independently ran a temporary FIFO probe outside the checkout, with cleanup in the same command. Output was `{"racesReleased":true,"unrelatedStatWhileReadsStalled":false}` and, after unblocking the reads, `{"unrelatedStatAfterReadsUnblocked":true}`. Severity rises from WARN to BLOCK because round-2 remediation makes the physical waits repeatable and the probe establishes Reach to process-wide filesystem starvation.
- Witness: none — checked-in tests mock the never-settling Promise and cannot observe abandoned libuv workers; the chair's temporary FIFO probe established the physical-worker consequence.
- SuggestedFix: Do not release into an unbounded set of uncancellable reads. Retain a structural cap/physical lease for still-running Finder reads, or isolate them behind a mechanism whose underlying operation can be reclaimed; a file-type precheck alone does not bound stalled regular network files.
- Status: accepted
- Triage: Accept — remove the abort race. Keep the bounded reader, but leave its Promise as the queue's physical lease owner until the underlying filesystem work settles; restore the regular-file precheck. Reclaimable Finder I/O remains audit backlog rather than permitting detached reads.
- Provenance: same-change

### F004
- Status: audit-backlog
- Triage: Defer — every shipped construction route passes the singleton and the assembly witness covers that complete route inventory; owner: extension assembly; reactivate when adding a provider construction path or revising provider dependency APIs.

### F005
- Status: fixed
- Evidence: The Windows empty-paste branch now advances probe generation, abandons any tracked request, and clears the 150 ms timer before admitting `os-clipboard-paste`. `pnpm exec vitest run src/webview/input/TerminalCaptureOwnership.test.ts` passed within the 188-test remediation witness and asserts one admission with no browser read.
- Triage: Accept — cancel and invalidate the pending keydown probe before the Windows host-read request.
