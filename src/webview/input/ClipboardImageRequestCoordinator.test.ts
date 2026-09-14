import { describe, expect, it, vi } from "vitest";
import { MAX_PASTE_IMAGE_BYTES } from "../../shared/imagePasteTrigger";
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

  it("invalidates delayed browser work through correlated host revocation", async () => {
    const { coordinator, setNow } = setup(["preview"]);
    const postMessage = vi.fn();
    let resolveProbe!: () => void;
    const probe = new Promise<void>((resolve) => {
      resolveProbe = resolve;
    });
    const cache = vi.fn();
    coordinator.request("os-clipboard-preview", "tab-1", postMessage, async (grant) => {
      await probe;
      if (grant.isCurrent()) {
        cache();
      }
    });
    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "preview",
      hostLeaseId: "host-lease",
      tabId: "tab-1",
      operationKind: "os-clipboard-preview",
    });
    setNow(-45_000);
    coordinator.handleGrant({
      type: "clipboardImageGrant",
      requestId: "preview",
      hostLeaseId: "host-lease",
      tabId: "tab-1",
      operationKind: "os-clipboard-preview",
    });
    coordinator.handleRevocation({
      type: "clipboardImageRevocation",
      requestId: "preview",
      hostLeaseId: "host-lease",
      tabId: "tab-1",
      operationKind: "os-clipboard-preview",
    });

    resolveProbe();
    await Promise.resolve();
    await Promise.resolve();

    expect(cache).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "clipboardImageSettlement", hostLeaseId: "host-lease", disposition: "drop" }),
    );
    expect(pending(coordinator)).toHaveLength(0);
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

  it("clears rejected admission so another pane can request immediately", () => {
    const { coordinator } = setup(["rejected", "next"]);
    const postMessage = vi.fn();
    coordinator.request("webview-captured", "exited-pane", postMessage, vi.fn());

    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "rejected",
      requestId: "rejected",
      tabId: "exited-pane",
      operationKind: "webview-captured",
    });

    expect(pending(coordinator)).toHaveLength(0);
    expect(coordinator.request("os-clipboard-preview", "live-pane", postMessage, vi.fn())).toBe("next");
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

  it("keeps an expired admitted tombstone to reject a late host grant", () => {
    const { coordinator, scheduler, setNow } = setup(["queued"]);
    const postMessage = vi.fn();
    const onGrant = vi.fn();
    coordinator.request("webview-captured", "tab-1", postMessage, onGrant);
    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "queued",
      hostLeaseId: "lease-queued",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });

    setNow(CLIPBOARD_IMAGE_REQUEST_TTL_MS);
    scheduler.timers.at(-1)?.callback();
    expect(pending(coordinator).get("queued")?.state).toBe("abandoned-admitted");

    coordinator.handleGrant({
      type: "clipboardImageGrant",
      requestId: "queued",
      hostLeaseId: "lease-queued",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });

    expect(onGrant).not.toHaveBeenCalled();
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "clipboardImageSettlement", disposition: "drop" }),
    );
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

  it("validates image payloads before consuming and settles each valid result once", () => {
    const { coordinator } = setup(["preview"]);
    const postMessage = vi.fn();
    coordinator.request("os-clipboard-preview", "tab-1", postMessage, (grant) => {
      grant.postPreparation({ type: "requestClipboardImagePreview" });
    });
    acceptAndGrant(coordinator, "preview", "tab-1", "os-clipboard-preview", "lease-preview");
    const identity = {
      type: "clipboardImageResult" as const,
      requestId: "preview",
      hostLeaseId: "lease-preview",
      tabId: "tab-1",
      operationKind: "os-clipboard-preview" as const,
      outcome: "hit" as const,
      mimeType: "image/png",
    };

    expect(coordinator.consume({ ...identity, data: "%%%" })).toBeNull();
    expect(pending(coordinator).get("preview")?.state).toBe("preparing");

    const valid = { ...identity, data: "cG5n" };
    expect(coordinator.consume(valid)).toBe(valid);
    expect(coordinator.consume(valid)).toBeNull();
    expect(coordinator.settleResult(valid, "complete")).toBe(true);
    expect(coordinator.settleResult(valid, "complete")).toBe(false);
    expect(postMessage).toHaveBeenCalledTimes(3);
  });

  it("rejects decoded image payloads above 20 MiB without decoding them", () => {
    const { coordinator } = setup(["preview"]);
    const postMessage = vi.fn();
    coordinator.request("os-clipboard-preview", "tab-1", postMessage, (grant) => {
      grant.postPreparation({ type: "requestClipboardImagePreview" });
    });
    acceptAndGrant(coordinator, "preview", "tab-1", "os-clipboard-preview", "lease-preview");
    const atobSpy = vi.spyOn(globalThis, "atob");
    const oversizedBase64 = "A".repeat(Math.ceil((MAX_PASTE_IMAGE_BYTES + 1) / 3) * 4);

    expect(
      coordinator.consume({
        type: "clipboardImageResult",
        requestId: "preview",
        hostLeaseId: "lease-preview",
        tabId: "tab-1",
        operationKind: "os-clipboard-preview",
        outcome: "hit",
        mimeType: "image/png",
        data: oversizedBase64,
      }),
    ).toBeNull();
    expect(atobSpy).not.toHaveBeenCalled();
    expect(pending(coordinator).get("preview")?.state).toBe("preparing");
  });

  it("fires abandonment at 15,000 ms and stale same-id callbacks cannot consume a replacement", () => {
    const { coordinator, scheduler } = setup(["same", "same"]);
    const postMessage = vi.fn();
    const firstAbandoned = vi.fn();
    const replacementAbandoned = vi.fn();
    coordinator.request(
      "webview-captured",
      "tab-1",
      postMessage,
      (grant) => {
        grant.settle("drop");
      },
      firstAbandoned,
    );
    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "same",
      hostLeaseId: "lease-one",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });
    const staleTimer = scheduler.timers.at(-1)!;
    expect(staleTimer.delayMs).toBe(CLIPBOARD_IMAGE_REQUEST_TTL_MS);
    coordinator.handleGrant({
      type: "clipboardImageGrant",
      requestId: "same",
      hostLeaseId: "lease-one",
      tabId: "tab-1",
      operationKind: "webview-captured",
    });

    coordinator.request("os-clipboard-preview", "tab-2", postMessage, vi.fn(), replacementAbandoned);
    coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "same",
      hostLeaseId: "lease-two",
      tabId: "tab-2",
      operationKind: "os-clipboard-preview",
    });
    staleTimer.callback();

    expect(firstAbandoned).not.toHaveBeenCalled();
    expect(replacementAbandoned).not.toHaveBeenCalled();
    expect(pending(coordinator).get("same")).toEqual(
      expect.objectContaining({ state: "admitted", hostLeaseId: "lease-two" }),
    );

    scheduler.timers.at(-1)!.callback();
    expect(replacementAbandoned).toHaveBeenCalledOnce();
    expect(pending(coordinator).get("same")?.state).toBe("abandoned-admitted");

    coordinator.handleRevocation({
      type: "clipboardImageRevocation",
      requestId: "same",
      hostLeaseId: "lease-two",
      tabId: "tab-2",
      operationKind: "os-clipboard-preview",
    });
    expect(pending(coordinator)).toHaveLength(0);
    expect(postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ hostLeaseId: "lease-two", disposition: "drop" }),
    );
  });
});
