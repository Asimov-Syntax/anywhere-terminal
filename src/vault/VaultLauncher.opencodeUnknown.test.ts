// An undeterminable OpenCode generation keeps today's 1.x launch forms
// (adapt-opencode-launch-to-v2 D1).

import { describe, expect, it } from "vitest";
import { createOpenCodeGenerationProbe } from "../opencode/generation";
import type { VaultSessionEntry } from "./types";
import { VaultLauncher } from "./VaultLauncher";
import type { VaultService } from "./VaultService";

const entry: VaultSessionEntry = {
  id: "opencode:ses_abc",
  agent: "opencode",
  sessionId: "ses_abc",
  title: "t",
  cwd: "/proj",
  modified: 1,
  flags: { model: "anthropic/claude-opus", agent: "build" },
};

const service = {
  getLaunchTarget: async (id: string) => (id === entry.id ? { entry, verify: async () => true } : null),
  getEntry: async (id: string) => (id === entry.id ? entry : null),
} as unknown as VaultService;

function launcherProbing(exec: () => Promise<{ stdout: string; stderr: string }>) {
  const probe = createOpenCodeGenerationProbe({ exec, now: () => 0 });
  return new VaultLauncher(service, {}, () => probe.probe());
}

const V1_RESUME = ["--session", "ses_abc", "-m", "anthropic/claude-opus", "--agent", "build"];

describe("OpenCode launch with an unknown generation", () => {
  it("uses the 1.x resume form when `opencode --version` fails", async () => {
    const launcher = launcherProbing(async () => {
      throw Object.assign(new Error("spawn opencode ENOENT"), { code: "ENOENT" });
    });
    expect((await launcher.resolve(entry.id, "resume")).shellArgs).toEqual(V1_RESUME);
  });

  it("uses the 1.x forms when the version output is unparseable", async () => {
    const launcher = launcherProbing(async () => ({ stdout: "opencode dev build\n", stderr: "" }));
    expect((await launcher.resolve(entry.id, "resume")).shellArgs).toEqual(V1_RESUME);
    expect((await launcher.resolve(entry.id, "continue", "go")).shellArgs).toEqual([
      "-m",
      "anthropic/claude-opus",
      "--agent",
      "build",
      "--prompt",
      "go",
    ]);
  });
});
