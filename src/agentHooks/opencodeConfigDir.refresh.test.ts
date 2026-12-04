// An OpenCode upgrade is picked up without reloading the window
// (adapt-opencode-launch-to-v2 D1, D3).

import { describe, expect, it, vi } from "vitest";
import { createOpenCodeGenerationProbe, OPENCODE_GENERATION_TTL_MS } from "../opencode/generation";
import { OPENCODE_CONFIG_DIR_ENV, openCodeTerminalEnvironment } from "./opencodeConfigDir";

const installed = { [OPENCODE_CONFIG_DIR_ENV]: "/storage/opencode-config" };

describe("OpenCode upgrade during a window", () => {
  it("stops selecting the config directory once the stale 1.x verdict is re-probed as 2.x", async () => {
    let t = 0;
    let version = "1.19.6\n";
    const exec = vi.fn(async () => ({ stdout: version, stderr: "" }));
    const probe = createOpenCodeGenerationProbe({ exec, now: () => t });

    // Activation awaits a fresh verdict before the first terminal.
    await probe.probe();
    expect(openCodeTerminalEnvironment(installed, probe)).toEqual(installed);

    // `opencode upgrade --major`, then the cached verdict expires.
    version = "opencode v2.4.4\n";
    t = OPENCODE_GENERATION_TTL_MS;
    // The first terminal after expiry still reads the stale verdict and starts a refresh.
    expect(openCodeTerminalEnvironment(installed, probe)).toEqual(installed);
    expect(exec).toHaveBeenCalledTimes(2);

    await vi.waitFor(() => expect(openCodeTerminalEnvironment(installed, probe)).toEqual({}));
    expect(openCodeTerminalEnvironment(installed, probe)).not.toHaveProperty(OPENCODE_CONFIG_DIR_ENV);
    // Fresh again: later terminals do not spawn another probe.
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("does not re-probe within the TTL", async () => {
    let t = 0;
    const exec = vi.fn(async () => ({ stdout: "1.19.6\n", stderr: "" }));
    const probe = createOpenCodeGenerationProbe({ exec, now: () => t });
    await probe.probe();
    t = OPENCODE_GENERATION_TTL_MS - 1;
    for (let i = 0; i < 5; i++) {
      openCodeTerminalEnvironment(installed, probe);
    }
    expect(exec).toHaveBeenCalledTimes(1);
  });
});
