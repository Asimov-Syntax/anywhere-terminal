import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_PASTE_IMAGE_BYTES } from "../shared/imagePasteTrigger";
import {
  base64ToBlob,
  blobToBase64,
  clipboardEventHasPlainText,
  ensurePngBlob,
  extractImageBlobFromClipboardItems,
  forwardImagePaste,
  ImagePasteDeduper,
  isPasteShortcut,
  shouldHostReadOsClipboardImage,
} from "./imagePasteBridge";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("extractImageBlobFromClipboardItems", () => {
  it("returns the first image/* item as a File", () => {
    const file = new File([new Uint8Array([1, 2])], "a.png", { type: "image/png" });
    const items = {
      length: 2,
      0: { type: "text/plain", getAsFile: () => null },
      1: { type: "image/png", getAsFile: () => file },
    } as unknown as DataTransferItemList;

    expect(extractImageBlobFromClipboardItems(items)).toBe(file);
  });

  it("returns null when no image item exists", () => {
    const items = {
      length: 1,
      0: { type: "text/plain", getAsFile: () => null },
    } as unknown as DataTransferItemList;

    expect(extractImageBlobFromClipboardItems(items)).toBeNull();
  });
});

describe("clipboardEventHasPlainText", () => {
  it("returns true when text/plain is non-empty", () => {
    const data = { getData: (type: string) => (type === "text/plain" ? "hello" : "") } as DataTransfer;
    expect(clipboardEventHasPlainText(data)).toBe(true);
  });

  it("returns false for empty text or missing clipboardData", () => {
    const empty = { getData: () => "" } as unknown as DataTransfer;
    expect(clipboardEventHasPlainText(empty)).toBe(false);
    expect(clipboardEventHasPlainText(null)).toBe(false);
    expect(clipboardEventHasPlainText(undefined)).toBe(false);
  });
});

describe("shouldHostReadOsClipboardImage", () => {
  it("is true only on Windows with neither image nor text", () => {
    expect(shouldHostReadOsClipboardImage({ isWindows: true, hasImageBlob: false, hasPlainText: false })).toBe(true);
  });

  it("is false when text is present (native paste must win)", () => {
    expect(shouldHostReadOsClipboardImage({ isWindows: true, hasImageBlob: false, hasPlainText: true })).toBe(false);
  });

  it("is false when an image blob is already visible", () => {
    expect(shouldHostReadOsClipboardImage({ isWindows: true, hasImageBlob: true, hasPlainText: false })).toBe(false);
  });

  it("is false off Windows (Linux host cannot read OS image clipboard)", () => {
    expect(shouldHostReadOsClipboardImage({ isWindows: false, hasImageBlob: false, hasPlainText: false })).toBe(false);
  });
});

describe("isPasteShortcut", () => {
  it("detects Ctrl+V on Linux", () => {
    const event = {
      type: "keydown",
      key: "v",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent;
    expect(isPasteShortcut(event, false)).toBe(true);
  });

  it("detects Cmd+V on macOS", () => {
    const event = {
      type: "keydown",
      key: "v",
      ctrlKey: false,
      metaKey: true,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent;
    expect(isPasteShortcut(event, true)).toBe(true);
  });

  it("detects Ctrl+V on macOS (OpenCode/Codex paste; no native paste event)", () => {
    const event = {
      type: "keydown",
      key: "v",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent;
    expect(isPasteShortcut(event, true)).toBe(true);
  });

  it("rejects Shift+Ctrl+V", () => {
    const event = {
      type: "keydown",
      key: "v",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
    } as KeyboardEvent;
    expect(isPasteShortcut(event, false)).toBe(false);
  });
});

describe("forwardImagePaste", () => {
  it("encodes only granted work and posts the preparation through its host lease", async () => {
    const postPreparation = vi.fn((_preparation: unknown) => true);
    const settle = vi.fn(() => true);
    const blob = new File([new Uint8Array([0x89, 0x50])], "shot.png", { type: "image/png" });

    await expect(
      forwardImagePaste(blob, {
        requestId: "captured-request",
        hostLeaseId: "host-lease",
        tabId: "pane-1",
        operationKind: "webview-captured",
        isCurrent: () => true,
        postPreparation,
        settle,
      }),
    ).resolves.toBe(true);

    expect(postPreparation).toHaveBeenCalledTimes(1);
    const preparation = postPreparation.mock.calls[0][0] as { type: string; mimeType: string; data: string };
    expect(preparation.type).toBe("pasteClipboardImage");
    expect(preparation.mimeType).toBe("image/png");
    expect(typeof preparation.data).toBe("string");
    expect(preparation.data.length).toBeGreaterThan(0);
    expect(settle).not.toHaveBeenCalled();
  });

  it("drops an oversized normalized PNG before encoding or preparation", async () => {
    const postPreparation = vi.fn((_preparation: unknown) => true);
    const settle = vi.fn(() => true);
    const arrayBuffer = vi.fn();
    const oversizedPng = {
      type: "image/png",
      size: MAX_PASTE_IMAGE_BYTES + 1,
      arrayBuffer,
    } as unknown as Blob;
    const bitmap = { width: 1, height: 1, close: vi.fn() };
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => bitmap),
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext(): { drawImage(): void } {
          return { drawImage: vi.fn() };
        }

        convertToBlob(): Promise<Blob> {
          return Promise.resolve(oversizedPng);
        }
      },
    );
    const source = new File([new Uint8Array([1])], "shot.jpg", { type: "image/jpeg" });

    await expect(
      forwardImagePaste(source, {
        requestId: "captured-request",
        hostLeaseId: "host-lease",
        tabId: "pane-1",
        operationKind: "webview-captured",
        isCurrent: () => true,
        postPreparation,
        settle,
      }),
    ).resolves.toBe(false);

    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(postPreparation).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledWith("drop");
  });

  it("drops stale granted work without encoding or posting a preparation", async () => {
    const blob = new File([new Uint8Array([0x89, 0x50])], "shot.png", { type: "image/png" });
    const postPreparation = vi.fn((_preparation: unknown) => true);
    const settle = vi.fn(() => true);

    await expect(
      forwardImagePaste(blob, {
        requestId: "captured-request",
        hostLeaseId: "host-lease",
        tabId: "pane-1",
        operationKind: "webview-captured",
        isCurrent: () => false,
        postPreparation,
        settle,
      }),
    ).resolves.toBe(false);

    expect(postPreparation).not.toHaveBeenCalled();
    expect(settle).toHaveBeenCalledWith("drop");
  });
});

describe("ensurePngBlob", () => {
  it("returns a PNG blob unchanged (no re-encode)", async () => {
    const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
    expect(await ensurePngBlob(png)).toBe(png);
  });

  it("falls back to the original blob when canvas APIs are unavailable / fail", async () => {
    // The test env lacks createImageBitmap/OffscreenCanvas; a real webview
    // re-encodes, but here the guarded fallback must return the input untouched.
    const jpeg = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });
    expect(await ensurePngBlob(jpeg)).toBe(jpeg);
  });
});

describe("base64ToBlob", () => {
  it("round-trips bytes with blobToBase64 and preserves the mime type", async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const b64 = await blobToBase64(new Blob([bytes]));
    const blob = base64ToBlob(b64, "image/png");
    expect(blob?.type).toBe("image/png");
    const out = new Uint8Array(await (blob as Blob).arrayBuffer());
    expect(Array.from(out)).toEqual(Array.from(bytes));
  });

  it("defaults the mime type to image/png", () => {
    expect(base64ToBlob("", "")?.type).toBe("image/png");
  });
});

describe("ImagePasteDeduper", () => {
  it("tracks handled state across reset", () => {
    const deduper = new ImagePasteDeduper();
    expect(deduper.wasHandled()).toBe(false);
    deduper.markHandled();
    expect(deduper.wasHandled()).toBe(true);
    deduper.reset();
    expect(deduper.wasHandled()).toBe(false);
  });
});
