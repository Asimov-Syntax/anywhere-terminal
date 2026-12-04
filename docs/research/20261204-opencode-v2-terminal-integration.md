---
topic: OpenCode V2 support in a terminal extension (per-pane identity plugin, launch argv, version probe, session store)
created-by: anywhere-terminal OpenCode V2 support planning (librarian request)
date: 2026-12-04
verified: 2026-12-04
libraries: [opencode@a0a2acde0 (dev, V2), opencode@f4e363c82 (v1.19.6), stablyai/orca@753a25b9f2, pingdotgg/t3code@9168ca73d]
used-by: [(pending)]
---

# Research: OpenCode V2 terminal integration (Orca / t3code reference)

Pins (local clones under `~/Projects/ai-oss/repos/`):
- orca `753a25b9f2` (2026-11-20), t3code `9168ca73d` (2026-11-20), opencode `a0a2acde0` (dev).
- All cites are `repo:path:line` at those commits. "Caller-verified" = facts given in the request, not re-read here.

## Answers

### Q1. Per-pane identity on V2 despite the shared background server

**Orca does NOT force `--standalone` on every pane.** Identity comes from a **TUI-side plugin** that runs inside each pane's own `opencode` TUI process (which has that pane's env), not from the server plugin.

```
pane PTY env (ORCA_PANE_KEY, ORCA_AGENT_HOOK_ENDPOINT, OPENCODE_CONFIG_DIR=overlay)
  └─ opencode TUI process ──loads── <configDir>/plugins/<id>-tui/tui.js   (TUI ctx: ui.router, data.*)
        │  reads current route sessionID, data.session.root/status        → POST {paneKey, sessionID} to Orca
        └─ attaches to shared "opencode serve" (env of FIRST launcher)
              └─ loads <configDir>/plugins/<id>.js  (server ctx) → stands down if the TUI copy exists
```

- Server-side setup stands down when running under `serve` and the TUI copy exists: "Serve-process environment names only its starter pane; each TUI must report its own pane." `orca:src/main/opencode2/status-plugin-setup-source.ts:61-71`, used at `:84`.
- TUI context detection + per-pane gating: `isOpenCode2TuiContext` = `ctx.ui.router.current` and `ctx.data.listen` are functions (`orca:src/main/opencode2/status-plugin-tui-source.ts:12-14`); bails if `process.env.ORCA_PANE_KEY` is missing (`:34`); session id = `ctx.ui.router.current()` when `route.type === "session"`, normalised to root via `ctx.data.session.root()` (`:52-58`); state derived from `data.session.status/family/permission.list/form.list` on `ctx.data.listen` + a 100 ms tick (`:6, 254-275`).
- POST carries pane identity from the plugin process env (`ORCA_PANE_KEY`, `ORCA_AGENT_LAUNCH_TOKEN`, `ORCA_TAB_ID`) — `orca:src/main/opencode/status-hooks/plugin-source/status-plugin-post-source.ts:6-24`. Endpoint port/token are re-read from a file named by `ORCA_AGENT_HOOK_ENDPOINT` so restarts don't strand stale coords (`status-plugin-endpoint-source.ts:10-58`).
- TUI copy install location: `plugins/<pluginFile-without-.js>-tui/tui.js` (`orca:src/shared/agent-launch/plugins/opencode/opencode-tui-plugin-install.ts:17-19, 36-43`); comment: "OpenCode 2 loads plugins-subdirectory TUI entrypoints; v1 requires explicit config registration" (`:16`).
- Confirmed in opencode: TUI discovers plugins from its **own** process's config dirs: `localPluginDirectories(process.cwd(), global.config)` (`opencode:packages/tui/src/app.tsx:235`) → `discoverPluginTargets(props.directories)` (`packages/tui/src/plugin/context.tsx:290-300`); dir names `["plugin","plugins"]`, directories accepted as plugin targets (`packages/core/src/plugin/source-directory.ts:7, 25`); directory entrypoint `tui` resolved by `Host.resolve(target).tui` (`packages/plugin/src/host.ts:56-59`, `tui/src/plugin/context.tsx:670`). TUI ctx API: `router.current(): Route`, `data.session.root(sessionID)` (`packages/plugin/src/tui/context.ts:70-73, 501-504`). `global.config` honouring `OPENCODE_CONFIG_DIR` is caller-verified (util/global.ts).
- `--standalone` is inserted only in two narrow cases, both **only for Orca-launched fresh commands** (`prepareOpenCodePtyLaunch` returns early for `connectionId` or non-fresh launches, `orca:src/main/opencode/opencode-pty-launch.ts:64-66`; V2 branch `:141-157`):
  1. Managed data accounts: another data dir's live `service.json` pid would block the one fixed port → `needsOpenCodePrivateServer` (`orca:src/main/opencode/opencode-private-server.ts:44-74`), returns false when no managed accounts exist (`:48-50`).
  2. Root `--model` rewrite (V2 has no root `--model`): the private server must read the launch's `OPENCODE_CONFIG_CONTENT` (`orca:src/main/opencode/model-launch/opencode-root-model-overlay.ts:19, 113-116`).
  - Insertion: tokenises the command; no-op if `--standalone`/`--server` already present, executable isn't `opencode2?(.exe|.cmd)`, or the next token is a positional subcommand ("OpenCode rejects `opencode --standalone session ...`"); inserts after the executable (or after `run`) — `opencode-private-server.ts:77-96`. The model rewrite only touches commands in Orca's own quoted emission shape; "Anything else stays exactly as typed" (`opencode-root-model-overlay.ts:26-30, 58-70`).
  - Commands the user types in a plain shell are never rewritten; they only get the env/plugin overlay if an OpenCode CLI is on PATH (`orca:src/shared/agent-launch/startup/opencode-launch-command.ts:52-56`).
- **Session binder / client sweep are V1-only**: "Bind shared OpenCode 1 serve/attach sessions to panes" (`orca:src/main/opencode/session-correlation/opencode-session-binder.ts:22`); client sweep = `ps` argv/start-time table (`opencode-client-sweep.ts:9-20`).

### Q2. Plugin delivery V1 vs V2; preserving the user's config dir

- **Delivery is file-based, not `OPENCODE_CONFIG_CONTENT` "plugin" entries.** Orca writes `plugins/orca-opencode-status.js` (+ `-tui/tui.js`) and, for the opencode2 agent, `plugins/orca-opencode2-status.js` (`orca:src/main/opencode/status-hooks/hook-service.ts:318-325`, writer `opencode-plugin-config-writer.ts:24-44`). `OPENCODE_CONFIG_CONTENT` is used only for model (`opencode-root-model-launch.ts:43-56`) and ACP instructions/skills (`src/main/acp/launch/acp-instructions.ts:86`, `acp-skill-roots.ts:78-83`).
- Two modes in `buildPtyEnv` (`hook-service.ts:119-159`):
  - **No explicit user `OPENCODE_CONFIG_DIR`**: write the plugin **canonically into the user's default config dir** (`resolveOpenCodeConfigDirectory()`, i.e. `~/.config/opencode`) and set no env (`:130-137`). The file itself gates by env (`ORCA_PANE_KEY`, `ORCA_OPENCODE_AGENT`) so it is inert outside Orca panes (`status-plugin-tui-source.ts:34-35`, `status-plugin-factory-source.ts:18`).
  - **User already set `OPENCODE_CONFIG_DIR`**: build a per-source **overlay** `<userData>/opencode[2]-config-overlays/<hash>/`, mirror the user's dir into it (top-level entries linked; `plugins/` kept as a real dir with each user plugin linked individually, skipping Orca's own names), write Orca's plugin into it, and set `OPENCODE_CONFIG_DIR=<overlay>` (`hook-service.ts:138-155, 228-286`). The manifest `.orca-opencode-overlay-manifest.json` records `topLevelEntries`, `pluginEntries`, `sourceConfigDir` so the next refresh removes only previously mirrored entries (`opencode-overlay-manifest.ts:5-10, 49-62`). Env also carries `ORCA_OPENCODE_CONFIG_DIR`/`ORCA_OPENCODE_SOURCE_CONFIG_DIR` so shell rc files re-exporting the default can be undone (`src/main/ipc/pty/host-env/opencode-config.ts:92-100`).
- Same mechanism for V1 and V2 (one service per agent variant); difference is only the plugin file content and the TUI copy.
- **"legacy-shared-config-dir"**: the retired pre-1.4.209 Orca design where every pane got `OPENCODE_CONFIG_DIR=<userData>/opencode[2]-hooks/shared` (`legacy-shared-config-dir.ts:3-12`). Orca now strips that value from env (`opencode-config.ts:26-36`, `legacy-shared-config-dir.ts:39-48`) but still refreshes the plugin there because "Pre-1.4.209 shells and background services may still load this inherited directory", and adds the TUI copy so old shared-dir services "find the TUI copy or they report under the starter pane" (`hook-service.ts:161-187`).
- Implication for us: our current `OPENCODE_CONFIG_DIR=<our dir>` **replaces** the user's global config on V2 (caller-verified) — Orca's answer is either the in-place canonical install or the mirror overlay.

### Q3. Plugin module shape; V2 events; env

One generated file serves V1 and V2 (`status-plugin-module-source.ts:11-25`). Tail of the generated source (`status-plugin-factory-source.ts:17, 254-260`):

```js
export const OrcaOpenCodeStatusPlugin = async (_ctx) => { /* V1 hooks: { event, dispose } */ };
// ...setupOpenCode2Status / setupOpenCode2Tui sources...
export default process.env.ORCA_OPENCODE_PLUGIN_API === "v1" ? OrcaOpenCodeStatusPlugin : {
  id: "orca-opencode-status",          // or "orca-opencode2-status"
  server: OrcaOpenCodeStatusPlugin,
  setup: setupOpenCode2Status,         // only in the opencode2-capable variant (emitNextEvents)
};
```

- `ORCA_OPENCODE_PLUGIN_API` (`v1`/`v2`) is set per launch from the version probe (`opencode-pty-launch.ts:78-85`); unknown → unset → object form.
- Distinct ids per variant because "duplicate plugin IDs would disable one" (`status-plugin-factory-source.ts:12-13`).
- For V1's TUI loader the TUI copy strips `server` ("The 1.x TUI loader rejects a default object that also exposes server()") (`opencode-tui-plugin-install.ts:44-49`).
- V2 server setup uses `ctx.session.hook("prompt", …)` and `for await (input of ctx.event.subscribe({signal}))`, events shaped `{type, data}` (`status-plugin-setup-source.ts:82-101`). Translation (`:23-58`):
  - `session.created`: payload is **flat** in `data`: `{ info: { ...data, id: data.sessionID } }`; parent = `data.parentID` (root check `!info.parentID`, `status-plugin-factory-source.ts:87-90`; TUI: `properties.parentID`, `status-plugin-tui-source.ts:205-207`).
  - `session.execution.started` → busy; `.succeeded/.failed/.interrupted` → idle; `permission.asked` (`action`,`resources`); `form.created/replied/cancelled` → question.*; `session.text.{started,delta,ended}` → `session.next.text.*`.
  - Server-ctx child check: `ctx.session.get()` returns a bare record; wrapped as `{data}` for shared lineage code (`status-plugin-setup-source.ts:86-87`).
  - TUI ctx events arrive via `ctx.data.listen(({details}) => …)` with `details.type`/`details.data` (`status-plugin-tui-source.ts:180-182, 254-257`).
- Env: a V2 plugin reads `process.env` of **the process that loaded it**. Server plugin = env of whoever started the shared server (not per-pane); TUI plugin = that pane's env. Orca relies on exactly this split (`status-plugin-setup-source.ts:61`, `status-plugin-post-source.ts:4`). No per-session/per-client env API was found (inference from Orca's design; not exhaustively searched in opencode).

### Q4. Version detection

Orca (`orca:src/shared/agent-launch/startup/opencode-cli-version.ts:21-45`, `src/main/opencode/model-launch/opencode-cli-version.ts:21-87`, `opencode-launch-capabilities.ts:15-100`):
- Regex on trimmed stdout: `^(?:opencode\s+)?v?(\d+\.\d+\.\d+(?:-pre)?(?:+build)?)$` → accepts `1.18.32` and `opencode v2.0.18`; major 1→`v1`, 2→`v2`, else `unknown`.
- Executable = first token of the launch command (only when agent is opencode/opencode2 or binary name matches), resolved on the launch env's PATH + cwd; run `<abs> --version` with PATH prefixed by the executable's dir, timeout 5 s, 4 KiB output cap; non-zero/timeout → null.
- Cache: in-memory, keyed by sha256 of (host, path, cwd, env minus pane-identity keys), TTL 60 s, max 128 entries.
- Probed on every fresh Orca launch (`opencode-pty-launch.ts:74-77`).
- Unknown: `prepareOpenCodePtyLaunch` returns env/command unchanged and `ORCA_OPENCODE_PLUGIN_API` unset (`opencode-pty-launch.ts:78-80`) → plugin default export is the object form (works on V2 `setup`, and V1's loader is given `server`… V1 behaviour with the object form is not verified here). Model/prompt features gate on verified versions (`opencode-model-version-policy.ts:4-30`: config-overlay model ≥2.0.14; native `--prompt` reliable ≥2.0.19).

t3code (`t3code:packages/provider-opencode/src/server/versionProbe.ts`):
- `parseGenericCliVersion`: `/\bv?(\d+\.\d+\.\d+)\b/` anywhere in output (`packages/provider-core/src/server/snapshotProbe.ts:191-195`); major ≥2 → `v2` (`versionProbe.ts:31-35`).
- `opencode --version` via configured `binaryPath` (home-expanded), timeout 10 s ("wrapped installs can take several seconds to start cold"), overridable (`:20-21, 59-93`). With a configured server URL it probes `/api/info` then `/global/health` instead (`:96-168`).
- Cache: capacity 1; **V2 success cached forever, V1/failure TTL 0** ("1.x can be upgraded in place… 2.x converts the shared database, so going back is unsupported") (`:186-201`).
- Unknown: probe fails with an error (`:87-92`); `byOpenCodeRuntime` falls back to the **V1 path** on failure (`driver.ts:143-151`).

### Q5. Resume/continue argv, -m/--agent, pre-assigned ids

- Resume argv: `opencode --session <id>` / `opencode2 --session <id>`, "the launch command owns standalone/shared mode" (`orca:src/shared/agent-launch/startup/agent-resume-argv.ts:41-45`). `agent-resume-argv-drop.ts:35-54` only strips a trailing resume suffix to start fresh when account ownership is unverifiable; it does not touch -m/--agent.
- `-m/--model` on V2 root: moved into `OPENCODE_CONFIG_CONTENT` as `{...existing, model, agents: {<primaryAgent>: {...,model}}}` and the flag removed, with `--standalone` added so a fresh private server reads it (`opencode-root-model-overlay.ts:26-121`, `opencode-launch-model-config.ts:7-37`, `opencode-root-model-launch.ts:9-56`). Primary agent comes from a probe (`probeOpenCodeLaunchModelContext`); only when other root options are "probe-neutral" (`--auto`, `--standalone`, `--prompt`) (`opencode-root-model-overlay.ts:14-15, 98-105`). Gated to ≥2.0.14 (+prompt policy) (`opencode-model-version-policy.ts:24-30`). Rewrite refuses if `--server` is present ("Another server never reads this launch's config") (`:81-84`). Picker path does the same with `agentArgs: '--standalone'` and refuses when other agentArgs exist (`opencode-model-startup-plan.ts:100-130`).
- `--agent`: no handling found. The rewrite treats `--agent` as a flag and its value as a positional → returns null → command left as typed (`opencode-root-model-overlay.ts:75-80`). I.e. Orca neither emits nor translates `--agent` for V2 (search: no `'--agent'` literal in `src/main/opencode` or `src/shared/agent-launch`).
- `--prompt` on 2.0.12–2.0.18 is dropped upstream (fixed 2.0.19); Orca strips it and delivers the prompt via a startup-prompt plugin instead (`opencode-cli-version.ts:3-12`, `opencode-pty-launch.ts:86-140`).
- Pre-assigned ids: **none found** (no `ses_` literals in orca `src/main/opencode`, `src/shared/agent-launch`). Identity comes from the plugin POST. V2 `-s` does create-if-missing (`opencode:packages/cli/src/commands/commands.ts:86-90`), but neither reference uses it to pre-assign (unverified whether V2 validates the id format).

### Q6. Reading the V2 session store

Orca (direct read-only SQLite on `opencode.db`):
- Tables read: `session_v2` + `session_message` only; **`session_part` is not read**. Message JSON is decoded from `session_message.data`: `content[]` (or `text`), user `files[]` → file parts (`uri` or data URL), tool items `{type:"tool", name, state.input, state.content[]}` mapped to v1-ish `{tool: name, state.output}`; roles from `session_message.type` ∈ user/assistant/system/idle (idle→system; `outcome:"interrupted"` → "Conversation interrupted"; `error.message` → text) (`orca:src/main/native-chat/transcript-history/opencode/transcript-opencode2-sqlite.ts:22-31, 65-183, 197-199`). Vault previews: `decodeOpenCode2Message` maps tool → `tool_use` + `tool_result` (`src/main/ai-vault/scanners/opencode2/session-scanner-opencode2-message.ts:30-54`).
- Session metadata: `title` nullable (normalised `?? ''`), `model` as bare id **or** JSON `{id|modelID}`, tokens from `tokens_*` columns; every column guarded by `columnExists` (`session-scanner-opencode2-sqlite.ts:79-143, 249-254`). List: `parent_id IS NULL AND time_archived IS NULL` (`session-scanner-opencode2-sqlite-list.ts:37-52`).
- **V1 leftovers**: listing is a **union by agent** — V1 rows listed as `opencode` from `session`, V2 rows as `opencode2` from `session_v2`, same DB ("Current releases share opencode.db with v1; the worker checks for v2 tables") (`src/main/ai-vault/scanners/opencode/session-scanner-opencode-sources.ts:30-45`); no cross-table dedupe found. Per-session reads **prefer V2**: `readOpenCode2TranscriptSignal/Page` first, fall back to V1 `session/message/part` only if the id isn't in `session_v2` (`transcript-opencode-sqlite-query.ts:61-67, 124-130`).
- **Schema drift warning**: opencode at `a0a2acde0` has a `session_part` table (`message_id, session_id, ordinal, type, call_id, data`) added by migration `20261029002625_session_part` (`opencode:packages/core/src/database/migration/20261029002625_session_part.ts`). Orca's reader assumes parts are inline in `session_message.data`; whether newer V2 releases move content out of `data` into `session_part` was **not verified**.
- V2 one-time migration (`opencode:packages/core/src/database/v1-migration.bun.ts`): `INSERT OR IGNORE INTO session_v2` with the **same session id**, skip when `EXISTS (SELECT 1 FROM session_v2 WHERE session_v2.id = session.id)` (`:611, 674, 885`); message ids preserved (`id: item.row.id`, `:311-360`). No `DELETE FROM session`/`DROP` found in the file → V1 rows remain. So the same id can exist in both `session` and `session_v2`; Orca's per-id V2-first read handles that, its list does not dedupe across agents.

t3code (`usage.ts`, usage/cost only — not transcripts):
- Detects tables via `sqlite_master`; reads **both** `message` (V1) and `session_message` (V2, `type IN ('assistant','compaction')`) and projects `tokens/cost/model/modelID/providerID/time/id/sessionID` via `json_object` (`t3code:packages/provider-opencode/src/server/usage.ts:201-206, 269-335`). Dedupe is for **V2 forks** (resolve copy to `(original session, seq)` via `session_v2.fork_session_id`/`fork_boundary`) (`:211-267, 358-364`); no V1↔V2 migration dedupe found in the reviewed range (gap: migrated V1 messages may be counted in both tables unless handled elsewhere — unverified).

Titles/rename on V2: no writer found. Orca only reads `session_v2.title`; t3code's `title` hits in `v2/adapter.ts` are thread/tool titles, not DB writes (grep only, not exhaustive).

## Recommended Approach (for anywhere-terminal)

1. **Ship one plugin file with a dual default export**: `export default process.env.ANYWHERE_TERMINAL_OPENCODE_API === "v1" ? serverFn : { id, server: serverFn, setup }` and also install a **TUI copy** at `plugins/anywhere-terminal-identity-tui/tui.js` whose `setup(ctx)` detects the TUI ctx (`ctx.ui.router.current`, `ctx.data.listen`), reads `ctx.ui.router.current().sessionID` → `ctx.data.session.root()` and POSTs to `ANYWHERE_TERMINAL_AGENT_HOOK_URL` from the TUI's env. This gives correct per-pane identity on the shared server without `--standalone`. Make the server-side `setup` a no-op under `serve` when the TUI copy exists (Orca's rule), since the server's env belongs to the first launcher.
2. **Stop replacing the user's config dir on V2.** Either install canonically into the resolved default config dir (gated by our env var so it's inert elsewhere) or adopt Orca's mirror overlay + manifest when the user already set `OPENCODE_CONFIG_DIR`. Note our dir name `plugin/` is fine (V2 accepts `plugin` and `plugins`).
3. **Probe the major** with Orca's anchored regex (handles `opencode v2.0.18`), 5–10 s timeout, short TTL cache keyed by resolved path; on unknown, keep current V1 templates and the object-form export.
4. **Vault templates on V2**: drop `-m`/`--agent` from the root command. For model, put `{"model": m}` (merged into any existing `OPENCODE_CONFIG_CONTENT`) in the env **and** add `--standalone`, otherwise an already-running shared server ignores it. No reference handles `--agent` on V2; treat it as unsupported (or config `default_agent` — unverified). Continue via `--session <id>`; `--prompt` is unreliable before 2.0.19.
5. **History**: read `session_v2`/`session_message` with `columnExists` guards; prefer V2 per id and dedupe list results by session id across V1/V2 (Orca does not; migration keeps ids). Re-check `session_part` against the installed V2 version before relying on inline `data.content`.

Tradeoffs: the TUI-plugin route depends on the V2 TUI plugin API (`@opencode/plugin/tui`) which is new and churning (Orca carries legacy-TUI shims); `--standalone` everywhere is simpler but costs a server per pane and breaks the "attach to running server" UX.

## Confidence

**High** for Orca mechanisms (Q1–Q5), read directly from source at the pinned commit. **Medium** for opencode confirmations (TUI plugin discovery and migration semantics read from source; `Global.Path.config` ← `OPENCODE_CONFIG_DIR` caller-verified). **Low/unverified**: V1 loader behaviour when given the object-form default export with an unknown version; whether `session_part` replaces inline message content in current V2 releases; V2 handling of `--agent`; whether t3code dedupes migrated V1 usage rows; whether V2 validates `--session` id format. Searches for title writers and pre-assigned ids were grep-based, not exhaustive.
