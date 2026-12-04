// Runs the real probe against the OpenCode installed on this machine. Opt-in,
// because CI and most contributors have no OpenCode: OPENCODE_REAL_PROBE=1.
import { describe, expect, it } from "vitest";
import { createOpenCodeGenerationProbe } from "./generation";

const enabled = process.env.OPENCODE_REAL_PROBE === "1";

describe.skipIf(!enabled)("installed OpenCode", () => {
  it("classifies the installed 1.x OpenCode as v1", async () => {
    await expect(createOpenCodeGenerationProbe().probe()).resolves.toBe("v1");
  });
});
