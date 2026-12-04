import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readLatestTailFields } from "./claudeRecords";

const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "claude-mode-"));
afterAll(() => fsp.rm(dir, { recursive: true, force: true }));

describe("claude permission mode capture", () => {
  it("reads the renamed manual mode as default, the id older CLIs also accept", async () => {
    const file = path.join(dir, "s.jsonl");
    await fsp.writeFile(file, `${JSON.stringify({ type: "permission-mode", permissionMode: "manual" })}\n`);
    expect((await readLatestTailFields(file)).permissionMode).toBe("default");
  });
});
