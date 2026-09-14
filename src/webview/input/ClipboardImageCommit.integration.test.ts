// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { __resetAll, __setAppRoot, __setWorkspaceFolders } from "../../test/__mocks__/vscode";
import { mockExtensionContext } from "../../test/providerTestUtils";
import { mockPtySessions } from "../../test/sessionMocks";
import type { ClipboardImageResultMessage, ExtensionToWebViewMessage } from "../../types/messages";

vi.mock("../../pty/PtyManager", async () => (await import("../../test/sessionMocks")).ptyManagerMock());
vi.mock("../../pty/PtySession", async () => (await import("../../test/sessionMocks")).ptySessionMock());
vi.mock("../../session/OutputBuffer", async () => (await import("../../test/sessionMocks")).outputBufferMock());
vi.mock("../../providers/openFileLink", () => ({ openFileLink: vi.fn(async () => {}) }));
vi.mock("../../providers/previewFileLink", () => ({
  previewFileLink: vi.fn(async () => ({
    type: "filePreviewResult",
    path: "test/path",
    requestId: "preview-request",
    status: "ok",
  })),
}));

const clipboardImageSyncMocks = vi.hoisted(() => ({
  handlePasteClipboardImage: vi.fn(),
  handlePasteOsClipboardImage: vi.fn(),
  readImageFromOsClipboard: vi.fn(),
}));

vi.mock("../../providers/clipboardImageSync", () => clipboardImageSyncMocks);

import { TerminalEditorProvider } from "../../providers/TerminalEditorProvider";
import { TerminalViewProvider } from "../../providers/TerminalViewProvider";
import { SessionManager } from "../../session/SessionManager";
import { createMessageRouter, type MessageHandlers } from "../messaging/MessageRouter";
import { ClipboardImageRequestCoordinator } from "./ClipboardImageRequestCoordinator";
import { createClipboardImageResultHandler } from "./TerminalCaptureOwnership";

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((resolvePromise) => (resolve = resolvePromise)), resolve };
}

function semanticModal(): HTMLElement {
  const modal = document.createElement("div");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  return modal;
}

function createCommitBoundary(requestIds: string[]) {
  const clipboardImageRequests = new ClipboardImageRequestCoordinator({
    idFactory: () => requestIds.shift() ?? "unexpected-id",
  });
  const addImage = vi.fn<(file: File) => void>();
  const postInput = vi.fn<(message: unknown) => void>();
  const route = createMessageRouter({
    onClipboardImageResult: createClipboardImageResultHandler({
      clipboardImageRequests,
      getPastedImageStore: () => ({ add: addImage }),
      postMessage: postInput,
    }),
  } as MessageHandlers);
  return { clipboardImageRequests, addImage, postInput, route };
}

function routeProviderResult(
  route: (message: ExtensionToWebViewMessage) => void,
): (message: unknown) => Promise<boolean> {
  return async (message) => {
    if ((message as { type?: string }).type === "clipboardImageResult") {
      route(message as ClipboardImageResultMessage);
    }
    return true;
  };
}

function createSidebarWebview(route: (message: ExtensionToWebViewMessage) => void): {
  webviewView: vscode.WebviewView;
  messageHandlers: Array<(message: unknown) => void>;
  postMessage: ReturnType<typeof vi.fn>;
} {
  const messageHandlers: Array<(message: unknown) => void> = [];
  const postMessage = vi.fn(routeProviderResult(route));
  const webviewView = {
    visible: true,
    viewType: "anywhereTerminal.sidebar",
    webview: {
      html: "",
      options: {},
      cspSource: "https://mock.csp.source",
      asWebviewUri: (uri: { fsPath: string }) => uri.fsPath,
      onDidReceiveMessage: (handler: (message: unknown) => void) => {
        messageHandlers.push(handler);
        return { dispose: () => {} };
      },
      postMessage,
    },
    onDidChangeVisibility: () => ({ dispose: () => {} }),
    onDidDispose: () => ({ dispose: () => {} }),
  } as unknown as vscode.WebviewView;
  return { webviewView, messageHandlers, postMessage };
}

function postToProvider(handlers: Array<(message: unknown) => void>, message: unknown): void {
  for (const handler of handlers) {
    handler(message);
  }
}

beforeEach(() => {
  __resetAll();
  __setAppRoot("/mock/vscode/app");
  __setWorkspaceFolders([{ uri: { fsPath: "/mock/workspace" } }]);
  vi.clearAllMocks();
  clipboardImageSyncMocks.handlePasteClipboardImage.mockResolvedValue(null);
  clipboardImageSyncMocks.handlePasteOsClipboardImage.mockResolvedValue(null);
  clipboardImageSyncMocks.readImageFromOsClipboard.mockResolvedValue(null);
  mockPtySessions.length = 0;
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("clipboard-image provider to webview commit boundary", () => {
  it("permanently denies editor hit results that return under modal ownership and settles editor misses", async () => {
    const commit = createCommitBoundary(["editor-hit", "editor-miss"]);
    const context = mockExtensionContext({ fsPath: "/mock/extension", workspaceState: undefined });
    const sessionManager = new SessionManager();
    const vscodeApi = await import("vscode");
    const createPanel = vi.spyOn(vscodeApi.window, "createWebviewPanel");
    const disposable = TerminalEditorProvider.createPanel(context, sessionManager);
    const panel = createPanel.mock.results[0].value as {
      webview: { postMessage(message: unknown): Promise<boolean> };
      __messageHandlers: Array<(message: unknown) => void>;
    };
    const providerPost = vi.spyOn(panel.webview, "postMessage").mockImplementation(routeProviderResult(commit.route));
    const preparation = deferred<{ trigger: string } | null>();
    clipboardImageSyncMocks.handlePasteClipboardImage.mockReturnValueOnce(preparation.promise);

    commit.clipboardImageRequests.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "editor-pane", mimeType: "image/png", data: "cG5n" },
      (message) => postToProvider(panel.__messageHandlers, message),
    );
    const modal = semanticModal();
    preparation.resolve({ trigger: "editor-trigger" });

    await vi.waitFor(() =>
      expect(providerPost).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageResult", requestId: "editor-hit", outcome: "hit" }),
      ),
    );
    expect(commit.addImage).not.toHaveBeenCalled();
    expect(commit.postInput).not.toHaveBeenCalled();

    modal.remove();
    commit.route(providerPost.mock.calls[0][0] as ClipboardImageResultMessage);
    expect(commit.addImage).not.toHaveBeenCalled();
    expect(commit.postInput).not.toHaveBeenCalled();

    const miss = deferred<{ mimeType: string; data: string } | null>();
    clipboardImageSyncMocks.readImageFromOsClipboard.mockReturnValueOnce(miss.promise);
    commit.clipboardImageRequests.postOsClipboardPreview(
      { type: "requestClipboardImagePreview", tabId: "editor-pane" },
      (message) => postToProvider(panel.__messageHandlers, message),
    );
    miss.resolve(null);
    await vi.waitFor(() =>
      expect(providerPost).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageResult", requestId: "editor-miss", outcome: "miss" }),
      ),
    );
    expect(commit.addImage).not.toHaveBeenCalled();
    expect(commit.postInput).not.toHaveBeenCalled();

    disposable.dispose();
    sessionManager.dispose();
  });

  it("returns a deferred sidebar hit only to its captured origin and settles replacement-view misses", async () => {
    const originCommit = createCommitBoundary(["sidebar-hit"]);
    const replacementCommit = createCommitBoundary(["sidebar-miss"]);
    const sessionManager = new SessionManager();
    const provider = new TerminalViewProvider({ fsPath: "/mock/extension" } as vscode.Uri, sessionManager, "sidebar");
    const origin = createSidebarWebview(originCommit.route);
    provider.resolveWebviewView(
      origin.webviewView,
      {} as vscode.WebviewViewResolveContext,
      {} as vscode.CancellationToken,
    );
    const preparation = deferred<{ mimeType: string; data: string; trigger: string } | null>();
    clipboardImageSyncMocks.handlePasteOsClipboardImage.mockReturnValueOnce(preparation.promise);

    originCommit.clipboardImageRequests.postOsClipboardPaste(
      { type: "pasteOsClipboardImage", tabId: "sidebar-pane" },
      (message) => postToProvider(origin.messageHandlers, message),
    );
    const replacement = createSidebarWebview(replacementCommit.route);
    provider.resolveWebviewView(
      replacement.webviewView,
      {} as vscode.WebviewViewResolveContext,
      {} as vscode.CancellationToken,
    );
    const modal = semanticModal();
    preparation.resolve({ mimeType: "image/png", data: "cG5n", trigger: "sidebar-trigger" });

    await vi.waitFor(() =>
      expect(origin.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageResult", requestId: "sidebar-hit", outcome: "hit" }),
      ),
    );
    expect(replacement.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "clipboardImageResult", requestId: "sidebar-hit" }),
    );
    expect(originCommit.addImage).not.toHaveBeenCalled();
    expect(originCommit.postInput).not.toHaveBeenCalled();

    modal.remove();
    originCommit.route(origin.postMessage.mock.calls[0][0] as ClipboardImageResultMessage);
    expect(originCommit.addImage).not.toHaveBeenCalled();
    expect(originCommit.postInput).not.toHaveBeenCalled();

    const miss = deferred<{ mimeType: string; data: string } | null>();
    clipboardImageSyncMocks.readImageFromOsClipboard.mockReturnValueOnce(miss.promise);
    replacementCommit.clipboardImageRequests.postOsClipboardPreview(
      { type: "requestClipboardImagePreview", tabId: "replacement-pane" },
      (message) => postToProvider(replacement.messageHandlers, message),
    );
    miss.resolve(null);
    await vi.waitFor(() =>
      expect(replacement.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageResult", requestId: "sidebar-miss", outcome: "miss" }),
      ),
    );
    expect(replacementCommit.addImage).not.toHaveBeenCalled();
    expect(replacementCommit.postInput).not.toHaveBeenCalled();

    sessionManager.dispose();
  });

  it("commits the Windows trigger when preview caching throws", () => {
    const coordinator = new ClipboardImageRequestCoordinator({ idFactory: () => "windows-cache-failure" });
    const postInput = vi.fn();
    const handleResult = createClipboardImageResultHandler({
      clipboardImageRequests: coordinator,
      getPastedImageStore: () => ({
        add: () => {
          throw new Error("object URL unavailable");
        },
      }),
      postMessage: postInput,
      hasActiveSemanticModal: () => false,
    });
    coordinator.postOsClipboardPaste({ type: "pasteOsClipboardImage", tabId: "windows-pane" }, vi.fn());

    expect(() =>
      handleResult({
        type: "clipboardImageResult",
        requestId: "windows-cache-failure",
        tabId: "windows-pane",
        operationKind: "os-clipboard-paste",
        outcome: "hit",
        mimeType: "image/png",
        data: "cG5n",
        trigger: "windows-trigger",
      }),
    ).not.toThrow();
    expect(postInput).toHaveBeenCalledWith({ type: "input", tabId: "windows-pane", data: "windows-trigger" });
  });
});
