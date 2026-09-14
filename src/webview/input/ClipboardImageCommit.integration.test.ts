// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ClipboardImageHostLeaseId,
  ClipboardImageOperationKind,
  LeasedClipboardImageResultMessage,
} from "../../types/messages";
import { createMessageRouter, type MessageHandlers } from "../messaging/MessageRouter";
import { ClipboardImageRequestCoordinator } from "./ClipboardImageRequestCoordinator";
import { createClipboardImageResultHandler } from "./TerminalCaptureOwnership";

function semanticModal(): HTMLElement {
  const modal = document.createElement("div");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  return modal;
}

function createCommitBoundary(requestIds: string[], addImage = vi.fn<(file: File) => void>()) {
  const clipboardImageRequests = new ClipboardImageRequestCoordinator({
    idFactory: () => requestIds.shift() ?? "unexpected-id",
  });
  const postMessage = vi.fn<(message: unknown) => void>();
  const route = createMessageRouter({
    onClipboardImageResult: createClipboardImageResultHandler({
      clipboardImageRequests,
      getPastedImageStore: () => ({ add: addImage }),
    }),
  } as MessageHandlers);
  return { clipboardImageRequests, addImage, postMessage, route };
}

type CommitBoundary = ReturnType<typeof createCommitBoundary>;

function requestAndGrant(
  boundary: CommitBoundary,
  operationKind: ClipboardImageOperationKind,
  tabId: string,
  hostLeaseId: ClipboardImageHostLeaseId,
): string {
  const requestId = boundary.clipboardImageRequests.request(operationKind, tabId, boundary.postMessage, (grant) => {
    if (operationKind === "webview-captured") {
      grant.postPreparation({ type: "pasteClipboardImage", mimeType: "image/png", data: "cG5n" });
    } else if (operationKind === "os-clipboard-preview") {
      grant.postPreparation({ type: "requestClipboardImagePreview" });
    } else {
      grant.postPreparation({ type: "pasteOsClipboardImage" });
    }
  });
  if (!requestId) {
    throw new Error("clipboard-image request was not admitted locally");
  }
  boundary.clipboardImageRequests.handleAdmissionResult({
    type: "clipboardImageAdmissionResult",
    status: "accepted",
    requestId,
    hostLeaseId,
    tabId,
    operationKind,
  });
  boundary.clipboardImageRequests.handleGrant({
    type: "clipboardImageGrant",
    requestId,
    hostLeaseId,
    tabId,
    operationKind,
    expiresAt: Date.now() + 15_000,
  });
  return requestId;
}

function routeResult(boundary: CommitBoundary, result: LeasedClipboardImageResultMessage): void {
  boundary.route(result);
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("clipboard-image commit boundary", () => {
  it("drops a leased hit while modal ownership is active and makes replay inert", () => {
    const boundary = createCommitBoundary(["captured"]);
    const requestId = requestAndGrant(boundary, "webview-captured", "editor-pane", "lease-captured");
    const result: LeasedClipboardImageResultMessage = {
      type: "clipboardImageResult",
      requestId,
      hostLeaseId: "lease-captured",
      tabId: "editor-pane",
      operationKind: "webview-captured",
      outcome: "hit",
      trigger: "editor-trigger",
    };
    const modal = semanticModal();

    routeResult(boundary, result);
    expect(boundary.postMessage).toHaveBeenLastCalledWith({
      type: "clipboardImageSettlement",
      requestId,
      hostLeaseId: "lease-captured",
      tabId: "editor-pane",
      operationKind: "webview-captured",
      disposition: "drop",
    });

    modal.remove();
    routeResult(boundary, result);
    expect(boundary.postMessage).toHaveBeenCalledTimes(3);
    expect(boundary.addImage).not.toHaveBeenCalled();
  });

  it("does not let a reused request id consume another boundary's host lease", () => {
    const origin = createCommitBoundary(["same-request"]);
    const replacement = createCommitBoundary(["same-request"]);
    requestAndGrant(origin, "os-clipboard-preview", "origin-pane", "origin-lease");
    requestAndGrant(replacement, "os-clipboard-preview", "replacement-pane", "replacement-lease");
    const originResult: LeasedClipboardImageResultMessage = {
      type: "clipboardImageResult",
      requestId: "same-request",
      hostLeaseId: "origin-lease",
      tabId: "origin-pane",
      operationKind: "os-clipboard-preview",
      outcome: "miss",
    };

    routeResult(replacement, originResult);
    expect(replacement.postMessage).toHaveBeenCalledTimes(2);

    routeResult(origin, originResult);
    expect(origin.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "clipboardImageSettlement", disposition: "complete" }),
    );
  });

  it("commits a Windows hit even when preview caching throws", () => {
    const boundary = createCommitBoundary(
      ["windows"],
      vi.fn(() => {
        throw new Error("object URL unavailable");
      }),
    );
    const requestId = requestAndGrant(boundary, "os-clipboard-paste", "windows-pane", "windows-lease");

    expect(() =>
      routeResult(boundary, {
        type: "clipboardImageResult",
        requestId,
        hostLeaseId: "windows-lease",
        tabId: "windows-pane",
        operationKind: "os-clipboard-paste",
        outcome: "hit",
        mimeType: "image/png",
        data: "cG5n",
        trigger: "windows-trigger",
      }),
    ).not.toThrow();
    expect(boundary.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "clipboardImageSettlement", disposition: "commit" }),
    );
  });
});
