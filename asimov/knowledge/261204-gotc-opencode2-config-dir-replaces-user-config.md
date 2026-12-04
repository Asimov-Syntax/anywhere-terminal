---
kind: gotcha
consumer: plan
date: 2026-12-04
provenance: agent-observed
status: active
evidence: adapt-opencode-launch-to-v2
anchor: src/agentHooks/opencodeConfigDir.ts#openCodeTerminalEnvironment
description: Before setting OPENCODE_CONFIG_DIR for any terminal or launch — OpenCode 2.x treats it as a REPLACEMENT for ~/.config/opencode, while 1.x treated it as one more directory
---

**Evidence** — OpenCode 2.x (`a0a2acde0`, 2.4.4 line) builds its global layer as `config: process.env.OPENCODE_CONFIG_DIR ?? Path.config` (`packages/util/src/global.ts`), and `packages/core/src/config/discovery.ts` reads that one directory as the global config. 1.x (measured on 1.18, `config/paths.ts`) returned the global dir AND this one. Re-verify by reading those files in `~/Projects/ai-oss/repos/opencode` at the installed version.

**Surprise** — Our identity-reporting design (agent-session-hook-identity D2) relied on the additive 1.x behaviour. On 2.x the same env var silently hides the user's providers, agents, MCP servers and plugins in every terminal that carries it, and nothing reports an error.

**Action** — When planning anything that hands OpenCode a configuration or plugin, check the installed generation first (`src/opencode/generation.ts`). Never set `OPENCODE_CONFIG_DIR` for 2.x. Deliver plugins another way: orca's per-pane TUI plugin copy is the reference (`repos/orca` status-hooks, see docs/research/20261204-opencode-v2-terminal-integration.md).
