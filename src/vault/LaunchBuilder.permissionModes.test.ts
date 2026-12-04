import { describe, expect, it } from "vitest";
import { build } from "./LaunchBuilder";
import type { VaultSessionEntry } from "./types";

function entry(permissionMode: string): VaultSessionEntry {
  return {
    id: "claude:sess-1",
    agent: "claude",
    sessionId: "sess-1",
    title: "t",
    cwd: "/Users/me/proj",
    modified: 1,
    flags: { permissionMode },
    canResume: true,
  };
}

// claude >=2.1.283 starts interactive sessions in `auto`; falling back to the
// first choice would continue them in Manual.
describe("continue keeps claude's current permission modes", () => {
  it.each(["auto", "dontAsk"])("continues a %s session in that mode", (mode) => {
    expect(build(entry(mode), "continue", {}, "go on").args).toEqual(["--permission-mode", mode, "go on"]);
  });
});
