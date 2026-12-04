import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { cursorSwitchedToGrokHint } from "./cursorGrokSwitch";

const homes: string[] = [];
afterAll(() => Promise.all(homes.map((h) => fsp.rm(h, { recursive: true, force: true }))));

async function home(switchFile?: unknown): Promise<string> {
  const h = await fsp.mkdtemp(path.join(os.tmpdir(), "cursor-switch-"));
  homes.push(h);
  if (switchFile !== undefined) {
    await fsp.mkdir(path.join(h, ".cursor"));
    await fsp.writeFile(path.join(h, ".cursor", "grok-switch.json"), JSON.stringify(switchFile));
  }
  return h;
}

describe("cursorSwitchedToGrokHint", () => {
  it("names the real cursor-agent to switch back with, since the PATH one is Grok", async () => {
    const target = "/h/.local/share/cursor-agent/versions/2026.12.02-8b70b6c/cursor-agent";
    const hint = await cursorSwitchedToGrokHint(
      await home({ state: "active", previous: { cursorAgentTarget: target } }),
    );
    expect(hint).toContain("Grok Build");
    expect(hint).toContain(`'${target}' update --channel cursor`);
  });

  it("still explains the switch when the previous target is unknown", async () => {
    expect(await cursorSwitchedToGrokHint(await home({ state: "active" }))).toContain("update --channel cursor");
  });

  it("is silent when there is no active switch", async () => {
    expect(await cursorSwitchedToGrokHint(await home())).toBeUndefined();
    expect(await cursorSwitchedToGrokHint(await home({ state: "reverted" }))).toBeUndefined();
    expect(await cursorSwitchedToGrokHint(await home("not json{"))).toBeUndefined();
  });
});
