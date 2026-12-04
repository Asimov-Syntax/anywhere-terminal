import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

/**
 * Why Cursor is missing when its updater switched the CLI channel to Grok Build
 * (`cursor-agent update --channel grok`), or `undefined` when it did not.
 * After the switch `agent`/`cursor-agent` on PATH are Grok, whose `update` has
 * no `--channel`, so the way back runs the previous Cursor binary by path.
 */
export async function cursorSwitchedToGrokHint(home: string = os.homedir()): Promise<string | undefined> {
  let record: unknown;
  try {
    record = JSON.parse(await fs.readFile(path.join(home, ".cursor", "grok-switch.json"), "utf8"));
  } catch {
    return undefined;
  }
  if (typeof record !== "object" || record === null || (record as { state?: unknown }).state !== "active") {
    return undefined;
  }
  const target = (record as { previous?: { cursorAgentTarget?: unknown } }).previous?.cursorAgentTarget;
  const switchBack =
    typeof target === "string" && target
      ? `run '${target.replace(/'/g, "'\\''")}' update --channel cursor`
      : "run Cursor's own cursor-agent binary with `update --channel cursor`";
  return `Cursor's CLI is switched to Grok Build; to switch back, ${switchBack}.`;
}
