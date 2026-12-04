// src/opencode/generation.ts — Which OpenCode generation (1.x or 2.x) is installed.
// See: asimov/changes/adapt-opencode-launch-to-v2/design.md D1.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type OpenCodeGeneration = "v1" | "v2" | "unknown";

// A cold 2.x binary can take seconds to start; this only stops a hung probe.
const PROBE_TIMEOUT_MS = 5000;
export const OPENCODE_GENERATION_TTL_MS = 60_000;

export interface OpenCodeGenerationDeps {
  exec(file: string, args: string[], options: { timeout: number }): Promise<{ stdout: string; stderr: string }>;
  now(): number;
}

const defaultDeps: OpenCodeGenerationDeps = {
  exec: (file, args, options) =>
    execFileAsync(file, args, { timeout: options.timeout }).then(({ stdout, stderr }) => ({
      stdout: stdout.toString(),
      stderr: stderr.toString(),
    })),
  now: () => Date.now(),
};

/** 1.x prints `1.19.6`; 2.x prints `opencode v2.0.18`. */
export function classifyOpenCodeVersion(output: string): OpenCodeGeneration {
  const match = /\bv?(\d+)\.(\d+)\.(\d+)\b/.exec(output);
  if (!match) {
    return "unknown";
  }
  const major = Number(match[1]);
  if (major >= 2) {
    return "v2";
  }
  return major === 1 ? "v1" : "unknown";
}

export interface OpenCodeGenerationProbe {
  /** Fresh within the TTL, else re-probed; concurrent callers share one probe. */
  probe(): Promise<OpenCodeGeneration>;
  /** The last known verdict without waiting; a stale one schedules a refresh. */
  latest(): OpenCodeGeneration;
}

export function createOpenCodeGenerationProbe(
  deps: Partial<OpenCodeGenerationDeps> = {},
  executable = "opencode",
): OpenCodeGenerationProbe {
  const exec = deps.exec ?? defaultDeps.exec;
  const now = deps.now ?? defaultDeps.now;
  let known: Exclude<OpenCodeGeneration, "unknown"> | undefined;
  let checkedAt = Number.NEGATIVE_INFINITY;
  let inFlight: Promise<OpenCodeGeneration> | undefined;

  const fresh = () => known !== undefined && now() - checkedAt < OPENCODE_GENERATION_TTL_MS;

  const run = async (): Promise<OpenCodeGeneration> => {
    let verdict: OpenCodeGeneration = "unknown";
    try {
      const { stdout, stderr } = await exec(executable, ["--version"], { timeout: PROBE_TIMEOUT_MS });
      verdict = classifyOpenCodeVersion(`${stdout}\n${stderr}`);
    } catch {
      // Not installed, not on this host's PATH, or hung.
    }
    if (verdict !== "unknown") {
      known = verdict;
      checkedAt = now();
      return verdict;
    }
    // Not cached, so the next call retries; and an expired verdict is never
    // served on: it may name the generation the user just upgraded away from.
    known = undefined;
    checkedAt = Number.NEGATIVE_INFINITY;
    return "unknown";
  };

  const probe = (): Promise<OpenCodeGeneration> => {
    if (fresh()) {
      return Promise.resolve(known as OpenCodeGeneration);
    }
    inFlight ??= run().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  };

  return {
    probe,
    latest() {
      if (!fresh()) {
        void probe();
      }
      return known ?? "unknown";
    },
  };
}

/** The extension host's shared probe. */
export const openCodeGeneration = createOpenCodeGenerationProbe();
