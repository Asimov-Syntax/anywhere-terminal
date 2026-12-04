# Review round 3
- Date: 2026-12-04
- Cycle: 1
- Mode: verification
- Head: a7ec5c59f60c831464d846e0167c12771bc17dfe
- Dirty: yes; tracked analytics.json and unrelated untracked docs were outside the committed remediation review; production fix content was committed
- Reviewable-lines: 10
- Specialists: 1; logic verified F004's carried-row remediation; other lenses were outside the one-finding remediation cone
- Coverage: Verified 71b868df..a7ec5c59 against accepted F004 and the impact manifest. Inspected stored-part ordinal sorting, inline tail placement, running-max timestamps, shared mapper ordering, 1.x isolation, the approved D3 mapper boundary and prior test anchors. The focused v2inline witness passed 1 file / 3 tests. Recorded re-verify passed check-types, Biome and 370 files / 8443 tests; broad gates were not rerun. No real 2.x store exists locally.
- Arbiter: yes
- Verdict: APPROVE
- Blocking: 0
- Warnings: 0
- Suggestions: 0

### F001
- Status: fixed

### F002
- Status: fixed

### F003
- Status: fixed

### F004
- Status: fixed
- Evidence: opencodeV2.ts:208-223 emits stored rows in ordinal order followed by inline content and raises each emitted part time to a running maximum from the message timestamp. The time-sorting shared mapper therefore preserves the adapter's per-message order; the round-2 carried case now returns “stored head carried tail.” The change is confined to the 2.x adapter.
- Witness: pnpm exec vitest run src/vault/readers/opencodeReader.v2inline.test.ts — passed 3 tests, including ordinal 0 at time 30 followed by carried ordinal 1 at time 20
- Adjudicated-by: chair
- Adjudication: The focused witness closes the actual F004 recurrence: no content is lost and aggregated assistant text follows stored ordinal order across downgrade/re-upgrade. A specialist proposed that tool/text events must also retain literal source interleaving, but D3 fixes the boundary as the unchanged 1.x DetailParts mapper, and the accepted v2detail test explicitly places an assistant message at its own timestamp ahead of its tool steps. The isolated probe reproduced that established representation, not a contract breach or Reach consequence.

### F005
- Status: fixed

### F006
- Status: fixed

### F007
- Status: fixed

## Arbiter dispositions
- F001: fixed in round 2; retained.
- F002: fixed in round 2; retained.
- F003: fixed in round 2; retained.
- F004: fixed; carried text order witness passes. The proposed cross-type interleaving blocker is rejected as contestable against the approved unchanged-mapper boundary and explicit test anchor.
- F005: fixed in round 2; retained.
- F006: fixed in round 2; retained.
- F007: fixed in round 2; retained.
