// No OpenCode configuration directory for a terminal when 2.x is installed
// (adapt-opencode-launch-to-v2 D3; specs/agent-hook-identity "Reporting
// preserves the user's own OpenCode configuration").

import { describe, expect, it, vi } from "vitest";
import type { OpenCodeGeneration } from "../opencode/generation";
import type { SessionEnvironmentContributor } from "./AgentHookRuntime";
import { withHookEnvironment } from "./hookEnvironment";
import { OPENCODE_CONFIG_DIR_ENV, openCodeTerminalEnvironment } from "./opencodeConfigDir";

const installed = { [OPENCODE_CONFIG_DIR_ENV]: "/storage/opencode-config" };

const credentials: SessionEnvironmentContributor = {
  create: (sessionId) => ({ ANYWHERE_TERMINAL_AGENT_HOOK_URL: `http://127.0.0.1/${sessionId}/tok` }),
  release: () => {},
};

function terminalEnv(generation: OpenCodeGeneration) {
  const probe = { latest: vi.fn(() => generation) };
  const contributor = withHookEnvironment(credentials, () => openCodeTerminalEnvironment(installed, probe));
  return { env: contributor.create("t1"), probe };
}

describe("OpenCode configuration directory by installed generation", () => {
  it("selects none for a new terminal when OpenCode 2.x is installed", () => {
    const { env } = terminalEnv("v2");
    expect(env).not.toHaveProperty(OPENCODE_CONFIG_DIR_ENV);
    expect(env.ANYWHERE_TERMINAL_AGENT_HOOK_URL).toBe("http://127.0.0.1/t1/tok");
  });

  it.each(["v1", "unknown"] as const)("keeps the 1.x contribution when the generation is %s", (generation) => {
    expect(terminalEnv(generation).env[OPENCODE_CONFIG_DIR_ENV]).toBe("/storage/opencode-config");
  });

  it("does not probe at all while reporting is off", () => {
    const probe = { latest: vi.fn((): OpenCodeGeneration => "v2") };
    expect(openCodeTerminalEnvironment({}, probe)).toEqual({});
    expect(probe.latest).not.toHaveBeenCalled();
  });
});
