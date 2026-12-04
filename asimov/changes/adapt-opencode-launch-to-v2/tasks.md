## 1. Generation probe

- [x] 1_1 Classify the installed OpenCode generation — verified: pnpm exec vitest run src/opencode/generation.test.ts && pnpm exec biome check src/opencode exit 0
  - **Deps**: none
  - **Refs**: design.md#d1-one-cached-opencode-generation-probe
  - **Acceptance**:
    - Outcome: Recorded V1/V2 version outputs classify correctly; failures yield unknown and stay uncached.
    - Verify: command pnpm exec vitest run src/opencode/generation.test.ts
  - **Plan**: `src/opencode/` holds the probe and its unit tests.

- [x] 1_2 Classify the OpenCode actually installed on this machine — verified: OPENCODE_REAL_PROBE=1 pnpm exec vitest run src/opencode/generation.installed.test.ts && pnpm exec biome check src/opencode exit 0
  - **Deps**: 1_1
  - **Refs**: design.md#d1-one-cached-opencode-generation-probe
  - **Acceptance**:
    - Outcome: The real installed opencode (1.19.6 here) classifies as v1 through the real probe.
    - Verify: command OPENCODE_REAL_PROBE=1 pnpm exec vitest run src/opencode/generation.installed.test.ts
  - **Plan**: `src/opencode/generation.installed.test.ts` is skipped unless `OPENCODE_REAL_PROBE=1`.

## 2. Vault launch forms

- [x] 2_1 Launch OpenCode 2 sessions with the V2 command forms — verified: pnpm exec vitest run src/vault/LaunchBuilder.opencodeGeneration.test.ts && pnpm run check-types && pnpm exec biome check src/vault src/opencode exit 0
  - **Deps**: 1_1
  - **Refs**: specs/agent-vault-registry/spec.md#opencode-launch-templates, design.md#d2-v2-launch-forms-are-registry-data-selected-by-generation
  - **Acceptance**:
    - Outcome: On v2, resume, continue and copied resume commands omit `-m`/`--agent`.
    - Verify: command pnpm exec vitest run src/vault/LaunchBuilder.opencodeGeneration.test.ts
  - **Plan**: `src/vault/types.ts`, `src/vault/registry.ts`, `src/vault/LaunchBuilder.ts`, `src/vault/VaultLauncher.ts`, `src/vault/LaunchBuilder.opencodeGeneration.test.ts` select forms by generation.

- [x] 2_2 Keep V1 launch forms when the generation is unknown — verified: pnpm exec vitest run src/vault/VaultLauncher.opencodeUnknown.test.ts && pnpm exec biome check src/vault/VaultLauncher.opencodeUnknown.test.ts exit 0
  - **Deps**: 2_1
  - **Refs**: specs/agent-vault-registry/spec.md#opencode-launch-templates, design.md#d1-one-cached-opencode-generation-probe
  - **Acceptance**:
    - Outcome: An unknown generation launches OpenCode with the V1 command form.
    - Verify: command pnpm exec vitest run src/vault/VaultLauncher.opencodeUnknown.test.ts
  - **Plan**: `src/vault/VaultLauncher.ts`, `src/vault/VaultLauncher.opencodeUnknown.test.ts` cover the fallback.

## 3. Hook environment

- [x] 3_1 Select no configuration directory when OpenCode 2 is installed — verified: pnpm exec vitest run src/agentHooks/opencodeConfigDir.generation.test.ts && pnpm run check-types && pnpm exec biome check src/agentHooks src/extension.ts src/opencode && pnpm exec vitest run src/agentHooks/hookEnvironment.test.ts src/extension.worktreeAssembly.test.ts exit 0
  - **Deps**: 1_1
  - **Refs**: specs/agent-hook-identity/spec.md#reporting-preserves-the-user-s-own-opencode-configuration, design.md#d3-the-hook-environment-omits-the-config-directory-on-v2
  - **Acceptance**:
    - Outcome: With reporting on and a v2 verdict, a new terminal's environment lacks `OPENCODE_CONFIG_DIR`.
    - Verify: command pnpm exec vitest run src/agentHooks/opencodeConfigDir.generation.test.ts
  - **Plan**: `src/agentHooks/opencodeConfigDir.ts`, `src/extension.ts`, `src/agentHooks/opencodeConfigDir.generation.test.ts` gate the contribution per terminal.

- [x] 3_2 Pick up an upgrade without reloading the window — verified: pnpm exec vitest run src/agentHooks/opencodeConfigDir.refresh.test.ts && pnpm exec biome check src/agentHooks/opencodeConfigDir.refresh.test.ts exit 0
  - **Deps**: 3_1
  - **Refs**: design.md#d1-one-cached-opencode-generation-probe, design.md#d3-the-hook-environment-omits-the-config-directory-on-v2
  - **Acceptance**:
    - Outcome: After the cached v1 verdict expires and the probe reports v2, later terminals get no config directory.
    - Verify: command pnpm exec vitest run src/agentHooks/opencodeConfigDir.refresh.test.ts
  - **Plan**: `src/agentHooks/opencodeConfigDir.ts`, `src/agentHooks/opencodeConfigDir.refresh.test.ts` cover the stale-verdict refresh.

## 4. Review round 1

- [x] 4_1 Serve unknown after a failed refresh — verified: pnpm exec vitest run src/opencode/generation.test.ts && pnpm exec biome check src/opencode exit 0
  - **Deps**: 3_2
  - **Refs**: design.md#d1-one-cached-opencode-generation-probe
  - **Acceptance**:
    - Outcome: After a cached verdict expires and the refresh fails, probe and latest report unknown.
    - Verify: command pnpm exec vitest run src/opencode/generation.test.ts
  - **Plan**: `src/opencode/generation.ts`, `src/opencode/generation.test.ts` (round-1 F001).

- [x] 4_2 Warm the probe without delaying activation — verified: pnpm exec vitest run src/agentHooks/opencodeConfigDir.warm.test.ts && pnpm run check-types && pnpm exec biome check src/agentHooks src/extension.ts src/opencode exit 0
  - **Deps**: 4_1
  - **Refs**: design.md#d3-the-hook-environment-omits-the-config-directory-on-v2
  - **Acceptance**:
    - Outcome: Hook install resolves before a pending version probe settles.
    - Verify: command pnpm exec vitest run src/agentHooks/opencodeConfigDir.warm.test.ts
  - **Plan**: `src/agentHooks/opencodeConfigDir.ts`, `src/extension.ts`, `src/agentHooks/opencodeConfigDir.warm.test.ts` (round-1 F002, activation half).
