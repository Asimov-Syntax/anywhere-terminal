// Hook install warms the OpenCode generation probe without waiting for it
// (adapt-opencode-launch-to-v2 D3; review round-1 F002, activation half).

import { describe, expect, it, vi } from "vitest";
import { installOpenCodePlugin, OPENCODE_CONFIG_DIR_ENV } from "./opencodeConfigDir";

const fs = {
  mkdir: vi.fn(async () => undefined),
  readFile: vi.fn(async () => {
    throw new Error("ENOENT");
  }),
  writeFile: vi.fn(async () => undefined),
};

describe("installOpenCodePlugin and the generation probe", () => {
  it("resolves before a pending version probe settles", async () => {
    const probe = vi.fn(() => new Promise<never>(() => {}));
    const env = await installOpenCodePlugin({ storagePath: "/storage", env: {}, fs, generation: { probe } });
    expect(env[OPENCODE_CONFIG_DIR_ENV]).toBe("/storage/opencode-config");
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("does not probe when the user's own config directory is kept", async () => {
    const probe = vi.fn(() => new Promise<never>(() => {}));
    await installOpenCodePlugin({
      storagePath: "/storage",
      env: { [OPENCODE_CONFIG_DIR_ENV]: "/mine" },
      fs,
      generation: { probe },
    });
    expect(probe).not.toHaveBeenCalled();
  });
});
