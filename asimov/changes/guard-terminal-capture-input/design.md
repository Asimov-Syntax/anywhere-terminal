# Design: guard-terminal-capture-input

## Decisions

### D1: One ordered document-capture ownership policy

#### Contract

Every document-capture path that can emit terminal-directed shortcut or clipboard-image traffic SHALL consult one shared ownership policy before target resolution or side effects. Precedence is: an active semantic modal denies globally; otherwise xterm ancestry allows; otherwise a text-editable owner denies; all other non-editable webview surfaces preserve existing global terminal shortcuts.

An active semantic modal is a connected `role="dialog"` element with `aria-modal="true"` that is not itself, or inside an ancestor, marked `hidden` or `aria-hidden="true"`. Text-editable owners include text-entry `input` types, `textarea`, `select`, active `contenteditable`, and ARIA `textbox`, `searchbox`, `combobox`, or `spinbutton` widgets.

Raw and paste-shortcut keydowns SHALL use this order: classify the supported shortcut without DOM, composition, routing, or effects; evaluate ownership; consume modal-denied xterm origins with `preventDefault()` and `stopPropagation()`; return non-consuming for other denials; apply composition suppression; then resolve the captured pane and perform allowed effects. The paste-shortcut composition gate SHALL suppress only delayed clipboard-image probe setup and SHALL leave native paste unconsumed. Every paste event SHALL preserve the same ownership result: modal-denied xterm origins are consumed before `clipboardData` inspection, while no-modal, modal-internal, and external-editable paste remain unchanged. `stopPropagation()` SHALL preserve later listeners on the same document node while preventing delivery to xterm's target-local handlers; `stopImmediatePropagation()` is forbidden.

#### Rationale

A modal must retain ownership even if focus escapes its trap. Without an active modal, xterm's helper input must win before generic text-editable detection because that helper is itself a textarea. Search and rename handlers cannot protect themselves after the earlier document capture phase. Review round 1 F001 established that a non-consuming modal return still reaches the production xterm handler and can emit Ctrl+U to the wrong terminal; round 2 reproduced the same mechanism when a multi-format image paste reached xterm's text paste listener. Explicitly placing modal consumption before composition prevents stale composition state from reopening keydown paths, while the selected post-ownership composition gate avoids unnecessary image probing without stealing native paste. Escape and Tab remain on their existing modal path because they are not owned shortcut shapes.

### D2: Every clipboard-image ingress shares initial denial and a correlated live veto

#### Contract

The raw shortcut keydown, paste-shortcut probe keydown, and image-bearing paste ingress SHALL consume the same initial ownership result. Initial denial SHALL occur before terminal target resolution, clipboard API or `clipboardData` inspection, timer creation, image-cache mutation, `preventDefault`, or `postMessage`.

A permitted operation that crosses a timer or webview await boundary SHALL re-evaluate active semantic modal state before clipboard access and after each asynchronous return before cache mutation or messaging. Host-bound clipboard preparation SHALL use the correlated two-phase contract owned by prerequisite `correlate-clipboard-image-commit`; the matching result is consumed and revalidated before returned cache or terminal commit. A newly observed modal vetoes all remaining effects. Non-modal event-origin ownership remains the ingress decision; this continuation rule does not retarget an accepted event when focus later moves.

#### Rationale

Current clipboard-image handling has three document ingress sites, delayed probes and asynchronous forwarding. Review round 1 F002 proved that a final pre-`postMessage` check cannot govern host work after IPC. The prerequisite restores a webview-owned linearized commit point after host preparation without making this change own host protocol state. The user selected that linearized guarantee over a stricter physical host-write veto.

### D3: Existing terminal target selection remains authoritative

#### Contract

When ownership permits terminal capture, the existing `getActivePaneId` function reference SHALL supply the captured terminal/session id directly to the adapter. Root-tab fallback, split-pane selection, focus changes after ingress, generic `input` routing, and stale-session no-op behavior remain unchanged. The adapter wiring SHALL NOT reproduce the resolver expression.

#### Rationale

The defect is ownership before routing, not routing identity. Reusing the existing resolver prevents the duplicate expression identified by review F004 from drifting toward root-tab writes. A behavioral split-pane witness alone cannot distinguish direct reuse from the existing equivalent copy, so the build also needs static source evidence.

### D4: Verification uses both production xterm emission paths

#### Contract

The focused witness SHALL open installed `@xterm/xterm`, attach the production custom key handler and `onData` wiring, and use divergent `root-tab` and `split-pane` ids. Under an active modal it SHALL separately dispatch:

- realistic modifier+Backspace to prove the direct custom-handler Ctrl+U path is unreachable;
- realistic Shift+Enter, or another owned shortcut that installed xterm genuinely emits through `onData`, to prove the xterm-core key path is unreachable;
- a synthetic bubbling `paste` event with structural `clipboardData` carrying image-plus-text, because jsdom has no `ClipboardEvent` constructor, to prove modal denial consumes before inspection and prevents xterm's paste listener from emitting through `onData`.

Each modal xterm case SHALL observe `defaultPrevented === true`, an untouched `clipboardData` getter for image-plus-text and text-only paste, invocation of a later document-capture listener, absence of target-local delivery, and no exact root or pane `input` message. Active-modal paste into an input inside the modal or an external editable non-xterm target SHALL remain unconsumed, continue to its target or bubble listener, leave `clipboardData` untouched, and perform no capture work. With no modal, the same shortcuts retain their split-pane effects; image-plus-text paste is captured as a split-pane `webview-captured` admission without emitting text, while text-only paste with production capture installed remains native and emits exact text through genuine xterm `onData` to the split pane. An active-modal case with application composition state true SHALL remain consumed. A no-modal active-composition paste-shortcut keydown SHALL remain unconsumed, reach a later target/bubble listener, and perform no dedupe reset, target resolution, timer, clipboard read, or adapter message. If jsdom cannot produce genuine installed-xterm `onData`, the task returns to planning for a browser witness rather than accepting an empty spy.

Deferred witnesses SHALL activate a modal inside timer or await windows and before a correlated host result, then observe cancellation at the next required veto point. Sidebar and editor host-result evidence belongs to prerequisite `correlate-clipboard-image-commit`.

#### Rationale

The prior suite opened real xterm DOM but omitted production input wiring, so its modal assertion could not observe F001. The two production emission paths require independent events; one passing probe cannot stand in for the other.

### D5: Raw shortcut recognition precedes modal DOM work

#### Contract

The raw-keydown adapter SHALL resolve its supported action and terminal bytes from event fields before consulting ownership, composition, target resolution, or effects. Unsupported raw keydowns SHALL perform no semantic-modal query, composition getter, pane resolver, or message post. The negative matrix SHALL include ordinary text; Enter, arrows, and Backspace with absent or extra modifiers; and paste shortcuts delegated only to the paste adapter. Modal candidate enumeration SHALL avoid materializing a copied array.

Paste-shortcut recognition SHALL likewise precede ownership and composition checks. After ownership permits, active composition SHALL return before dedupe reset, pane resolution, timer creation, clipboard access or messaging, without calling `preventDefault()` or `stopPropagation()`.

#### Rationale

Review F003 found a document-wide query and allocation on every raw keydown, including ordinary terminal typing. Returning the resolved action rather than a broad boolean avoids a second, drifting copy of shortcut-shape logic.

### D6: Continuity witnesses use production-shaped surface owners

#### Contract

File Tree continuity SHALL use a focusable `role="button"` owner with nested content, and Vault continuity SHALL use a focusable `role="option"` owner with nested content. The existing File Tree search and Vault rename text-entry denial cases SHALL remain.

#### Rationale

Native buttons do not witness the production target shapes. A classifier accidentally restricted to `HTMLButtonElement` would pass the former tests while breaking both real surfaces.

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| Active modal over xterm | Shortcut or paste reaches xterm-local input behind modal | Consume recognized xterm-origin keydown or every xterm paste before target delivery while preserving same-node modal listeners |
| Xterm helper textarea | Generic editable detection blocks terminal shortcuts | Xterm ancestry precedes text-editable detection and uses two production-wired xterm paths |
| Search and rename inputs | Capture emits raw PTY input before local handlers | Deny text-editable owners before target resolution |
| Clipboard-image host return | Host continuation commits after modal ownership | Depend on correlated prepare/result contract and recheck modal at returned linearized commit point |
| File Tree and Vault | Broad focus guard removes intentional shortcuts | Cover production-shaped non-editable owners and shared active-pane routing |
| Raw keyboard hot path | Modal DOM scan adds latency to ordinary typing | Resolve only supported action shapes first; full negative matrix; no candidate-array allocation |
| Split routing | Duplicate lookup sends to root tab | Inject existing function reference; retain behavioral and static witnesses |
| Composition state | Stale flag bypasses modal consumption or active composition starts image probing | Ownership and modal consumption precede composition suppression; permitted paste keydown remains native but starts no probe |

## Obligation Ledger

| ID | Claim | Semantics | Defeater | Witness/check | Disposition |
|---|---|---|---|---|---|
| OBL-1 | Xterm remains terminal-owned without an active modal | Real helper-textarea shortcuts and text-only paste remain native before editable checks | Installed xterm helper is denied or capture consumes native text paste without a modal | X: `src/webview/input/TerminalCaptureOwnership.test.ts` — installed xterm shortcut plus production-capture text-only paste positives | unresolved — shortcut positive passes; text-only paste preservation witness is pending |
| OBL-2 | Editable and modal owners cause no terminal ingress effect | Initial denial precedes effects; modal xterm shortcuts and paste are consumed before target-local handling; non-xterm editable paste remains native; correlated results recheck ownership | A denied event, stale composition bypass, local xterm overlap, overbroad modal paste consumption, or newly modal continuation posts/caches | X: revised ownership suite including modal input/external-editable preservation plus archived child OBL-1 through OBL-4 evidence | unresolved — round-2 modal paste remediation and preservation witnesses are unbuilt |
| OBL-3 | Non-editable surfaces retain global terminal shortcuts | Production-shaped File Tree and Vault owners remain in the allow remainder | A native-button-only classifier denies real role owners | X: focused ownership suite with nested `role="button"` and `role="option"` targets | supported — production-shaped continuity witness passes |
| OBL-4 | Shortcut and clipboard-image ownership cannot drift | All production adapters preserve one initial ownership result; every deferred effect uses its required veto | Any keydown, paste event, host await, legacy reply, or correlated continuation bypasses ownership | X: revised ownership suite plus archived child OBL-1, OBL-2, OBL-3, and OBL-4 evidence | unresolved — round-2 paste-event witness is pending; archived child evidence is approved |
| OBL-5 | Modal consumption blocks every in-scope xterm emission path | Owned xterm shortcut cannot reach direct custom-handler post or xterm-core `onData`; no modal-denied paste reaches xterm's paste listener; same-node modal listener still runs | One path remains unwitnessed, composition bypasses ownership, any paste payload is inspected before denial, or immediate stop suppresses modal arbitration | X: production-wired real-xterm modifier+Backspace, genuine-onData key, image-plus-text and text-only modal paste with later capture spy | unresolved — key paths pass, but round-2 paste-event witnesses are unbuilt |
| OBL-6 | Unsupported raw keys avoid ownership work | Full unsupported shape matrix performs no modal, composition, pane, or post call | Broad classifier accepts common absent/extra-modifier shapes or steals paste shortcuts | X: focused ownership table covering text, Enter, arrows, Backspace, and paste modifier variants | supported — action classifier and negative matrix pass |
| OBL-7 | Capture routing reuses the active split-pane owner | Existing function reference is injected and allowed events target the pane id | Wiring reproduces lookup or receives root id while pane differs | X: focused divergent-id behavior plus static `getActiveTerminalTargetId: getActivePaneId` check | supported — direct function injection and divergent-id witness pass |
| OBL-8 | Composition suppression does not steal native paste | A permitted paste-shortcut keydown under active composition performs no capture probe work and remains unconsumed; modal-denied xterm still consumes first | Composition schedules dedupe/target/timer/clipboard/message work, or suppression prevents native paste | X: focused no-modal active-composition paste-keydown witness plus modal+composition xterm witness | unresolved — user selected the gate, but implementation and witness are pending |
