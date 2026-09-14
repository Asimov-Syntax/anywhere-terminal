import { describe, expect, it, vi } from "vitest";
import type { ClipboardImageResultMessage } from "../../types/messages";
import {
  CLIPBOARD_IMAGE_REQUEST_TTL_MS,
  ClipboardImageRequestCoordinator,
  type ClipboardImageRequestScheduler,
} from "./ClipboardImageRequestCoordinator";

class Scheduler implements ClipboardImageRequestScheduler {
  readonly timers: Array<{ callback: () => void; delayMs: number; cleared: boolean }> = [];

  setTimeout(callback: () => void, delayMs: number): unknown {
    const timer = { callback, delayMs, cleared: false };
    this.timers.push(timer);
    return timer;
  }

  clearTimeout(timer: unknown): void {
    (timer as { cleared: boolean }).cleared = true;
  }
}

function pending(coordinator: ClipboardImageRequestCoordinator): Map<string, unknown> {
  return (coordinator as unknown as { pending: Map<string, unknown> }).pending;
}

function capturedResult(requestId = "request-1", tabId = "tab-1"): ClipboardImageResultMessage {
  return {
    type: "clipboardImageResult",
    requestId,
    tabId,
    operationKind: "webview-captured",
    outcome: "hit",
    trigger: "\x16",
  };
}

function setup(ids = ["request-1"]) {
  let now = 0;
  const scheduler = new Scheduler();
  const coordinator = new ClipboardImageRequestCoordinator({
    idFactory: () => ids.shift() ?? "unexpected-id",
    clock: () => now,
    scheduler,
  });
  return { coordinator, scheduler, setNow: (value: number) => (now = value) };
}

describe("ClipboardImageRequestCoordinator", () => {
  it("registers immediately before posting each correlated operation", () => {
    const { coordinator } = setup(["captured", "preview", "paste"]);
    const capturedPost = vi.fn((message) => expect(pending(coordinator).has(message.requestId)).toBe(true));
    const previewPost = vi.fn((message) => expect(pending(coordinator).has(message.requestId)).toBe(true));
    const pastePost = vi.fn((message) => expect(pending(coordinator).has(message.requestId)).toBe(true));

    expect(
      coordinator.postCapturedImage(
        { type: "pasteClipboardImage", tabId: "tab-1", mimeType: "image/png", data: "bytes" },
        capturedPost,
      ),
    ).toBe("captured");
    expect(
      coordinator.postOsClipboardPreview({ type: "requestClipboardImagePreview", tabId: "tab-2" }, previewPost),
    ).toBe("preview");
    expect(coordinator.postOsClipboardPaste({ type: "pasteOsClipboardImage", tabId: "tab-3" }, pastePost)).toBe(
      "paste",
    );

    expect(capturedPost).toHaveBeenCalledWith(expect.objectContaining({ requestId: "captured" }));
    expect(previewPost).toHaveBeenCalledWith(expect.objectContaining({ requestId: "preview" }));
    expect(pastePost).toHaveBeenCalledWith(expect.objectContaining({ requestId: "paste" }));
  });

  it("rejects an empty or duplicate live id without replacing the original entry", () => {
    const empty = setup([""]);
    const emptyPost = vi.fn();
    expect(
      empty.coordinator.postOsClipboardPreview({ type: "requestClipboardImagePreview", tabId: "tab-1" }, emptyPost),
    ).toBeNull();
    expect(emptyPost).not.toHaveBeenCalled();

    const { coordinator } = setup(["duplicate", "duplicate"]);
    const firstPost = vi.fn();
    const secondPost = vi.fn();

    coordinator.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "tab-1", mimeType: "image/png", data: "original-bytes" },
      firstPost,
    );
    expect(
      coordinator.postOsClipboardPreview({ type: "requestClipboardImagePreview", tabId: "tab-2" }, secondPost),
    ).toBeNull();

    expect(firstPost).toHaveBeenCalledTimes(1);
    expect(secondPost).not.toHaveBeenCalled();
    expect(coordinator.consume(capturedResult("duplicate"))).not.toBeNull();
  });

  it("leaves pending requests live after malformed, request, terminal, or kind mismatches", () => {
    const { coordinator } = setup();
    coordinator.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "tab-1", mimeType: "image/png", data: "bytes" },
      vi.fn(),
    );

    expect(
      coordinator.consume({ type: "clipboardImagePreview", tabId: "tab-1", mimeType: "image/png", data: "bytes" }),
    ).toBeNull();
    expect(coordinator.consume({ ...capturedResult(), requestId: "" })).toBeNull();
    expect(coordinator.consume({ ...capturedResult(), trigger: "" })).toBeNull();
    expect(coordinator.consume({ ...capturedResult(), trigger: 1 })).toBeNull();
    expect(coordinator.consume(capturedResult("other-request"))).toBeNull();
    expect(coordinator.consume(capturedResult("request-1", "other-tab"))).toBeNull();
    expect(
      coordinator.consume({
        type: "clipboardImageResult",
        requestId: "request-1",
        tabId: "tab-1",
        operationKind: "os-clipboard-preview",
        outcome: "miss",
      }),
    ).toBeNull();
    expect(coordinator.consume(capturedResult())).toEqual(capturedResult());
  });

  it("accepts a result at 14,999ms and refuses it at the exact 15,000ms boundary even if cleanup is delayed", () => {
    const first = setup(["first"]);
    first.coordinator.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "tab-1", mimeType: "image/png", data: "bytes" },
      vi.fn(),
    );
    first.setNow(CLIPBOARD_IMAGE_REQUEST_TTL_MS - 1);
    expect(first.coordinator.consume(capturedResult("first"))).not.toBeNull();

    const second = setup(["second"]);
    second.coordinator.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "tab-1", mimeType: "image/png", data: "bytes" },
      vi.fn(),
    );
    second.setNow(CLIPBOARD_IMAGE_REQUEST_TTL_MS);
    expect(second.coordinator.consume(capturedResult("second"))).toBeNull();
    expect(pending(second.coordinator)).toHaveLength(0);
  });

  it("consumes matching hit and miss results before any caller effect and makes replay inert", () => {
    const { coordinator, scheduler } = setup(["preview", "paste"]);
    coordinator.postOsClipboardPreview({ type: "requestClipboardImagePreview", tabId: "tab-1" }, vi.fn());
    const previewMiss: ClipboardImageResultMessage = {
      type: "clipboardImageResult",
      requestId: "preview",
      tabId: "tab-1",
      operationKind: "os-clipboard-preview",
      outcome: "miss",
    };
    expect(coordinator.consume(previewMiss)).toEqual(previewMiss);
    expect(scheduler.timers[0].cleared).toBe(true);
    expect(coordinator.consume(previewMiss)).toBeNull();

    coordinator.postOsClipboardPaste({ type: "pasteOsClipboardImage", tabId: "tab-2" }, vi.fn());
    const pasteHit: ClipboardImageResultMessage = {
      type: "clipboardImageResult",
      requestId: "paste",
      tabId: "tab-2",
      operationKind: "os-clipboard-paste",
      outcome: "hit",
      mimeType: "image/png",
      data: "image-bytes",
      trigger: "\x16",
    };
    expect(coordinator.consume(pasteHit)).toEqual(pasteHit);
    expect(scheduler.timers[1].cleared).toBe(true);
    expect(coordinator.consume(pasteHit)).toBeNull();
  });

  it("retains only bounded metadata and clears every timer and entry on disposal", () => {
    const { coordinator, scheduler } = setup(["one", "two"]);
    coordinator.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "tab-1", mimeType: "image/png", data: "secret-image-bytes" },
      vi.fn(),
    );
    coordinator.postOsClipboardPaste({ type: "pasteOsClipboardImage", tabId: "tab-2" }, vi.fn());

    expect([...pending(coordinator).values()]).toEqual([
      expect.objectContaining({
        requestId: "one",
        terminalId: "tab-1",
        operationKind: "webview-captured",
        expiresAt: CLIPBOARD_IMAGE_REQUEST_TTL_MS,
      }),
      expect.objectContaining({ requestId: "two", terminalId: "tab-2", operationKind: "os-clipboard-paste" }),
    ]);
    expect(JSON.stringify([...pending(coordinator).values()])).not.toContain("secret-image-bytes");

    coordinator.dispose();
    expect(pending(coordinator)).toHaveLength(0);
    expect(scheduler.timers.every((timer) => timer.cleared)).toBe(true);
  });
});
