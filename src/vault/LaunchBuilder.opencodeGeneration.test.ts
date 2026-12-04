// OpenCode 2.x launch forms (adapt-opencode-launch-to-v2 D2;
// specs/agent-vault-registry "OpenCode launch templates").

import { describe, expect, it, vi } from "vitest";
import type { OpenCodeGeneration } from "../opencode/generation";
import { build, buildResumeCommandString } from "./LaunchBuilder";
import type { VaultSessionEntry } from "./types";
import { VaultLauncher } from "./VaultLauncher";
import type { VaultService } from "./VaultService";

function opencodeEntry(): VaultSessionEntry {
  return {
    id: "opencode:ses_abc",
    agent: "opencode",
    sessionId: "ses_abc",
    title: "t",
    cwd: "/proj",
    modified: 1,
    flags: { model: "anthropic/claude-opus", agent: "build" },
  };
}

function launcher(generation: OpenCodeGeneration, entry = opencodeEntry()) {
  const service = {
    getLaunchTarget: async (id: string) => (id === entry.id ? { entry, verify: async () => true } : null),
    getEntry: async (id: string) => (id === entry.id ? entry : null),
  } as unknown as VaultService;
  const probe = vi.fn(async () => generation);
  return { launcher: new VaultLauncher(service, {}, probe), probe };
}

describe("OpenCode 2.x launch forms", () => {
  it("resumes with --session only, dropping the recorded model and agent", async () => {
    const { launcher: l } = launcher("v2");
    const opts = await l.resolve("opencode:ses_abc", "resume");
    expect(opts.shell).toBe("opencode");
    expect(opts.shellArgs).toEqual(["--session", "ses_abc"]);
  });

  it("continues with --prompt only", async () => {
    const { launcher: l } = launcher("v2");
    const opts = await l.resolve("opencode:ses_abc", "continue", "carry on");
    expect(opts.shellArgs).toEqual(["--prompt", "carry on"]);
  });

  it("copies the same resume command a launch would run", async () => {
    const { launcher: l } = launcher("v2");
    await expect(l.buildResumeCommand("opencode:ses_abc")).resolves.toBe("opencode --session ses_abc");
  });

  it("keeps the 1.x forms on v1", async () => {
    const { launcher: l } = launcher("v1");
    const opts = await l.resolve("opencode:ses_abc", "resume");
    expect(opts.shellArgs).toEqual(["--session", "ses_abc", "-m", "anthropic/claude-opus", "--agent", "build"]);
    await expect(l.buildResumeCommand("opencode:ses_abc")).resolves.toBe(
      "opencode --session ses_abc -m anthropic/claude-opus --agent build",
    );
  });

  it("does not probe OpenCode for another agent's launch", async () => {
    const entry: VaultSessionEntry = {
      ...opencodeEntry(),
      id: "claude:s1",
      agent: "claude",
      sessionId: "s1",
      flags: {},
    };
    const { launcher: l, probe } = launcher("v2", entry);
    await l.resolve("claude:s1", "resume");
    expect(probe).not.toHaveBeenCalled();
  });

  it("probes the TARGET agent when continuing into OpenCode from another agent", async () => {
    const entry: VaultSessionEntry = {
      ...opencodeEntry(),
      id: "claude:s1",
      agent: "claude",
      sessionId: "s1",
      flags: {},
    };
    const { launcher: l, probe } = launcher("v2", entry);
    const opts = await l.resolve("claude:s1", "continue", "go", { agent: "opencode" });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(opts.shellArgs).toEqual(["--prompt", "go"]);
  });

  it("build and buildResumeCommandString default to the 1.x forms", async () => {
    expect(build(opencodeEntry(), "resume", {}).args).toContain("-m");
    await expect(buildResumeCommandString(opencodeEntry(), {})).resolves.toContain("--agent build");
  });
});
