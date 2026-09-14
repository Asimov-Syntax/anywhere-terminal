// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as vscode from "vscode";
import { __resetAll, __setAppRoot, __setWorkspaceFolders } from "../../test/__mocks__/vscode";
import { mockExtensionContext } from "../../test/providerTestUtils";
import { mockPtySessions } from "../../test/sessionMocks";
import type {
  ClipboardImageAdmissionResultMessage,
  ClipboardImageGrantMessage,
  ClipboardImageRevocationMessage,
  ClipboardImageSettlementMessage,
  ExtensionToWebViewMessage,
  LeasedClipboardImageResultMessage,
} from "../../types/messages";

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

import {
  ClipboardImageOperationQueue,
  type ClipboardImageOperationScheduler,
} from "../../providers/ClipboardImageOperationQueue";
import { TerminalEditorProvider } from "../../providers/TerminalEditorProvider";
import { TerminalViewProvider } from "../../providers/TerminalViewProvider";
import { SessionManager, type TerminalInputAuthority } from "../../session/SessionManager";
import { ClipboardImageRequestCoordinator } from "./ClipboardImageRequestCoordinator";
import { createClipboardImageResultHandler } from "./TerminalCaptureOwnership";

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((resolvePromise) => (resolve = resolvePromise)), resolve };
}

function manualScheduler(time: { now: number }): {
  scheduler: ClipboardImageOperationScheduler;
  fireDue(): void;
} {
  const timers: Array<{ callback: () => void; dueAt: number; cleared: boolean }> = [];
  return {
    scheduler: {
      setTimeout(callback, delayMs) {
        const timer = { callback, dueAt: time.now + delayMs, cleared: false };
        timers.push(timer);
        return timer;
      },
      clearTimeout(timer) {
        (timer as { cleared: boolean }).cleared = true;
      },
    },
    fireDue() {
      for (const timer of timers) {
        if (!timer.cleared && timer.dueAt <= time.now) {
          timer.cleared = true;
          timer.callback();
        }
      }
    },
  };
}

interface WebviewClient {
  readonly coordinator: ClipboardImageRequestCoordinator;
  readonly postMessage: ReturnType<typeof vi.fn<(message: unknown) => void>>;
  readonly hostMessages: ExtensionToWebViewMessage[];
  readonly heldResults: LeasedClipboardImageResultMessage[];
  terminalId: string;
  holdResults: boolean;
  send(message: unknown): void;
  acceptHostMessage(message: unknown): Promise<boolean>;
}

function createClient(requestIds: string | string[]): WebviewClient {
  const ids = Array.isArray(requestIds) ? [...requestIds] : [requestIds];
  const coordinator = new ClipboardImageRequestCoordinator({ idFactory: () => ids.shift() ?? "unexpected-id" });
  const hostMessages: ExtensionToWebViewMessage[] = [];
  const heldResults: LeasedClipboardImageResultMessage[] = [];
  const postMessage = vi.fn<(message: unknown) => void>();
  const handleResult = createClipboardImageResultHandler({
    clipboardImageRequests: coordinator,
    getPastedImageStore: () => ({ add: vi.fn() }),
  });
  const client: WebviewClient = {
    coordinator,
    postMessage,
    hostMessages,
    heldResults,
    terminalId: "",
    holdResults: false,
    send: () => {},
    acceptHostMessage: async (message) => {
      const typed = message as ExtensionToWebViewMessage;
      hostMessages.push(typed);
      if (typed.type === "init") {
        client.terminalId = typed.tabs[0]?.id ?? "";
      } else if (typed.type === "clipboardImageAdmissionResult") {
        coordinator.handleAdmissionResult(typed);
      } else if (typed.type === "clipboardImageGrant") {
        coordinator.handleGrant(typed);
      } else if (typed.type === "clipboardImageRevocation") {
        coordinator.handleRevocation(typed);
      } else if (typed.type === "clipboardImageResult") {
        if (client.holdResults) {
          heldResults.push(typed);
        } else {
          handleResult(typed);
        }
      }
      return true;
    },
  };
  return client;
}

function connectClient(client: WebviewClient, handlers: Array<(message: unknown) => void>): void {
  client.send = (message) => {
    client.postMessage(message);
    for (const handler of handlers) {
      handler(message);
    }
  };
}

function createSidebarView(client: WebviewClient): {
  webviewView: vscode.WebviewView;
  handlers: Array<(message: unknown) => void>;
} {
  const handlers: Array<(message: unknown) => void> = [];
  const webviewView = {
    visible: true,
    viewType: "anywhereTerminal.sidebar",
    webview: {
      html: "",
      options: {},
      cspSource: "https://mock.csp.source",
      asWebviewUri: (uri: { fsPath: string }) => uri.fsPath,
      onDidReceiveMessage: (handler: (message: unknown) => void) => {
        handlers.push(handler);
        return { dispose: () => {} };
      },
      postMessage: (message: unknown) => client.acceptHostMessage(message),
    },
    onDidChangeVisibility: () => ({ dispose: () => {} }),
    onDidDispose: () => ({ dispose: () => {} }),
  } as unknown as vscode.WebviewView;
  return { webviewView, handlers };
}

function createQueue(sessionManager: SessionManager, events: string[]) {
  return new ClipboardImageOperationQueue<vscode.Webview, TerminalInputAuthority>({
    isTerminalAuthorityCurrent: (authority) => sessionManager.isTerminalInputAuthorityCurrent(authority),
    writeTerminalTrigger: (authority, trigger) => {
      const written = sessionManager.writeWithTerminalInputAuthority(authority, trigger);
      if (written) {
        events.push(`write:${trigger}`);
      }
      return written;
    },
  });
}

function requestCaptured(client: WebviewClient, data: string): string | null {
  return client.coordinator.request("webview-captured", client.terminalId, client.send, (grant) => {
    grant.postPreparation({ type: "pasteClipboardImage", mimeType: "image/png", data });
  });
}

function requestBrowserPreview(client: WebviewClient, onProbe: () => void): string | null {
  return client.coordinator.request("os-clipboard-preview", client.terminalId, client.send, (grant) => {
    onProbe();
    grant.settle("complete");
  });
}

beforeEach(() => {
  __resetAll();
  __setAppRoot("/mock/vscode/app");
  __setWorkspaceFolders([{ uri: { fsPath: "/mock/workspace" } }]);
  vi.clearAllMocks();
  mockPtySessions.length = 0;
  clipboardImageSyncMocks.handlePasteClipboardImage.mockResolvedValue(null);
  clipboardImageSyncMocks.handlePasteOsClipboardImage.mockResolvedValue(null);
  clipboardImageSyncMocks.readImageFromOsClipboard.mockResolvedValue(null);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("clipboard-image serialization", () => {
  it("commits two divergent provider panes before granting the successor", async () => {
    const events: string[] = [];
    const sessionManager = new SessionManager();
    const queue = createQueue(sessionManager, events);

    const editorClient = createClient("request-b");
    editorClient.holdResults = true;
    const vscodeApi = await import("vscode");
    const createPanel = vi.spyOn(vscodeApi.window, "createWebviewPanel");
    const editorDisposable = TerminalEditorProvider.createPanel(
      mockExtensionContext({ fsPath: "/mock/extension", workspaceState: undefined }),
      sessionManager,
      null,
      null,
      null,
      null,
      null,
      null,
      queue,
    );
    const panel = createPanel.mock.results[0].value as {
      webview: { postMessage(message: unknown): Promise<boolean> };
      __messageHandlers: Array<(message: unknown) => void>;
    };
    vi.spyOn(panel.webview, "postMessage").mockImplementation((message) => editorClient.acceptHostMessage(message));
    connectClient(editorClient, panel.__messageHandlers);
    editorClient.send({ type: "ready" });
    expect(editorClient.terminalId).not.toBe("");

    const sidebarClient = createClient("request-a");
    const sidebar = createSidebarView(sidebarClient);
    const sidebarProvider = new TerminalViewProvider(
      { fsPath: "/mock/extension" } as vscode.Uri,
      sessionManager,
      "sidebar",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      queue,
    );
    sidebarProvider.resolveWebviewView(
      sidebar.webviewView,
      {} as vscode.WebviewViewResolveContext,
      {} as vscode.CancellationToken,
    );
    connectClient(sidebarClient, sidebar.handlers);
    sidebarClient.terminalId = sessionManager.createSession("anywhereTerminal.sidebar", sidebar.webviewView.webview);

    const preparedB = deferred<{ trigger: string } | null>();
    const preparedA = deferred<{ trigger: string } | null>();
    clipboardImageSyncMocks.handlePasteClipboardImage.mockImplementation(
      (payload: { data: string }, context: { signal: AbortSignal }) => {
        events.push(`prepare:${payload.data}`);
        expect(context.signal).toBeInstanceOf(AbortSignal);
        return payload.data === "image-b" ? preparedB.promise : preparedA.promise;
      },
    );

    expect(requestCaptured(editorClient, "image-b")).toBe("request-b");
    await vi.waitFor(() => expect(events).toContain("prepare:image-b"));
    preparedB.resolve({ trigger: "trigger-b" });
    await vi.waitFor(() => expect(editorClient.heldResults).toHaveLength(1));

    expect(requestCaptured(sidebarClient, "image-a")).toBe("request-a");
    await vi.waitFor(() =>
      expect(
        sidebarClient.hostMessages.some(
          (message) => message.type === "clipboardImageAdmissionResult" && message.requestId === "request-a",
        ),
      ).toBe(true),
    );
    expect(sidebarClient.hostMessages.some((message) => message.type === "clipboardImageGrant")).toBe(false);
    expect(events).not.toContain("prepare:image-a");

    const editorWrite = vi.spyOn(sessionManager.getSession(editorClient.terminalId)!.pty, "write");
    const heldResult = editorClient.heldResults.shift();
    expect(heldResult).toBeDefined();
    createClipboardImageResultHandler({
      clipboardImageRequests: editorClient.coordinator,
      getPastedImageStore: () => ({ add: vi.fn() }),
    })(heldResult);

    await vi.waitFor(() => expect(events).toContain("prepare:image-a"));
    expect(events.indexOf("write:trigger-b")).toBeLessThan(events.indexOf("prepare:image-a"));
    expect(editorWrite).toHaveBeenCalledWith("trigger-b");

    const sidebarWrite = vi.spyOn(sessionManager.getSession(sidebarClient.terminalId)!.pty, "write");
    preparedA.resolve({ trigger: "trigger-a" });
    await vi.waitFor(() => expect(sidebarWrite).toHaveBeenCalledWith("trigger-a"));
    expect(editorWrite).toHaveBeenCalledTimes(1);
    expect(sidebarWrite).toHaveBeenCalledTimes(1);
    expect(queue.size).toBe(0);

    editorDisposable.dispose();
    queue.dispose();
    sessionManager.dispose();
  });

  it("starts a browser-only macOS preview after grant and adds no terminal trigger", async () => {
    const events: string[] = [];
    const sessionManager = new SessionManager();
    const queue = createQueue(sessionManager, events);
    const client = createClient(["blocker", "preview"]);
    const sidebar = createSidebarView(client);
    const provider = new TerminalViewProvider(
      { fsPath: "/mock/extension" } as vscode.Uri,
      sessionManager,
      "sidebar",
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      queue,
    );
    provider.resolveWebviewView(
      sidebar.webviewView,
      {} as vscode.WebviewViewResolveContext,
      {} as vscode.CancellationToken,
    );
    connectClient(client, sidebar.handlers);
    client.terminalId = sessionManager.createSession("anywhereTerminal.sidebar", sidebar.webviewView.webview);

    const blocker = deferred<{ trigger: string } | null>();
    clipboardImageSyncMocks.handlePasteClipboardImage.mockReturnValue(blocker.promise);
    expect(requestCaptured(client, "blocking-image")).toBe("blocker");
    await vi.waitFor(() => expect(clipboardImageSyncMocks.handlePasteClipboardImage).toHaveBeenCalledOnce());

    const probe = vi.fn();
    expect(requestBrowserPreview(client, probe)).toBe("preview");
    await vi.waitFor(() =>
      expect(
        client.hostMessages.some(
          (message) => message.type === "clipboardImageAdmissionResult" && message.requestId === "preview",
        ),
      ).toBe(true),
    );
    expect(probe).not.toHaveBeenCalled();

    blocker.resolve(null);
    await vi.waitFor(() => expect(probe).toHaveBeenCalledOnce());
    expect(client.hostMessages).toContainEqual(
      expect.objectContaining({ type: "clipboardImageGrant", requestId: "preview" }),
    );
    expect(events.filter((event) => event.startsWith("write:"))).toEqual([]);
    expect(clipboardImageSyncMocks.readImageFromOsClipboard).not.toHaveBeenCalled();
    expect(queue.size).toBe(0);

    queue.dispose();
    sessionManager.dispose();
  });

  it("retains a clock-skewed browser lease until correlated revocation is acknowledged", async () => {
    const hostTime = { now: 0 };
    const clientTime = { now: -60_000 };
    const hostTimers = manualScheduler(hostTime);
    const clientTimers = manualScheduler(clientTime);
    const clientMessages: unknown[] = [];
    const successorMessages: unknown[] = [];
    const probe = deferred<void>();
    const cache = vi.fn();
    let heldGrant: ClipboardImageGrantMessage | undefined;
    let heldRevocation: ClipboardImageRevocationMessage | undefined;
    let queue!: ClipboardImageOperationQueue<{ postMessage(message: unknown): Promise<boolean> }, { current: boolean }>;
    const origin = {
      async postMessage(message: unknown): Promise<boolean> {
        if ((message as { type?: string }).type === "clipboardImageAdmissionResult") {
          coordinator.handleAdmissionResult(message as ClipboardImageAdmissionResultMessage);
        } else if ((message as { type?: string }).type === "clipboardImageGrant") {
          heldGrant = message as ClipboardImageGrantMessage;
        } else if ((message as { type?: string }).type === "clipboardImageRevocation") {
          heldRevocation = message as ClipboardImageRevocationMessage;
        }
        return true;
      },
    };
    const successorOrigin = {
      async postMessage(message: unknown): Promise<boolean> {
        successorMessages.push(message);
        return true;
      },
    };
    const coordinator = new ClipboardImageRequestCoordinator({
      clock: () => clientTime.now,
      scheduler: clientTimers.scheduler,
      idFactory: () => "delayed-preview",
    });
    const send = (message: unknown): void => {
      clientMessages.push(message);
      if ((message as { type?: string }).type === "clipboardImageAdmission") {
        queue.admit({
          requestId: "delayed-preview",
          terminalId: "pane-a",
          operationKind: "os-clipboard-preview",
          origin,
          viewId: "view-a",
          terminalAuthority: { current: true },
        });
      } else if ((message as { type?: string }).type === "clipboardImageSettlement") {
        const settlement = message as ClipboardImageSettlementMessage;
        queue.settle({
          requestId: settlement.requestId,
          hostLeaseId: settlement.hostLeaseId,
          terminalId: settlement.tabId,
          operationKind: settlement.operationKind,
          disposition: settlement.disposition,
          origin,
          viewId: "view-a",
        });
      }
    };
    queue = new ClipboardImageOperationQueue({
      clock: () => hostTime.now,
      scheduler: hostTimers.scheduler,
      isTerminalAuthorityCurrent: (authority: { current: boolean }) => authority.current,
      writeTerminalTrigger: () => true,
    });
    coordinator.request("os-clipboard-preview", "pane-a", send, async (grant) => {
      await probe.promise;
      if (grant.isCurrent()) {
        cache();
        grant.settle("complete");
      }
    });
    await vi.waitFor(() => expect(heldGrant).toBeDefined());
    coordinator.handleGrant(heldGrant!);

    hostTime.now = 15_000;
    hostTimers.fireDue();
    queue.admit({
      requestId: "successor",
      terminalId: "pane-b",
      operationKind: "os-clipboard-preview",
      origin: successorOrigin,
      viewId: "view-b",
      terminalAuthority: { current: true },
    });
    await vi.waitFor(() => expect(queue.snapshots()[1]?.state).toBe("queued"));
    expect(queue.snapshots()).toMatchObject([
      { requestId: "delayed-preview", state: "revocation-pending" },
      { requestId: "successor", state: "queued" },
    ]);
    expect(successorMessages).not.toContainEqual(expect.objectContaining({ type: "clipboardImageGrant" }));

    coordinator.handleRevocation(heldRevocation!);
    await vi.waitFor(() =>
      expect(successorMessages).toContainEqual(expect.objectContaining({ type: "clipboardImageGrant" })),
    );
    probe.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(cache).not.toHaveBeenCalled();
    expect(clientMessages).toContainEqual(
      expect.objectContaining({ type: "clipboardImageSettlement", disposition: "drop" }),
    );
  });

  it("rejects foreign settlement and a replaced PTY before granting the successor", async () => {
    const events: string[] = [];
    const sessionManager = new SessionManager();
    const queue = createQueue(sessionManager, events);
    const originMessages: unknown[] = [];
    const origin = {
      postMessage: vi.fn(async (message: unknown) => {
        originMessages.push(message);
        return true;
      }),
    } as unknown as vscode.Webview;
    const foreignOrigin = { postMessage: vi.fn(async () => true) } as unknown as vscode.Webview;
    const viewId = "authority-view";
    const terminalId = sessionManager.createSession(viewId, origin);
    const staleAuthority = sessionManager.captureTerminalInputAuthority(terminalId, viewId, origin);
    expect(staleAuthority).not.toBeNull();

    const first = queue.admit({
      requestId: "stale-request",
      terminalId,
      operationKind: "webview-captured",
      origin,
      viewId,
      terminalAuthority: staleAuthority!,
    });
    expect(first.status).toBe("accepted");
    if (first.status !== "accepted") {
      throw new Error("first clipboard-image admission was unexpectedly busy");
    }
    await vi.waitFor(() => expect(queue.snapshots()[0]?.state).toBe("granted"));
    expect(
      queue.prepare(
        {
          requestId: "stale-request",
          hostLeaseId: first.hostLeaseId,
          terminalId,
          operationKind: "webview-captured",
          origin,
          viewId,
        },
        () => ({ operationKind: "webview-captured", outcome: "hit", trigger: "stale-trigger" }),
      ),
    ).toBe(true);
    await vi.waitFor(() => expect(queue.snapshots()[0]?.state).toBe("awaiting-settlement"));

    expect(
      queue.settle({
        requestId: "stale-request",
        hostLeaseId: first.hostLeaseId,
        terminalId,
        operationKind: "webview-captured",
        origin: foreignOrigin,
        viewId,
        disposition: "commit",
      }),
    ).toBe("ignored");
    expect(queue.size).toBe(1);

    const session = sessionManager.getSession(terminalId)!;
    const oldWrite = vi.spyOn(session.pty, "write");
    const replacementWrite = vi.fn();
    session.pty = { ...session.pty, write: replacementWrite } as unknown as typeof session.pty;
    session.inputIncarnation = Object.freeze({});
    const successorAuthority = sessionManager.captureTerminalInputAuthority(terminalId, viewId, origin);
    expect(successorAuthority).not.toBeNull();
    const successor = queue.admit({
      requestId: "successor",
      terminalId,
      operationKind: "os-clipboard-preview",
      origin,
      viewId,
      terminalAuthority: successorAuthority!,
    });
    expect(successor.status).toBe("accepted");
    expect(originMessages).not.toContainEqual(
      expect.objectContaining({ type: "clipboardImageGrant", requestId: "successor" }),
    );

    expect(
      queue.settle({
        requestId: "stale-request",
        hostLeaseId: first.hostLeaseId,
        terminalId,
        operationKind: "webview-captured",
        origin,
        viewId,
        disposition: "commit",
      }),
    ).toBe("authority-rejected");
    await vi.waitFor(() =>
      expect(originMessages).toContainEqual(
        expect.objectContaining({ type: "clipboardImageGrant", requestId: "successor" }),
      ),
    );
    expect(oldWrite).not.toHaveBeenCalled();
    expect(replacementWrite).not.toHaveBeenCalled();

    queue.dispose();
    sessionManager.dispose();
  });
});
