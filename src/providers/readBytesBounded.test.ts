import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  read: vi.fn(),
  close: vi.fn(),
}));

vi.mock("node:fs", () => ({ promises: { open: mocks.open } }));

import { readBytesBounded, readFileBytesBounded } from "./readBytesBounded";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.open.mockResolvedValue({ read: mocks.read, close: mocks.close });
});

describe("readFileBytesBounded", () => {
  it("allocates and reads no more than the caller's bound", async () => {
    mocks.read.mockImplementation(async (buffer: Buffer) => {
      buffer.set([1, 2, 3]);
      return { bytesRead: 3 };
    });

    const bytes = await readFileBytesBounded("/tmp/image.png", 5);

    expect([...bytes]).toEqual([1, 2, 3]);
    expect(mocks.open).toHaveBeenCalledWith("/tmp/image.png", "r");
    expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({ byteLength: 5 }), 0, 5, 0);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps the vscode.Uri wrapper on the same bounded implementation", async () => {
    mocks.read.mockResolvedValue({ bytesRead: 0 });

    await readBytesBounded({ fsPath: "/tmp/from-uri.png" } as vscode.Uri, 7);

    expect(mocks.open).toHaveBeenCalledWith("/tmp/from-uri.png", "r");
    expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({ byteLength: 7 }), 0, 7, 0);
  });

  it("closes the handle when a bounded read fails", async () => {
    mocks.read.mockRejectedValue(new Error("stalled mount failed"));

    await expect(readFileBytesBounded("/Volumes/stalled/image.png", 9)).rejects.toThrow("stalled mount failed");
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
