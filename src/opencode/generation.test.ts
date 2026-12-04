import { describe, expect, it, vi } from "vitest";
import {
  classifyOpenCodeVersion,
  createOpenCodeGenerationProbe,
  OPENCODE_GENERATION_TTL_MS,
  type OpenCodeGenerationDeps,
} from "./generation";

function fakeExec(outputs: Array<string | Error>) {
  const queue = [...outputs];
  return vi.fn<OpenCodeGenerationDeps["exec"]>(async () => {
    const next = queue.shift();
    if (next === undefined || next instanceof Error) {
      throw next ?? new Error("no more outputs");
    }
    return { stdout: next, stderr: "" };
  });
}

describe("classifyOpenCodeVersion", () => {
  it.each([
    ["1.19.6\n", "v1"],
    ["1.18.32\n", "v1"],
    ["opencode v2.0.18\n", "v2"],
    ["opencode v2.4.4\n", "v2"],
    ["3.0.0", "v2"],
    ["0.9.1", "unknown"],
    ["opencode dev build\n", "unknown"],
    ["", "unknown"],
  ])("%j → %s", (output, expected) => {
    expect(classifyOpenCodeVersion(output)).toBe(expected);
  });
});

describe("createOpenCodeGenerationProbe", () => {
  it("runs `opencode --version` and classifies its output", async () => {
    const exec = fakeExec(["opencode v2.4.4\n"]);
    const probe = createOpenCodeGenerationProbe({ exec, now: () => 0 });
    await expect(probe.probe()).resolves.toBe("v2");
    expect(exec).toHaveBeenCalledWith("opencode", ["--version"], { timeout: 5000 });
  });

  it("caches a classification for the TTL, then re-probes", async () => {
    let t = 0;
    const exec = fakeExec(["1.19.6", "opencode v2.0.18"]);
    const probe = createOpenCodeGenerationProbe({ exec, now: () => t });
    await expect(probe.probe()).resolves.toBe("v1");
    t = OPENCODE_GENERATION_TTL_MS - 1;
    await expect(probe.probe()).resolves.toBe("v1");
    expect(exec).toHaveBeenCalledTimes(1);
    t = OPENCODE_GENERATION_TTL_MS;
    await expect(probe.probe()).resolves.toBe("v2");
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("reports unknown when the executable is missing, and does not cache it", async () => {
    const exec = fakeExec([new Error("ENOENT"), "1.19.6"]);
    const probe = createOpenCodeGenerationProbe({ exec, now: () => 0 });
    await expect(probe.probe()).resolves.toBe("unknown");
    await expect(probe.probe()).resolves.toBe("v1");
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("reports unknown for unparseable output, and does not cache it", async () => {
    const exec = fakeExec(["opencode dev build", "opencode v2.4.4"]);
    const probe = createOpenCodeGenerationProbe({ exec, now: () => 0 });
    await expect(probe.probe()).resolves.toBe("unknown");
    await expect(probe.probe()).resolves.toBe("v2");
  });

  it.each([
    ["1.19.6", "v1"],
    ["opencode v2.4.4", "v2"],
  ] as const)("serves unknown, not the expired %s verdict, after a failed refresh", async (first, cached) => {
    let t = 0;
    const exec = fakeExec([first, new Error("timeout"), "opencode dev build", first]);
    const probe = createOpenCodeGenerationProbe({ exec, now: () => t });
    await expect(probe.probe()).resolves.toBe(cached);
    t = OPENCODE_GENERATION_TTL_MS;
    await expect(probe.probe()).resolves.toBe("unknown");
    // Unclassifiable output is a failure too; neither is cached, so each call re-probes.
    await expect(probe.probe()).resolves.toBe("unknown");
    expect(exec).toHaveBeenCalledTimes(3);
    expect(probe.latest()).toBe("unknown");
    await vi.waitFor(() => expect(probe.latest()).toBe(cached));
    expect(exec).toHaveBeenCalledTimes(4);
  });

  it("shares one in-flight probe between concurrent callers", async () => {
    const exec = fakeExec(["1.19.6"]);
    const probe = createOpenCodeGenerationProbe({ exec, now: () => 0 });
    const [a, b] = await Promise.all([probe.probe(), probe.probe()]);
    expect([a, b]).toEqual(["v1", "v1"]);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it("latest() answers without waiting and refreshes a stale verdict", async () => {
    let t = 0;
    const exec = fakeExec(["1.19.6", "opencode v2.4.4"]);
    const probe = createOpenCodeGenerationProbe({ exec, now: () => t });
    expect(probe.latest()).toBe("unknown");
    await vi.waitFor(() => expect(probe.latest()).toBe("v1"));
    expect(exec).toHaveBeenCalledTimes(1);
    t = OPENCODE_GENERATION_TTL_MS;
    expect(probe.latest()).toBe("v1");
    await vi.waitFor(() => expect(probe.latest()).toBe("v2"));
    expect(exec).toHaveBeenCalledTimes(2);
  });
});
