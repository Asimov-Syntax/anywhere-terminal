import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { getIgnoredPaths } from "./gitIgnoreChecker";

describe("getIgnoredPaths", () => {
  let dir: string | undefined;

  afterEach(() => {
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // git exits on "not a git repository" before reading stdin; an input larger
  // than the pipe buffer makes the stdin write hit the closed pipe (EPIPE).
  it("resolves empty without an unhandled EPIPE when git exits before reading stdin", async () => {
    dir = mkdtempSync(join(tmpdir(), "git-ignore-epipe-"));
    const paths = Array.from({ length: 20_000 }, (_, i) => join(dir as string, `${"x".repeat(100)}-${i}`));

    const ignored = await getIgnoredPaths(dir, paths);

    expect(ignored.size).toBe(0);
  });
});
