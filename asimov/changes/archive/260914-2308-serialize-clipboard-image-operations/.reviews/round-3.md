# Review round 3
- Date: 2026-09-15
- Cycle: 2
- Mode: discovery
- Head: 0ae7e5bf2d3d4e6e2df7c02d0233ec9929e17f83
- Dirty: yes; tracked `asimov/changes/serialize-clipboard-image-operations/analytics.json` only, lifecycle telemetry outside reviewed production/source scope
- Reviewable-lines: 1909
- Specialists: 6; contracts, data-security, logic, frontend, performance, and reuse all spawned
- Coverage: Reviewed the full accepted seam `ff7263d3..HEAD`, including queue/revocation state transitions, provider routing, terminal authority and PTY incarnation, process close-join behavior, Finder Promise retention, grant-before-payload, browser capture/preview paths, protocol routing, activation assembly, and both provider families. `asm change verify-status` reports every task exit 0. Chair reran 15 focused files / 311 tests, all passing. Chair also ran read-only inline probes: a one-byte admitted non-PNG normalized to 20,971,521 bytes and was transmitted as 27,962,028 base64 characters; 1,000 granted callbacks could acknowledge drop while all 1,000 underlying callbacks remained pending and untracked. Real oversized macOS/Windows clipboard bitmaps and real indefinitely pending browser Clipboard/canvas operations were not exercised. F001, F002, F003, and F005 are fixed; F004 remains audit backlog. The contracts proposal about settlement ordering was rejected after final arbitration: production webview-to-host delivery is asynchronous, so `postSettlement`'s synchronous `finally` clears local authority before the host can observe the acknowledgment, and a matching commit/complete racing host expiry is safely interpreted as a no-write acknowledgment.
- Verdict: BLOCK
- Blocking: 2
- Warnings: 1
- Suggestions: 1

### F001
- Status: fixed
- Evidence: Grants no longer carry a host wall-clock timestamp. Host expiry enters `revocation-pending`, sends the exact lease, and does not grant a successor until the coordinator clears that lease and posts settlement or the concrete origin is canceled. The independent-clock integration witness passed within the 196-test clipboard run.
- Triage: Accept — remove the cross-clock grant deadline and retain the lease through correlated revocation acknowledgment.

### F002
- Status: fixed
- Evidence: Both provider families still return correlated lease-free `rejected` admission when the queue or terminal authority is unavailable; matching provisional client work clears immediately. Provider and coordinator witnesses passed.
- Triage: Accept — preserve distinct rejected admission semantics.

### F003
- Status: fixed
- Evidence: Finder file URLs again require a regular file, use `readFileBytesBounded(..., MAX_PASTE_IMAGE_BYTES + 1)`, and are not raced against abort. Queue expiry enters `revoked-preparing` and retains the head until the underlying Promise settles. Queue, helper, bounded-read, and integration witnesses passed.
- Triage: Accept — retain physical filesystem ownership instead of detaching uncancellable work.

### F004
- Severity: SUGGEST
- Confidence: HIGH
- Priority: P4
- Agent: asm-review-contracts; chair corroborated
- Class: feature
- File: src/providers/TerminalViewProvider.ts:179
- Title: Production provider APIs still permit omitting the activation queue
- Evidence: Current activation, panel, editor, reopen, revive, and serializer routes pass the singleton and the assembly witness passes, but provider/editor factory parameters still default the queue to `null`.
- Impact: A future construction route can compile while silently disabling shared clipboard-image admission for that surface.
- Reach: none — every currently shipped construction route supplies the activation singleton.
- Adjudicated-by: chair
- Adjudication: The current route inventory and assembly witness remain complete; no shipped failure exists.
- Witness: `src/extension.clipboardQueueAssembly.test.ts` passed within the focused run.
- SuggestedFix: Require the queue at production constructor/factory boundaries and isolate nullable setup behind explicit tests.
- Status: audit-backlog
- Triage: Defer — owner: extension assembly; reactivate when adding a provider construction path or revising provider dependency APIs.
- Provenance: same-change

### F005
- Status: fixed
- Evidence: The Windows empty-paste branch still advances probe generation, abandons the tracked probe, and clears its timer before host-read admission. The focused capture witness asserts one admission and no redundant browser read.
- Triage: Accept — preserve probe cancellation before Windows host-read admission.

### F006
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-performance; chair corroborated
- Class: feature
- File: src/providers/clipboardImageSync.ts:274
- Title: OS clipboard temp reads allocate past the 20 MiB bound before rejection
- Evidence: `readDarwinClipboardPngf` and `readWindowsClipboardImage` call unbounded `fs.readFile(tmpPath)` at lines 274 and 338. Only after the entire temporary PNG is resident does `readImageFromOsClipboard` reject `buffer.length > MAX_PASTE_IMAGE_BYTES` at line 374. The private temporary directory prevents path substitution but does not bound pasteboard bitmap size. The Finder file-URL branch already demonstrates the available bounded reader, but the generated-PNG branches bypass it.
- Impact: One covered macOS preview or Windows OS-image paste can allocate an arbitrarily large Buffer in the extension host before the nominal 20 MiB cap runs; a sufficiently large clipboard bitmap can exhaust or severely stall the host and break every terminal surface in that activation.
- Reach: 1. A user copies a large bitmap on macOS or Windows. 2. The covered preview/paste flow grants host preparation. 3. osascript or PowerShell serializes that bitmap to the private temporary PNG. 4. The extension host reads the whole file with `fs.readFile`. 5. Memory is committed before the size rejection, so a large enough image exhausts or stalls the extension host and breaks primary terminal operation.
- Adjudicated-by: chair
- Adjudication: Independently traced both shipped platform branches and confirmed the 20 MiB check is strictly downstream of whole-file allocation. Serialization limits concurrency but does not bound this single allocation, so the accepted byte guard does not protect the extension host.
- Witness: none — focused tests mock an already allocated oversized Buffer and therefore prove rejection but not allocation safety; a real oversized platform clipboard was unavailable.
- SuggestedFix: Read generated clipboard PNG files with the bounded `MAX_PASTE_IMAGE_BYTES + 1` helper before base64 conversion, while preserving queue ownership until the physical read settles.
- Status: accepted
- Triage: Accept — route both generated-PNG branches through the existing bounded reader; retain current queue ownership until the actual bounded read settles.
- Provenance: pre-existing; gating because the changed serialized host-read path and its 20 MiB safety contract still depend on it.

### F007
- Severity: BLOCK
- Confidence: HIGH
- Priority: P1
- Agent: asm-review-performance; chair corroborated
- Class: feature
- File: src/webview/imagePasteBridge.ts:129
- Title: Post-normalization captured images bypass the payload cap and are decoded before rejection
- Evidence: `TerminalCaptureOwnership` checks only the source `File.size`. `forwardImagePaste` then calls `ensurePngBlob`, but never checks the normalized PNG size before `blobToBase64` and `postPreparation`. On the host, `handlePasteClipboardImage` calls `Buffer.from(trimmed, "base64")` before checking decoded length. The chair's production-helper probe supplied a one-byte admitted JPEG and a canvas result of 20,971,521 bytes; `forwardImagePaste` returned true and transmitted 27,962,028 base64 characters, which decode to 20,971,521 bytes. The host would allocate that payload before rejecting it.
- Impact: A source JPEG/GIF/WebP below the advertised cap can expand past 20 MiB during required PNG normalization, consume large browser and extension-host allocations, then silently fail after the original image was already added to the preview cache. Larger expansion can exhaust the webview or extension host; ordinary over-cap expansion breaks the primary paste flow with a misleading cached preview.
- Reach: 1. A user pastes a non-PNG image whose source blob is at most 20 MiB. 2. Admission succeeds and the original image is cached. 3. PNG normalization expands it beyond 20 MiB. 4. The bridge base64-encodes and transmits the expanded bytes because there is no post-normalization bound. 5. The host allocates the entire decoded Buffer before its size check and returns a miss. 6. The terminal receives no paste trigger while the UI retains the preview; sufficiently large expansion can instead exhaust either process.
- Adjudicated-by: chair
- Adjudication: Independently reproduced transmission through the production helper with an under-cap source and over-cap normalized result. This is a primary-flow failure and defeats the intended payload bound before both expensive copies.
- Witness: chair inline read-only Bun probes produced `{"inputBytes":1,"outputBytes":20971521,"exceedsCap":true}` and `{"posted":true,"sourceBytes":1,"encodedChars":27962028,"decodedBytes":20971521}`.
- SuggestedFix: Recheck `png.size` after normalization and before base64/cache settlement, and reject by encoded-length arithmetic before `Buffer.from` on the host. If canvas pixel memory is part of the bound, add a dimension/pixel guard before allocating the normalization canvas.
- Status: accepted
- Triage: Accept — reject normalized blobs above 20 MiB before base64 or preparation, and reject impossible/over-cap encoded lengths before host decode. Preserve the existing byte contract; canvas pixel-memory policy is not expanded without a separately approved numeric contract.
- Provenance: pre-existing; gating because the changed grant-before-payload path now claims bounded admitted payload work while preserving this bypass.

### F008
- Severity: WARN
- Confidence: MEDIUM
- Priority: P2
- Agent: asm-review-performance; chair corroborated
- Class: feature
- File: src/webview/input/ClipboardImageRequestCoordinator.ts:375
- Title: Settled client leases leave asynchronous browser work untracked
- Evidence: `postSettlement` posts drop and immediately deletes the coordinator entry, but the `onGrant` Promise started by `handleGrant` is not retained, canceled, or joined. `navigator.clipboard.read`, `ClipboardItem.getType`, `createImageBitmap`, `OffscreenCanvas.convertToBlob`, and `Blob.arrayBuffer` receive no cancellation. The chair started 1,000 granted callbacks awaiting a non-settling Promise, abandoned every lease, and observed 1,000 drop acknowledgments with zero tracked entries while all 1,000 callbacks remained pending.
- Impact: Repeated paste shortcuts can release successive host leases while prior browser reads or normalization work still consumes browser resources. Token checks prevent stale cache or payload effects, but they do not cap physical client work, so a suspended permission/read/canvas path can accumulate and degrade or reload the webview.
- Reach: none — structural detachment is proved, but this review did not reproduce a real browser Clipboard/canvas operation that remains pending long enough to break the primary flow; D8 already permits one read-only probe to finish after authority is cleared.
- Adjudicated-by: chair
- Adjudication: Retained as a warning, not a FIFO blocker: correlated currentness closes stale effects, while the remaining risk is repeated browser resource accumulation beyond the host's logical entry count.
- Witness: chair inline read-only Bun probe produced `{"startedPendingCallbacks":1000,"dropAcknowledgments":1000,"trackedEntries":0}`.
- SuggestedFix: Keep a bounded registry of physically in-flight client work and cancel, coalesce, or refuse additional work at that bound; if safe joining would alter the approved liveness tradeoff, return it to planning rather than silently accumulating detached operations.
- Status: audit-backlog
- Triage: Defer — no primary-flow Reach was reproduced and token currentness prevents stale effects. Owner: webview clipboard lifecycle. Reactivate when a real Clipboard/canvas operation remains pending through repeated leases, or when client work scheduling/cancellation is revised.
- Provenance: same-change
