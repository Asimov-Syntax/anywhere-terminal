// src/providers/TerminalEditorProvider.test.ts — Unit tests for TerminalEditorProvider
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __fireConfigChange,
  __resetAll,
  __setAppRoot,
  __setConfigValues,
  __setWorkspaceFolders,
} from "../test/__mocks__/vscode";
import { mockPtySessions } from "../test/sessionMocks";

vi.mock("../pty/PtyManager", async () => (await import("../test/sessionMocks")).ptyManagerMock());
vi.mock("../pty/PtySession", async () => (await import("../test/sessionMocks")).ptySessionMock());
vi.mock("../session/OutputBuffer", async () => (await import("../test/sessionMocks")).outputBufferMock());

vi.mock("./openFileLink", () => ({
  openFileLink: vi.fn(async () => {}),
}));

const clipboardImageSyncMocks = vi.hoisted(() => ({
  handlePasteClipboardImage: vi.fn(),
  handlePasteOsClipboardImage: vi.fn(),
  readImageFromOsClipboard: vi.fn(),
}));

vi.mock("./clipboardImageSync", () => clipboardImageSyncMocks);

import type * as vscode from "vscode";
import { SessionManager, type TerminalInputAuthority } from "../session/SessionManager";
import { mockExtensionContext } from "../test/providerTestUtils";
import { ClipboardImageOperationQueue } from "./ClipboardImageOperationQueue";
import { FileTreeHost } from "./fileTreeHost";
import { openFileLink } from "./openFileLink";
import { TerminalEditorProvider } from "./TerminalEditorProvider";

// ─── Test Setup ─────────────────────────────────────────────────────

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
  vi.restoreAllMocks();
});

// ─── Helper ─────────────────────────────────────────────────────────

function createMockContext() {
  return mockExtensionContext({ fsPath: "/mock/extension", workspaceState: undefined });
}

function createClipboardImageQueue(sm: SessionManager) {
  return new ClipboardImageOperationQueue<vscode.Webview, TerminalInputAuthority>({
    isTerminalAuthorityCurrent: (authority) => sm.isTerminalInputAuthorityCurrent(authority),
    writeTerminalTrigger: (authority, trigger) => sm.writeWithTerminalInputAuthority(authority, trigger),
  });
}

function createPanelWithClipboardQueue(
  context: ReturnType<typeof createMockContext>,
  sm: SessionManager,
  queue: ReturnType<typeof createClipboardImageQueue>,
): void {
  TerminalEditorProvider.createPanel(context, sm, null, null, null, null, null, null, queue);
}

function acceptedHostLeaseId(postMessageSpy: ReturnType<typeof vi.fn>, requestId: string): string {
  for (const [value] of postMessageSpy.mock.calls) {
    const message = value as {
      type?: unknown;
      status?: unknown;
      requestId?: unknown;
      hostLeaseId?: unknown;
    };
    if (
      message.type === "clipboardImageAdmissionResult" &&
      message.status === "accepted" &&
      message.requestId === requestId &&
      typeof message.hostLeaseId === "string"
    ) {
      return message.hostLeaseId;
    }
  }
  throw new Error(`missing accepted admission for ${requestId}`);
}

// ─── createPanel ────────────────────────────────────────────────────

describe("TerminalEditorProvider.createPanel", () => {
  it("returns a Disposable", () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const disposable = TerminalEditorProvider.createPanel(ctx, sm);

    expect(disposable).toBeDefined();
    expect(typeof disposable.dispose).toBe("function");

    sm.dispose();
  });

  it("creates a panel that responds to ready message by sending init", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();

    // Spy on createWebviewPanel to capture the panel
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(ctx, sm);

    expect(createSpy).toHaveBeenCalledWith(
      "anywhereTerminal.editor",
      "Terminal",
      expect.anything(),
      expect.objectContaining({
        enableScripts: true,
        retainContextWhenHidden: true,
      }),
    );

    sm.dispose();
  });

  it("sets data-terminal-location=editor in HTML", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();

    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(ctx, sm);

    // The panel's webview.html should contain the location attribute
    const panel = createSpy.mock.results[0].value;
    expect(panel.webview.html).toContain('data-terminal-location="editor"');

    sm.dispose();
  });

  it("sets CSP with nonce in HTML", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();

    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(ctx, sm);

    const panel = createSpy.mock.results[0].value;
    expect(panel.webview.html).toContain("Content-Security-Policy");
    expect(panel.webview.html).toMatch(/nonce-[a-f0-9]{32}/);

    sm.dispose();
  });

  it("spawns PTY on ready message and sends init", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();

    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(ctx, sm);

    const panel = createSpy.mock.results[0].value;
    const postMessageSpy = vi.spyOn(panel.webview, "postMessage");

    // Simulate webview sending 'ready'
    for (const handler of panel.__messageHandlers) {
      handler({ type: "ready" });
    }

    // Should have sent 'init' message
    expect(postMessageSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "init",
        tabs: expect.arrayContaining([
          expect.objectContaining({
            name: "Terminal 1",
            isActive: true,
          }),
        ]),
        config: expect.objectContaining({
          fontSize: 14,
          cursorBlink: true,
          scrollback: 10000,
        }),
      }),
    );

    sm.dispose();
  });

  it("cleans up PTY on panel dispose", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();

    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(ctx, sm);

    const panel = createSpy.mock.results[0].value;

    // Trigger ready to create PTY session
    for (const handler of panel.__messageHandlers) {
      handler({ type: "ready" });
    }

    // Dispose the panel — should not throw
    expect(() => panel.dispose()).not.toThrow();

    sm.dispose();
  });

  it("creates independent panels on multiple invocations", () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const d1 = TerminalEditorProvider.createPanel(ctx, sm);
    const d2 = TerminalEditorProvider.createPanel(ctx, sm);

    expect(d1).not.toBe(d2);

    // Clean up
    d1.dispose();
    d2.dispose();
    sm.dispose();
  });

  it("forwards an openFile message to openFileLink with the expected deps shape", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(ctx, sm);

    const panel = createSpy.mock.results[0].value;
    // Initialize session via ready
    for (const handler of panel.__messageHandlers) {
      handler({ type: "ready" });
    }

    (openFileLink as unknown as ReturnType<typeof vi.fn>).mockClear();

    const openFileMsg = {
      type: "openFile" as const,
      path: "src/foo.ts",
      sessionId: "sess-EDITOR",
      line: 7,
    };
    for (const handler of panel.__messageHandlers) {
      handler(openFileMsg);
    }

    expect(openFileLink).toHaveBeenCalledTimes(1);
    const [msgArg, depsArg] = (openFileLink as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(msgArg).toEqual(openFileMsg);
    expect(depsArg).toEqual(
      expect.objectContaining({
        getInitialCwd: expect.any(Function),
        getCurrentCwd: expect.any(Function),
        getLiveCwd: expect.any(Function),
        stat: expect.any(Function),
        findFiles: expect.any(Function),
        showWarning: expect.any(Function),
        showTextDocument: expect.any(Function),
        showQuickPick: expect.any(Function),
      }),
    );

    sm.dispose();
  });

  it("delegates all file-tree path action messages to FileTreeHost", async () => {
    const spy = vi.spyOn(FileTreeHost.prototype, "handleMessage").mockReturnValue(true);
    const ctx = createMockContext();
    const sm = new SessionManager();
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(ctx, sm);
    const panel = createSpy.mock.results[0].value;

    const messages = [
      { type: "file-tree-reveal-in-os", rootGeneration: 0, path: "/mock/workspace/a.ts" },
      { type: "file-tree-copy-path", rootGeneration: 0, path: "/mock/workspace/a.ts" },
      { type: "file-tree-copy-relative-path", rootGeneration: 0, path: "/mock/workspace/a.ts" },
      { type: "file-tree-delete", rootGeneration: 0, path: "/mock/workspace/a.ts" },
    ] as const;

    for (const msg of messages) {
      for (const handler of panel.__messageHandlers) {
        handler(msg);
      }
    }

    expect(spy).toHaveBeenCalledTimes(4);
    expect(spy.mock.calls.map(([msg]) => (msg as { type: string }).type)).toEqual(messages.map((msg) => msg.type));

    sm.dispose();
  });
});

describe("TerminalEditorProvider: correlated clipboard-image preparation", () => {
  it("returns a captured-image hit without writing the session after async preparation", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const writeToSession = vi.spyOn(sm, "writeToSession");
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");
    TerminalEditorProvider.createPanel(ctx, sm);
    const panel = createSpy.mock.results[0].value;
    const postMessageSpy = vi.spyOn(panel.webview, "postMessage");
    let resolvePreparation!: (value: { trigger: string } | null) => void;
    clipboardImageSyncMocks.handlePasteClipboardImage.mockReturnValue(
      new Promise((resolve) => {
        resolvePreparation = resolve;
      }),
    );

    for (const handler of panel.__messageHandlers) {
      handler({
        type: "pasteClipboardImage",
        requestId: "captured-request",
        tabId: "session-a",
        mimeType: "image/png",
        data: "cG5n",
      });
    }
    expect(writeToSession).not.toHaveBeenCalled();

    resolvePreparation({ trigger: "\x16" });
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith({
        type: "clipboardImageResult",
        requestId: "captured-request",
        tabId: "session-a",
        operationKind: "webview-captured",
        outcome: "hit",
        trigger: "\x16",
      }),
    );
    expect(writeToSession).not.toHaveBeenCalled();
    sm.dispose();
  });

  it("returns exact correlated preview hits and Windows-paste misses", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");
    TerminalEditorProvider.createPanel(ctx, sm);
    const panel = createSpy.mock.results[0].value;
    const postMessageSpy = vi.spyOn(panel.webview, "postMessage");
    clipboardImageSyncMocks.readImageFromOsClipboard.mockResolvedValue({ mimeType: "image/png", data: "cG5n" });

    for (const handler of panel.__messageHandlers) {
      handler({ type: "requestClipboardImagePreview", requestId: "preview-request", tabId: "session-a" });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith({
        type: "clipboardImageResult",
        requestId: "preview-request",
        tabId: "session-a",
        operationKind: "os-clipboard-preview",
        outcome: "hit",
        mimeType: "image/png",
        data: "cG5n",
      }),
    );

    for (const handler of panel.__messageHandlers) {
      handler({ type: "pasteOsClipboardImage", requestId: "windows-request", tabId: "session-a" });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith({
        type: "clipboardImageResult",
        requestId: "windows-request",
        tabId: "session-a",
        operationKind: "os-clipboard-paste",
        outcome: "miss",
      }),
    );
    sm.dispose();
  });

  it("requires non-empty request and terminal ids for every clipboard-image request kind", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");
    TerminalEditorProvider.createPanel(ctx, sm);
    const panel = createSpy.mock.results[0].value;
    const postMessageSpy = vi.spyOn(panel.webview, "postMessage");

    for (const handler of panel.__messageHandlers) {
      handler({ type: "pasteClipboardImage", requestId: "", tabId: "session-a", data: "cG5n" });
      handler({ type: "requestClipboardImagePreview", requestId: "", tabId: "session-a" });
      handler({ type: "pasteOsClipboardImage", requestId: "", tabId: "session-a" });
      handler({ type: "pasteClipboardImage", requestId: "captured", tabId: "", data: "cG5n" });
      handler({ type: "requestClipboardImagePreview", requestId: "preview", tabId: "" });
      handler({ type: "pasteOsClipboardImage", requestId: "paste", tabId: "" });
    }

    expect(clipboardImageSyncMocks.handlePasteClipboardImage).not.toHaveBeenCalled();
    expect(clipboardImageSyncMocks.readImageFromOsClipboard).not.toHaveBeenCalled();
    expect(clipboardImageSyncMocks.handlePasteOsClipboardImage).not.toHaveBeenCalled();
    expect(postMessageSpy).not.toHaveBeenCalled();
    sm.dispose();
  });

  it("routes preview and OS-paste operations through the shared queue", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const queue = createClipboardImageQueue(sm);
    const vscodeModule = await import("vscode");
    const createSpy = vi.spyOn(vscodeModule.window, "createWebviewPanel");
    createPanelWithClipboardQueue(ctx, sm, queue);
    const panel = createSpy.mock.results[0].value;
    const postMessageSpy = vi.spyOn(panel.webview, "postMessage");
    for (const handler of panel.__messageHandlers) {
      handler({ type: "ready" });
    }
    await vi.waitFor(() => expect(mockPtySessions).toHaveLength(1));
    const tabId = mockPtySessions[0].id;
    const write = vi.spyOn(sm.getSession(tabId)!.pty, "write");
    clipboardImageSyncMocks.readImageFromOsClipboard.mockResolvedValue({ mimeType: "image/png", data: "cG5n" });
    clipboardImageSyncMocks.handlePasteOsClipboardImage.mockResolvedValue({
      mimeType: "image/png",
      data: "cG5n",
      trigger: "\x16",
    });

    for (const handler of panel.__messageHandlers) {
      handler({
        type: "clipboardImageAdmission",
        requestId: "queued-preview",
        tabId,
        operationKind: "os-clipboard-preview",
      });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageGrant", requestId: "queued-preview" }),
      ),
    );
    const previewHostLeaseId = acceptedHostLeaseId(postMessageSpy, "queued-preview");
    for (const handler of panel.__messageHandlers) {
      handler({
        type: "requestClipboardImagePreview",
        requestId: "queued-preview",
        hostLeaseId: previewHostLeaseId,
        tabId,
      });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "clipboardImageResult",
          requestId: "queued-preview",
          hostLeaseId: previewHostLeaseId,
          outcome: "hit",
        }),
      ),
    );
    for (const handler of panel.__messageHandlers) {
      handler({
        type: "clipboardImageSettlement",
        requestId: "queued-preview",
        hostLeaseId: previewHostLeaseId,
        tabId,
        operationKind: "os-clipboard-preview",
        disposition: "complete",
      });
      handler({
        type: "clipboardImageAdmission",
        requestId: "queued-os-paste",
        tabId,
        operationKind: "os-clipboard-paste",
      });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageGrant", requestId: "queued-os-paste" }),
      ),
    );
    const pasteHostLeaseId = acceptedHostLeaseId(postMessageSpy, "queued-os-paste");
    for (const handler of panel.__messageHandlers) {
      handler({
        type: "pasteOsClipboardImage",
        requestId: "queued-os-paste",
        hostLeaseId: pasteHostLeaseId,
        tabId,
      });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "clipboardImageResult",
          requestId: "queued-os-paste",
          hostLeaseId: pasteHostLeaseId,
          outcome: "hit",
        }),
      ),
    );
    for (const handler of panel.__messageHandlers) {
      handler({
        type: "clipboardImageSettlement",
        requestId: "queued-os-paste",
        hostLeaseId: pasteHostLeaseId,
        tabId,
        operationKind: "os-clipboard-paste",
        disposition: "commit",
      });
    }

    expect(clipboardImageSyncMocks.readImageFromOsClipboard).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(clipboardImageSyncMocks.handlePasteOsClipboardImage).toHaveBeenCalledWith(
      tabId,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(write).toHaveBeenCalledWith("\x16");
    expect(queue.size).toBe(0);

    clipboardImageSyncMocks.handlePasteClipboardImage.mockResolvedValue(null);
    for (const handler of panel.__messageHandlers) {
      handler({
        type: "clipboardImageAdmission",
        requestId: "failed-captured",
        tabId,
        operationKind: "webview-captured",
      });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageGrant", requestId: "failed-captured" }),
      ),
    );
    const failedHostLeaseId = acceptedHostLeaseId(postMessageSpy, "failed-captured");
    for (const handler of panel.__messageHandlers) {
      handler({
        type: "pasteClipboardImage",
        requestId: "failed-captured",
        hostLeaseId: failedHostLeaseId,
        tabId,
        mimeType: "image/png",
        data: "cG5n",
      });
    }
    await vi.waitFor(() =>
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "clipboardImageResult",
          requestId: "failed-captured",
          hostLeaseId: failedHostLeaseId,
          outcome: "miss",
        }),
      ),
    );
    for (const handler of panel.__messageHandlers) {
      handler({
        type: "clipboardImageSettlement",
        requestId: "failed-captured",
        hostLeaseId: failedHostLeaseId,
        tabId,
        operationKind: "webview-captured",
        disposition: "commit",
      });
    }
    expect(write).toHaveBeenCalledTimes(1);
    sm.dispose();
  });

  it("cancels queue entries when the editor panel is disposed", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const queue = createClipboardImageQueue(sm);
    const cancelOrigin = vi.spyOn(queue, "cancelOrigin");
    const vscodeModule = await import("vscode");
    const createSpy = vi.spyOn(vscodeModule.window, "createWebviewPanel");
    createPanelWithClipboardQueue(ctx, sm, queue);
    const panel = createSpy.mock.results[0].value;

    panel.dispose();

    expect(cancelOrigin).toHaveBeenCalledWith(panel.webview);
    sm.dispose();
  });
});

// The editor panel subscribes to view-state changes BEFORE it attaches its
// worktree surface, so the handler closes over a binding assigned later. If that
// ordering ever breaks the panel silently stops reporting and the host, which
// pushes only to a surface the window displays, goes quiet forever.
describe("TerminalEditorProvider — worktree display reporting", () => {
  function recordingHost() {
    const reported: boolean[] = [];
    return {
      reported,
      host: {
        initPayload: () => ({ worktreeHasRepo: false }),
        attach: () => ({ dispose: () => {}, setDisplayed: (d: boolean) => reported.push(d) }),
        handleMessage: () => {},
        dispose: () => {},
      },
    };
  }

  it("seeds from the panel and reports every view-state change after it", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");
    const { host, reported } = recordingHost();

    TerminalEditorProvider.createPanel(
      ctx,
      sm,
      null,
      null,
      host as unknown as Parameters<typeof TerminalEditorProvider.createPanel>[4],
    );

    const panel = createSpy.mock.results[0]?.value as {
      visible: boolean;
      __viewStateHandlers: Array<(e: { webviewPanel: { visible: boolean } }) => void>;
    };
    // Seeded at attach: a panel created already active fires no event.
    expect(reported).toEqual([true]);

    for (const visible of [false, true]) {
      panel.visible = visible;
      for (const h of panel.__viewStateHandlers) {
        h({ webviewPanel: { visible } });
      }
    }

    expect(reported).toEqual([true, false, true]);
    sm.dispose();
  });
});

// ─── The workbench rollout flag on THIS surface (round-1 B3) ─────────

describe("TerminalEditorProvider — the workbench rollout flag", () => {
  const worktreeHost = {
    initPayload: () => ({ worktreeHasRepo: false }),
    attach: () => ({ dispose: () => {}, setDisplayed: () => {} }),
    handleMessage: () => {},
    dispose: () => {},
  };

  /** Create a panel, make it ready, and collect everything it posted. */
  async function readyPanel(): Promise<{ posts: Record<string, unknown>[]; sm: SessionManager; panel: MockPanel }> {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");

    TerminalEditorProvider.createPanel(
      ctx,
      sm,
      null,
      null,
      worktreeHost as unknown as Parameters<typeof TerminalEditorProvider.createPanel>[4],
    );

    // `.at(-1)`, not `[0]`: the spy accumulates across calls within one test, so
    // indexing the first result hands back a panel from an earlier iteration whose
    // postMessage is already redirected somewhere else.
    const panel = createSpy.mock.results.at(-1)?.value as MockPanel;
    const posts: Record<string, unknown>[] = [];
    panel.webview.postMessage = (msg: unknown) => {
      posts.push(msg as Record<string, unknown>);
      return Promise.resolve(true);
    };
    for (const handler of panel.__messageHandlers) {
      handler({ type: "ready" });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { posts, sm, panel };
  }

  interface MockPanel {
    webview: { postMessage: (msg: unknown) => Promise<boolean> };
    __messageHandlers: Array<(msg: unknown) => void>;
  }

  it("carries no flag on init, and a stale one in settings changes nothing", async () => {
    // Same retirement as the sidebar: nothing reads the key, so a settings.json
    // that still holds it reaches neither init nor a listener.
    __setConfigValues({ "anywhereTerminal.worktree.workbench": false });
    const { posts, sm } = await readyPanel();

    const init = posts.find((m) => m.type === "init");
    expect(init).toBeDefined();
    expect(init).not.toHaveProperty("worktreeWorkbench");
    posts.length = 0;

    __fireConfigChange(["anywhereTerminal.worktree.workbench"]);

    expect(posts.filter((m) => m.type === "worktreeWorkbench")).toEqual([]);
    sm.dispose();
  });
});

describe("TerminalEditorProvider: committed navigation", () => {
  it("updates and clears the target editor surface routing pair", async () => {
    const ctx = createMockContext();
    const sm = new SessionManager();
    const vscode = await import("vscode");
    const createSpy = vi.spyOn(vscode.window, "createWebviewPanel");
    TerminalEditorProvider.createPanel(ctx, sm);
    const panel = createSpy.mock.results[0].value;
    const postMessageSpy = vi.spyOn(panel.webview, "postMessage");
    for (const handler of panel.__messageHandlers) {
      handler({ type: "ready" });
    }
    const init = postMessageSpy.mock.calls
      .map(([message]) => message)
      .find((message: unknown) => (message as { type?: string }).type === "init") as {
      tabs: Array<{ id: string }>;
    };
    const rootId = init.tabs[0].id;
    const provider = TerminalEditorProvider.findByViewId(sm.getSession(rootId)!.viewId);
    expect(provider).toBeDefined();
    const pane = sm.createSession(provider!.getViewId(), panel.webview, { isSplitPane: true, rootTabId: rootId });

    for (const handler of panel.__messageHandlers) {
      handler({ type: "terminalNavigationCommitted", activeTabId: rootId, activePaneId: pane });
    }
    expect(provider!.getActiveTabId()).toBe(rootId);
    expect(provider!.getActiveSessionId()).toBe(pane);

    for (const handler of panel.__messageHandlers) {
      handler({ type: "terminalNavigationCommitted", activeTabId: null, activePaneId: null });
    }
    expect(provider!.getActiveTabId()).toBeUndefined();
    expect(provider!.getActiveSessionId()).toBeUndefined();
    sm.dispose();
  });
});
