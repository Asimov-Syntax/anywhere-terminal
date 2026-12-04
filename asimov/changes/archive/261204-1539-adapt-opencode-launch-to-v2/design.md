# Design: adapt-opencode-launch-to-v2

Evidence: [docs/research/20261204-opencode-v2-terminal-integration.md](../../../docs/research/20261204-opencode-v2-terminal-integration.md) (orca `753a25b9f2`, t3code `9168ca73d`, opencode `a0a2acde0`; V1 = `f4e363c82` v1.19.6).

## Decisions

### D1: One cached OpenCode generation probe

#### Contract

A single host-side probe answers `"v1" | "v2" | "unknown"` for the `opencode` executable as resolved by the extension host (the same name lookup a vault launch uses to spawn it).

- It runs `opencode --version` with a bounded timeout (5 s) and reads the first `v?<major>.<minor>.<patch>` in stdout+stderr: major ≥ 2 → `"v2"`, major 1 → `"v1"`, otherwise or on any failure → `"unknown"`.
- A successful classification is cached for 60 s. Failures are not cached, and a completed failed or unclassifiable probe makes `"unknown"` the current verdict for both `probe()` and `latest()`. An expired verdict is never served after a refresh fails.
- Concurrent callers share one in-flight probe.
- Consumers treat `"unknown"` exactly as `"v1"`.
- It exposes an async `probe()` and a synchronous `latest()` that returns the last cached verdict (or `"unknown"`) and starts a refresh when the cache is stale.

#### Rationale

Recorded outputs: `1.19.6` (local V1), `1.18.32` and `opencode v2.0.18` (t3code `versionProbe.test.ts:31-40`). Both orca and t3code fall back to V1 when the version is unknown. That keeps today's behaviour for every user who hasn't upgraded. `resolveAgentExecutable` already runs `opencode --version` but drops the output (`src/cursor/CursorExecutableResolver.ts:74-110`). The probe reuses its `ExecutableProbeDeps` shape so tests inject output without spawning. The 60 s TTL follows orca (`opencode-cli-version.ts`). It bounds how long a mid-window upgrade goes unnoticed without spawning a process per terminal.

### D2: V2 launch forms are registry data selected by generation

#### Contract

The OpenCode registry definition carries V2 command forms alongside the V1 forms:

- resume `opencode --session {{sessionId}}`
- continue `opencode --prompt <prompt>`
- start: unchanged

Every entry point that builds an OpenCode resume or continue command awaits D1 (bounded by its 5 s timeout; a fresh cached verdict answers at once) and picks the forms for that generation: resume, continue and `buildResumeCommandString`. Fresh start is the same on both generations and is not probed. Other agents never trigger the probe.

#### Rationale

The V2 root command accepts only `dir, -c, -s, -p, --auto, --standalone, --server` and rejects unknown flags (`opencode:packages/cli/src/commands/commands.ts:72-91`). Gate 1 chose to drop the flags. The V2 session row stores its own `model`/`agent` (`core/src/session/sql.ts`), so a resume keeps them. Continue starts with the user's default model. Keeping the forms in the registry keeps the launch builder agent-agnostic.

### D3: The hook environment omits the config directory on V2

#### Contract

The OpenCode environment contribution is computed per terminal. It is empty whenever D1's `latest()` returns `"v2"`. Otherwise it is the existing V1 contribution (`OPENCODE_CONFIG_DIR` → our plugin directory), with every existing preservation rule kept. Hook install starts `probe()` without awaiting it, so activation never waits on it. Until that probe settles, `latest()` returns `"unknown"` and new terminals get the V1 contribution. Nothing is written to or removed from our plugin directory because of the generation.

#### Rationale

V2 resolves the global config dir as `OPENCODE_CONFIG_DIR ?? ~/.config/opencode` (`opencode:packages/util/src/global.ts` layer). Setting it would hide the user's configuration. Our V1 plugin has no default export and fails V2's module schema anyway (`core/src/plugin/module.ts:81-94`). V2 identity is deferred (Gate 1), so the terminal resolves identity without a report, as it already does when the user selected their own directory (specs/agent-hook-identity). `withHookEnvironment` already reads `fixed()` per terminal (`src/agentHooks/hookEnvironment.ts:27-45`). D1's `latest()` is synchronous, so spawn never waits.

## Risk Map

| Component | Risk | Mitigation |
|---|---|---|
| Probe vs user shell PATH | The extension host may not find an `opencode` that the user's rc file adds (e.g. `~/.opencode/bin`). The probe then says unknown → V1 env, and V2 would still hide config | Same lookup the launch uses, so launches stay consistent. Residual recorded in Notes; the V2-identity follow-up must deliver the plugin without `OPENCODE_CONFIG_DIR` |
| Upgrade inside an open terminal | A shell started on V1 keeps `OPENCODE_CONFIG_DIR` after `opencode upgrade --major` | Reopening the terminal clears it. Can't be fixed by a spawn-time env; noted for the follow-up |
| Stale verdict | The first terminal after an upgrade can still get the V1 contribution until the TTL refresh lands | 60 s TTL, refresh on read (D1) |
| Probe cost | One `opencode --version` per 60 s at most, off the spawn path | In-flight sharing + cache (D1) |
