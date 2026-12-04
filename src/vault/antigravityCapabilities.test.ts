import { describe, expect, it } from "vitest";
import { isAntigravityCliResumableEntry } from "./antigravityCapabilities";

const cli = {
  agent: "antigravity",
  source: "cli",
  canResume: true,
  id: "antigravity:abc-1",
  sessionId: "abc-1",
} as const;

describe("isAntigravityCliResumableEntry", () => {
  it("accepts a canonical CLI entry", () => {
    expect(isAntigravityCliResumableEntry(cli)).toBe(true);
  });

  it("rejects IDE, non-resumable, forged and unsafe entries", () => {
    expect(isAntigravityCliResumableEntry({ ...cli, source: "ide" })).toBe(false);
    expect(isAntigravityCliResumableEntry({ ...cli, source: undefined })).toBe(false);
    expect(isAntigravityCliResumableEntry({ ...cli, canResume: false })).toBe(false);
    expect(isAntigravityCliResumableEntry({ ...cli, id: "antigravity:other" })).toBe(false);
    expect(isAntigravityCliResumableEntry({ ...cli, sessionId: "ide:abc-1", id: "antigravity:ide:abc-1" })).toBe(false);
    expect(isAntigravityCliResumableEntry({ ...cli, sessionId: "../x", id: "antigravity:../x" })).toBe(false);
    expect(isAntigravityCliResumableEntry({ ...cli, agent: "cursor" })).toBe(false);
  });
});
