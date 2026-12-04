# Review round 2
- Date: 2026-12-04
- Cycle: 2
- Mode: discovery
- Head: 945acc0f2c5cb4dc6cd7a3a84b336f6fc3df0119
- Dirty: yes; untracked asimov/changes/adapt-opencode-launch-to-v2/analytics.json and unrelated docs/ROADMAP.md, docs/roadmaps/, docs/research/20260919-* were outside the committed target
- Reviewable-lines: 9 added production-source lines in the 5e9e00a4197f1a07c33cd704c7b3c49fa1f8400d..HEAD delta
- Specialists: 3; logic, contracts, and data-security/integrity spawned; frontend skipped because no browser/UI behavior changed; performance skipped because the revised bounded launch wait and existing cache/timeout bounds were unchanged; reuse skipped because no material equivalence or ownership question arose
- Coverage: Cycle 2 discovery reviewed the user-approved D2/D3 revision, remediation delta, author triage, impact manifest, generation consumers, activation/hook seams, and changed support tests. F001's exact round-1 bun witness exited 0. F002's old launch-half witness still exited 1 as expected under revised D2 and is no longer a defect witness; the accepted activation half's focused warm test passed 2/2. The recorded HEAD Verify gate passed check-types, biome, unit (8396), and the real V1 probe; task 4_1 and 4_2 evidence is fresh, and workflow records focused re-runs for stale predecessor scopes. Settled behavior: completed failed/unclassifiable refreshes clear the verdict to uncached unknown; one in-flight refresh remains shared; ordinary spawn reads latest synchronously; install warms without awaiting and does not probe when the user's OPENCODE_CONFIG_DIR is retained. Gaps: no installed V2 binary/manual V2 launch; consumer-level transition behavior is composed from probe and consumer tests rather than every transition being repeated end-to-end.
- Verdict: APPROVE
- Blocking: 0
- Warnings: 0
- Suggestions: 0

### F001
- Status: fixed
- Adjudication: generation.ts:69-78 clears known and checkedAt and returns unknown after execution or parse failure. The exact prior witness exited 0 at HEAD; generation.test.ts:71-87 covers both expired V1 and V2 verdicts, uncached execution failure, unclassifiable output, latest(), and recovery.

### F002
- Status: fixed
- Adjudication: The accepted activation half is fixed: installOpenCodePlugin starts probe() without awaiting it, extension activation has no separate probe await, and opencodeConfigDir.warm.test.ts passed 2/2 including a never-settling probe and user-owned OPENCODE_CONFIG_DIR. The remaining explicit vault resume/continue/copy await is rejected as a defect under the user-approved revised proposal and D2, which expressly allow that action to wait up to the probe timeout; the old launch witness's exit 1 is therefore expected and non-gating.
