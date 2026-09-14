import { describe, expect, it, vi } from "vitest";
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

function pending(coordinator: ClipboardImageRequestCoordinator): Map<string, { state: string; hostLeaseId?: string }> {
  return (
    coordinator as unknown as {
      pending: Map<string, { state: string; hostLeaseId?: string }>;
    }
  ).pending;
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

function acceptAndGrant(
  coordinator: ClipboardImageRequestCoordinator,
  requestId: string,
  tabId: string,
  operationKind: "webview-captured" | "os-clipboard-preview" | "os-clipboard-paste",
  hostLeaseId = `lease-${requestId}`,
): void {
  coordinator.handleAdmissionResult({
    type: "clipboardImageAdmissionResult",
    status: "accepted",
    requestId,
    hostLeaseId,
    tabId,
    operationKind,
  });
  coordinator.handleGrant({
    type: "clipboardImageGrant",
    requestId,
    hostLeaseId,
    tabId,
    operationKind,
  });
}

describe("ClipboardImageRequestCoordinator", () => {
  it("posts metadata-only admission and defers work until the matching grant", async () => {
    const { coordinator } = setup(["captured"]);
    const postMessage = vi.fn();
    const onGrant = vi.fn((grant) => {
      expect(grant.postPreparation({ type: "pasteClipboardImage", mimeType: "image/png", data: "bytes" })).toBe(true);
    });

    expect(coordinator.request("webview-captured", "tab-1", postMessage, onGrant)).toBe("captured");
    expect(postMessage).toHaveBeenCalledWith({
      type: "clipboardImageAdmission",
      requestId: "captured",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });
    expect(postMessage.mock.calls.flat()).not.toContainEqual(expect.objectContaining({ data: "bytes" }));
    expect(onGrant).not.toHaveBeenCalled();

    acceptAndGrant(coordinator, "captured", "tab-1", "webview-captured", "host-lease");
    await Promise.resolve();

    expect(onGrant).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenLastCalledWith({
      type: "pasteClipboardImage",
      requestId: "captured",
      hostLeaseId: "host-lease",
      tabId: "tab-1",
      mimeType: "image/png",
      data: "bytes",
    });
    expect(pending(coordinator).get("captured")?.state).toBe("preparing");
  });

  it("permits only one provisional unencoded item per webview", () => {
    const { coordinator } = setup(["one", "two", "three"]);
    const postMessage = vi.fn();

    expect(coordinator.request("webview-captured", "tab-1", postMessage, vi.fn())).toBe("one");
    expect(coordinator.request("os-clipboard-preview", "tab-2", postMessage, vi.fn())).toBeNull();

    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "one",
      hostLeaseId: "lease-one",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });
    expect(coordinator.request("os-clipboard-preview", "tab-2", postMessage, vi.fn())).toBe("two");
    expect([...pending(coordinator).values()].map((entry) => entry.state)).toEqual(["admitted", "provisional"]);
  });

  it("clears busy admission and ignores mismatched admission or grant identities", () => {
    const { coordinator } = setup(["request", "next"]);
    const postMessage = vi.fn();
    const onGrant = vi.fn();
    coordinator.request("os-clipboard-paste", "tab-1", postMessage, onGrant);

    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "request",
      hostLeaseId: "wrong",
      tabId: "other-tab",
      operationKind: "os-clipboard-paste",
    });
    coordinator.handleGrant({
      type: "clipboardImageGrant",
      requestId: "request",
      hostLeaseId: "wrong",
      tabId: "tab-1",
      operationKind: "os-clipboard-paste",
    });
    expect(onGrant).not.toHaveBeenCalled();
    expect(pending(coordinator).get("request")?.state).toBe("provisional");

    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "busy",
      requestId: "request",
      tabId: "tab-1",
      operationKind: "os-clipboard-paste",
    });
    expect(pending(coordinator)).toHaveLength(0);
    expect(coordinator.request("os-clipboard-preview", "tab-2", postMessage, vi.fn())).toBe("next");
  });

  it("turns pre-admission abandonment into a correlated drop after acceptance", () => {
    const { coordinator } = setup(["request"]);
    const postMessage = vi.fn();
    const onGrant = vi.fn();
    coordinator.request("webview-captured", "tab-1", postMessage, onGrant);

    expect(coordinator.abandon("request")).toBe(true);
    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "request",
      hostLeaseId: "lease-request",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });

    expect(postMessage).toHaveBeenLastCalledWith({
      type: "clipboardImageSettlement",
      requestId: "request",
      hostLeaseId: "lease-request",
      tabId: "tab-1",
      operationKind: "webview-captured",
      disposition: "drop",
    });
    expect(onGrant).not.toHaveBeenCalled();
    expect(pending(coordinator)).toHaveLength(0);
  });

  it("settles browser-only preview completion without posting a host preparation", async () => {
    const { coordinator } = setup(["preview"]);
    const postMessage = vi.fn();
    coordinator.request("os-clipboard-preview", "tab-1", postMessage, (grant) => {
      grant.settle("complete");
    });

    acceptAndGrant(coordinator, "preview", "tab-1", "os-clipboard-preview");
    await Promise.resolve();

    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "clipboardImageSettlement",
        requestId: "preview",
        disposition: "complete",
      }),
    );
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "requestClipboardImagePreview" }));
    expect(pending(coordinator)).toHaveLength(0);
  });

  it("enforces the exact admission-response deadline and clears every entry on disposal", () => {
    const first = setup(["first"]);
    const postFirst = vi.fn();
    first.coordinator.request("webview-captured", "tab-1", postFirst, vi.fn());
    first.setNow(CLIPBOARD_IMAGE_REQUEST_TTL_MS);
    first.coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "first",
      hostLeaseId: "lease-first",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });
    expect(pending(first.coordinator)).toHaveLength(0);

    const second = setup(["second"]);
    const postSecond = vi.fn();
    second.coordinator.request("os-clipboard-preview", "tab-2", postSecond, vi.fn());
    second.coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "second",
      hostLeaseId: "lease-second",
      tabId: "tab-2",
      operationKind: "os-clipboard-preview",
    });
    second.coordinator.dispose();
    expect(postSecond).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "clipboardImageSettlement", disposition: "drop" }),
    );
    expect(pending(second.coordinator)).toHaveLength(0);
    expect(second.scheduler.timers.every((timer) => timer.cleared)).toBe(true);
  });
});
