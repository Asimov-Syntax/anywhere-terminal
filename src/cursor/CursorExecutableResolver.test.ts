import { describe, expect, it, vi } from "vitest";
import { getAgentDefinition } from "../vault/registry";
import { resolveAgentExecutable } from "./CursorExecutableResolver";

const CURSOR_HELP = `
Cursor Agent
Usage: agent [options] [prompt]
  --resume <chatId>
  --mode <mode> (plan)
  --force
`;

const CURSOR_ALIAS_HELP = `
Usage: cursor-agent [options] <prompt>
  --resume <chatId>
  --mode <mode> (plan)
  --force
`;

const INSTALLED_CURSOR_HELP = `
Usage: agent [options] [command] [prompt...]

Start the Cursor Agent

Arguments:
  prompt                       Initial prompt for the agent

Options:
  --mode <mode>                Start in the given execution mode. plan:
                               read-only/planning. (choices: "plan", "ask")
  --resume [chatId]            Select a session to resume (default: false)
  -f, --force                  Force allow commands unless explicitly denied
`;

const CURSOR_VERSION = "2026.12.02-8b70b6c\n";

// Trimmed from Grok Build 2.0.9, which Cursor's `update --channel grok` links in as `agent` and `cursor-agent`.
const GROK_HELP = `
Grok Build TUI

Usage: agent [OPTIONS] [PROMPT]... [COMMAND]

Arguments:
  [PROMPT]...  Initial prompt for the interactive session

Options:
  -c, --continue
          Continue the most recent session for the current working directory
  -m, --model <MODEL>
          Model ID to use
      --no-plan
          Disable plan mode
  -r, --resume <SESSION_ID>
          Resume a session
`;
const GROK_VERSION = "grok 2.0.9 (a43f92cc35ed, public 1.0.100) [unified]\n";

/** Answers `--version` with a real Cursor version and `--help` with `help(file)`. */
function cursorExec(help: (file: string) => string, version = CURSOR_VERSION) {
  return vi.fn(async (file: string, args: string[]) => ({
    stdout: args[0] === "--version" ? version : help(file),
    stderr: "",
  }));
}

describe("resolveAgentExecutable", () => {
  it("prefers agent when it exposes the required Cursor capabilities", async () => {
    const exec = cursorExec(() => CURSOR_HELP);

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBe("agent");
    expect(exec.mock.calls.map(([file, args]) => [file, args])).toEqual([
      ["agent", ["--help"]],
      ["agent", ["--version"]],
    ]);
    expect(exec).toHaveBeenCalledWith("agent", ["--help"], { timeout: 2000 });
  });

  it("accepts the installed official help shape with variadic prompt and optional chatId", async () => {
    const exec = cursorExec(() => INSTALLED_CURSOR_HELP);

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBe("agent");
  });

  it("rejects an unrelated agent binary and falls back to cursor-agent", async () => {
    const exec = cursorExec((file) => (file === "agent" ? "Usage: agent run <task>" : CURSOR_HELP));

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBe("cursor-agent");
    expect([...new Set(exec.mock.calls.map(([file]) => file))]).toEqual(["agent", "cursor-agent"]);
  });

  it("falls back when the preferred candidate is absent", async () => {
    const exec = vi.fn(async (file: string, args: string[]) => {
      if (file === "agent") {
        throw new Error("command not found");
      }
      return args[0] === "--version"
        ? { stdout: CURSOR_VERSION, stderr: "" }
        : { stdout: "", stderr: CURSOR_ALIAS_HELP };
    });

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBe("cursor-agent");
  });

  it("rejects unrelated help even when it exposes matching positional and option shapes", async () => {
    const exec = vi.fn(async () => ({
      stdout: "Acme Agent\nUsage: agent [options] [prompt]\n--resume <id>\n--mode <mode> (plan)\n--force",
      stderr: "",
    }));

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBeNull();
  });

  it("rejects --prompt-only help even when it identifies Cursor Agent", async () => {
    const exec = vi.fn(async () => ({
      stdout: "Cursor Agent\nUsage: agent [options]\n--prompt <prompt>\n--resume <id>\n--mode <mode> (plan)\n--force",
      stderr: "",
    }));

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBeNull();
  });

  it.each([
    ["resume without an operand", "Cursor Agent\nUsage: agent [prompt]\n--resume\n--mode <mode> plan\n--force"],
    [
      "plan detached from mode",
      "Cursor Agent\nUsage: agent [prompt]\n--resume <id>\n--mode <mode>\nplan mode\n--force",
    ],
    [
      "force mentioned only in prose",
      "Cursor Agent\nUsage: agent [prompt]\n--resume <id>\n--mode <mode> plan\nUse --force carefully",
    ],
  ])("rejects help with an invalid %s shape", async (_label, stdout) => {
    const exec = vi.fn(async () => ({ stdout, stderr: "" }));

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBeNull();
  });

  it("keeps non-Cursor executables on the version probe", async () => {
    const exec = vi.fn(async () => ({ stdout: "1.0.0", stderr: "" }));

    await expect(resolveAgentExecutable(getAgentDefinition("claude")!, { exec })).resolves.toBe("claude");
    expect(exec).toHaveBeenCalledWith("claude", ["--version"], { timeout: 2000 });
  });

  it("returns null when no candidate passes every required capability", async () => {
    const exec = vi.fn(async () => ({
      stdout: "Usage: agent [prompt]\n--resume <chatId>\n--mode <mode> plan",
      stderr: "",
    }));

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBeNull();
  });

  it("rejects Grok Build behind both Cursor names", async () => {
    const exec = vi.fn(async (_file: string, args: string[]) => ({
      stdout: args[0] === "--version" ? GROK_VERSION : GROK_HELP,
      stderr: "",
    }));

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBeNull();
  });

  it.each([
    ["Grok Build", GROK_VERSION],
    ["an unversioned build", "dev\n"],
    ["a semver", "1.2.3\n"],
  ])("rejects Cursor-shaped help whose --version reports %s", async (_label, version) => {
    const exec = cursorExec(() => INSTALLED_CURSOR_HELP, version);

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBeNull();
  });

  it("rejects a candidate whose --version probe fails", async () => {
    const exec = vi.fn(async (_file: string, args: string[]) => {
      if (args[0] === "--version") {
        throw new Error("exit 1");
      }
      return { stdout: INSTALLED_CURSOR_HELP, stderr: "" };
    });

    await expect(resolveAgentExecutable(getAgentDefinition("cursor")!, { exec })).resolves.toBeNull();
  });

  it("matches required help tokens as whole flags", async () => {
    const claude = getAgentDefinition("claude")!;
    const definition = { ...claude, detect: { executable: "x", requiredHelpTokens: ["--mode"] } };
    const exec = vi.fn(async () => ({ stdout: "-m, --model <MODEL>", stderr: "" }));

    await expect(resolveAgentExecutable(definition, { exec })).resolves.toBeNull();
  });
});
