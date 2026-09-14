import * as crypto from "node:crypto";
import * as vscode from "vscode";
import { disposalGrace } from "../session/closeGates";
import { confirmKill, type RunningAgentPane } from "../session/killConfirmation";
import type { PaneEvidenceStore } from "../session/PaneEvidenceStore";
import type { SessionManager, TerminalInputAuthority } from "../session/SessionManager";
import type { PendingSnapshot } from "../session/SessionSnapshot";
import {
  affectsWorktreeRowActivation,
  readTerminalConfig,
  readTerminalSettings,
  readWorktreeRowActivation,
} from "../settings/SettingsReader";
import type {
  ExtensionToWebViewMessage,
  SetPanelIdMessage,
  ThemeChangedMessage,
  WebViewToExtensionMessage,
} from "../types/messages";
import { isWorktreeMessage } from "../types/messages";
import { createTrackedPathResolver, type ResolvedPathMemo } from "../utils/resolvedPathMemo";
import { agentKindForExecutable } from "../vault/registry";
import type { VaultService } from "../vault/VaultService";
import { type ClipboardImageOperationQueue, isClipboardImageOperationKind } from "./ClipboardImageOperationQueue";
import { handlePasteClipboardImage, handlePasteOsClipboardImage, readImageFromOsClipboard } from "./clipboardImageSync";
import { FileTreeHost } from "./fileTreeHost";
import type { WatcherPool } from "./fsWatcherPool";
import type { GitDecorationProvider } from "./gitDecorationProvider";
import { affectsHoverPreview, readHoverPreviewSettings, updateHoverPreviewSetting } from "./hoverPreviewSettings";
import { openExternalLink } from "./openExternalLink";
import { DEFAULT_FIND_FILES_MAX_RESULTS, openFileLink } from "./openFileLink";
import { isValidPreviewRequest } from "./previewValidation";
import { themeKindFor } from "./TerminalViewProvider";
import type { WorktreeAttachment, WorktreeHost, WorktreeSurface } from "./WorktreeHost";
import { getTerminalHtml } from "./webviewHtml";
import {
  handleFilePreviewRequest,
  handleSubagentPreviewRequest,
  handleVaultSessionDetailRequest,
  handleVaultSessionsRequest,
  PreviewTokenRegistry,
  postOnce,
  postWithRetry,
} from "./webviewRequests";

/**
 * Editor-area terminal provider using WebviewPanel.
 *
 * Unlike TerminalViewProvider (which uses WebviewViewProvider for sidebar/panel),
 * this class creates on-demand WebviewPanels that open as editor tabs.
 * Each call to createPanel() produces an independent terminal with its own PTY.
 * All session operations are delegated to the shared SessionManager.
 *
 * See: docs/design/webview-provider.md#§7
 */
/**
 * Grace window between the editor panel disposing and the underlying PTY
 * being destroyed. A webview-reload (Cmd+R) typically re-attaches within
 * ~1s; we wait 5s to be safe. See: restore-terminal-sessions design.md D3.
 */
const GRACE_PERIOD_MS = 5000;
/**
 * The grace a view holding a live agent gets instead.
 *
 * Long enough to read a toast and click it, bounded so a forgotten tab still
 * releases its ptys. It is an undo window, not keepalive: nothing here keeps a
 * pty past it (round-3 F007).
 */
const AGENT_GRACE_PERIOD_MS = 30_000;

export class TerminalEditorProvider {
  public static readonly viewType = "anywhereTerminal.editor";

  /** Track all active editor panels for config updates. */
  private static readonly _activePanels = new Set<vscode.WebviewPanel>();

  /**
   * Instance registry keyed by the owning WebviewPanel. Populated in
   * `createPanel`, cleared on `panel.onDidDispose`. Lets host-side commands
   * (e.g. rename) resolve "the currently active editor terminal" to a concrete
   * provider whose `getActiveTabId()` can be queried.
   *
   * See add-tab-rename design.md D5.
   */
  private static readonly _instances = new Map<vscode.WebviewPanel, TerminalEditorProvider>();

  /** Get all active editor panels (for pushing config updates). */
  static getActivePanels(): ReadonlySet<vscode.WebviewPanel> {
    return TerminalEditorProvider._activePanels;
  }

  /**
   * Return the editor-area provider whose panel currently holds focus
   * (`panel.active === true`), or undefined. Used by the rename-command
   * resolver (see add-tab-rename design.md D5).
   */
  static getActiveProvider(): TerminalEditorProvider | undefined {
    for (const [panel, provider] of TerminalEditorProvider._instances) {
      if (panel.active) {
        return provider;
      }
    }
    return undefined;
  }

  /**
   * Get the **root tab** id for the active tab in this editor panel — symmetric
   * with `TerminalViewProvider.getActiveTabId()`. Rename always targets the
   * root tab, never a split pane (see add-tab-rename design.md D5).
   */
  getActiveTabId(): string | undefined {
    if (this._activeNavigation === null) {
      return undefined;
    }
    if (this._activeNavigation && this.sessionManager.getSession(this._activeNavigation.paneId)) {
      return this._activeNavigation.tabId;
    }
    return this.sessionManager.getTabsForView(this._viewId).find((tab) => tab.isActive)?.id;
  }

  getActiveSessionId(): string | undefined {
    if (this._activeNavigation === null) {
      return undefined;
    }
    if (this._activeNavigation && this.sessionManager.getSession(this._activeNavigation.paneId)) {
      return this._activeNavigation.paneId;
    }
    return this.sessionManager.getTabsForView(this._viewId).find((tab) => tab.isActive)?.id;
  }

  /** The unique view ID for this editor panel's sessions. */
  private readonly _viewId: string;
  /** Whether the webview has sent the 'ready' message. Gates outbound messages. */
  private _ready = false;
  private _activeNavigation: { tabId: string; paneId: string } | null | undefined;
  /** The WebviewPanel managed by this instance. */
  private readonly _panel: vscode.WebviewPanel;
  /**
   * Shared file-tree wiring (rootGeneration, workspaceRoot getter,
   * onDidChangeWorkspaceFolders subscription, message dispatch). Same
   * companion class TerminalViewProvider uses — single point of change
   * keeps the sidebar / panel / editor providers in lockstep. The optional
   * `gitDecorationProvider` (passed via `createPanel`) is shared across the
   * three providers so revision sequences line up.
   * See: providers/fileTreeHost.ts; design.md D10.
   */
  private readonly fileTreeHost: FileTreeHost;
  /** Monotonic token per vault-list refresh; a superseded refresh is dropped. */
  private _vaultRefreshSeq = 0;

  /** This panel's identity to the worktree host; carries its visibility flag. */
  private worktreeSurface: WorktreeSurface | undefined;

  /** Public accessor for `extension.ts` ctx command routing. */
  get rootGeneration(): number {
    return this.fileTreeHost.rootGeneration;
  }

  /** Public accessor for `extension.ts` ctx command routing. */
  get workspaceRoot(): string | null {
    return this.fileTreeHost.workspaceRoot;
  }

  /** Public accessor — used by `extension.ts` to route ctx commands. */
  getViewId(): string {
    return this._viewId;
  }

  /** Public accessor — used by `extension.ts` to post messages to this panel. */
  get panel(): vscode.WebviewPanel {
    return this._panel;
  }

  /**
   * Find the editor provider whose `_viewId` matches the given session's
   * `viewId`. Returns undefined when no editor instance owns that session
   * (e.g. it's a sidebar/panel session).
   */
  static findByViewId(viewId: string): TerminalEditorProvider | undefined {
    if (!viewId.startsWith("editor-")) {
      return undefined;
    }
    for (const provider of TerminalEditorProvider._instances.values()) {
      if (provider._viewId === viewId) {
        return provider;
      }
    }
    return undefined;
  }

  /** In-flight hover-preview cancellation tokens, keyed by `sessionId`. See: design.md D9, D10 */
  private readonly _previewTokens = new PreviewTokenRegistry();

  /** Stable panel identity persisted via webview `vscode.setState`. See: design.md D2. */
  private readonly _panelId: string;
  /**
   * Snapshots consumed from `SessionManager.consumeSnapshotsForPanel(panelId)`
   * by `TerminalPanelSerializer.deserializeWebviewPanel`. Empty on cold-open.
   * `setupPanel().onReady` decides between existing / restore / cold branches.
   * See: design.md D7.
   */
  private readonly restoreSnapshots: PendingSnapshot[];

  /** Public accessor — used by `TerminalPanelSerializer` for back-compat lookups. */
  getPanelId(): string {
    return this._panelId;
  }

  private constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly sessionManager: SessionManager,
    panel: vscode.WebviewPanel,
    gitDecorationProvider: GitDecorationProvider | null = null,
    watcherPool: WatcherPool | null = null,
    panelId: string = crypto.randomUUID(),
    restoreSnapshots: PendingSnapshot[] = [],
    private readonly worktreeHost: WorktreeHost | null = null,
    /**
     * Window-scoped pane evidence — null in contexts where it is not wired
     * (tests). Reports flow here whatever body this surface is showing.
     */
    private readonly paneEvidence: PaneEvidenceStore | null = null,
    /**
     * AI coding vault. Present so the session-preview overlay works on an editor
     * surface too: the worktree panel offers preview on every surface, and the
     * overlay is fed entirely by the two READS below (round-1 B1).
     */
    private readonly vaultService: VaultService | null = null,
    /**
     * The window's shared path memo. Each host takes its own claim over it, so
     * the webview can compare containment against where the root resolves —
     * absent, every comparison stays lexical (D6, round-2 B1).
     */
    pathMemo: ResolvedPathMemo | null = null,
    private readonly clipboardImageQueue: ClipboardImageOperationQueue<
      vscode.Webview,
      TerminalInputAuthority
    > | null = null,
  ) {
    this._panel = panel;
    this._panelId = panelId;
    this._viewId = `editor-${panelId}`;
    this.restoreSnapshots = restoreSnapshots;
    this.fileTreeHost = new FileTreeHost(
      gitDecorationProvider,
      watcherPool,
      pathMemo ? createTrackedPathResolver(pathMemo) : null,
    );
    this.setupPanel();
  }

  /**
   * Create a new terminal panel in the editor area.
   *
   * Each invocation creates an independent terminal with its own PTY.
   * The returned Disposable kills the PTY and disposes the panel on cleanup.
   */
  static createPanel(
    context: vscode.ExtensionContext,
    sessionManager: SessionManager,
    gitDecorationProvider: GitDecorationProvider | null = null,
    watcherPool: WatcherPool | null = null,
    worktreeHost: WorktreeHost | null = null,
    paneEvidence: PaneEvidenceStore | null = null,
    vaultService: VaultService | null = null,
    /** Revival goes through `revive`, so BOTH paths take it — a memo wired only
     *  here would leave every restored editor comparing lexically (round-2 B1). */
    pathMemo: ResolvedPathMemo | null = null,
    clipboardImageQueue: ClipboardImageOperationQueue<vscode.Webview, TerminalInputAuthority> | null = null,
  ): vscode.Disposable {
    const panel = TerminalEditorProvider.newPanel(context);

    const provider = new TerminalEditorProvider(
      context.extensionUri,
      sessionManager,
      panel,
      gitDecorationProvider,
      watcherPool,
      crypto.randomUUID(),
      [],
      worktreeHost,
      paneEvidence,
      vaultService,
      pathMemo,
      clipboardImageQueue,
    );

    // Track this panel for config updates + the provider instance for host-side
    // commands (rename). Disposal happens in `setupPanel`'s onDidDispose.
    TerminalEditorProvider._activePanels.add(panel);
    TerminalEditorProvider._instances.set(panel, provider);
    sessionManager.registerEditorPanel(provider._panelId);

    // Return a disposable that cleans up via panel dispose (which triggers onDidDispose → destroyAllForView)
    return {
      dispose: () => {
        panel.dispose();
      },
    };
  }

  /**
   * Revive an editor panel previously serialized by VS Code. Constructed by
   * `TerminalPanelSerializer.deserializeWebviewPanel` after `cancelScheduledDestroy`
   * + `consumeSnapshotsForPanel`. The new provider takes over an existing
   * `WebviewPanel` instance (no createWebviewPanel call) and registers it in
   * the live-panels registry. See: restore-terminal-sessions design.md D2, D3, D7.
   */
  /**
   * Told when a disposed panel was holding live agents, so the host can offer
   * the undo. A static hook rather than a constructor parameter: panels are
   * built in three places (`createPanel`, `revive`, tests) and this is one
   * window-wide policy, not per-panel state. Unset in tests → no toast.
   */
  private static _onDisposedWithAgents:
    | ((info: { viewId: string; panelId: string; running: readonly RunningAgentPane[]; graceMs: number }) => void)
    | null = null;

  static setDisposalNotifier(
    fn:
      | ((info: { viewId: string; panelId: string; running: readonly RunningAgentPane[]; graceMs: number }) => void)
      | null,
  ): void {
    TerminalEditorProvider._onDisposedWithAgents = fn;
  }

  /**
   * Re-open a panel that was just disposed, under its ORIGINAL `panelId`.
   *
   * `createPanel` mints a fresh id, which would reattach to nothing; this is the
   * same path `TerminalPanelSerializer` takes on a reload, so the surviving
   * sessions rebind through `updateWebviewForView` exactly as they do there.
   * The caller cancels the scheduled destroy first, for the same reason the
   * serializer does: otherwise the prior instance's timer kills the ptys the
   * new panel just adopted.
   */
  static reopen(
    context: vscode.ExtensionContext,
    sessionManager: SessionManager,
    panelId: string,
    gitDecorationProvider: GitDecorationProvider | null = null,
    watcherPool: WatcherPool | null = null,
    worktreeHost: WorktreeHost | null = null,
    paneEvidence: PaneEvidenceStore | null = null,
    vaultService: VaultService | null = null,
    pathMemo: ResolvedPathMemo | null = null,
    clipboardImageQueue: ClipboardImageOperationQueue<vscode.Webview, TerminalInputAuthority> | null = null,
  ): vscode.Disposable | undefined {
    // The cancellation is the CLAIM on the grace window, so it is checked. Once
    // the timer has fired the sessions are gone or going, and building a panel
    // around them would hand back an empty tab in the name of the agent the
    // toast promised (review round-1 F001).
    if (!sessionManager.cancelScheduledDestroy(`editor-${panelId}`)) {
      return undefined;
    }
    const panel = TerminalEditorProvider.newPanel(context);
    TerminalEditorProvider.revive(
      context,
      sessionManager,
      panel,
      panelId,
      [],
      gitDecorationProvider,
      watcherPool,
      worktreeHost,
      paneEvidence,
      vaultService,
      pathMemo,
      clipboardImageQueue,
    );
    // The panel itself, matching `createPanel` — the caller holds it so a
    // deactivate tears the reopened tab down like any other.
    return panel;
  }

  /** The panel options, in one place — `createPanel` and `reopen` must not drift. */
  private static newPanel(context: vscode.ExtensionContext): vscode.WebviewPanel {
    return vscode.window.createWebviewPanel(TerminalEditorProvider.viewType, "Terminal", vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
    });
  }

  static revive(
    context: vscode.ExtensionContext,
    sessionManager: SessionManager,
    panel: vscode.WebviewPanel,
    panelId: string,
    restoreSnapshots: PendingSnapshot[],
    gitDecorationProvider: GitDecorationProvider | null = null,
    watcherPool: WatcherPool | null = null,
    worktreeHost: WorktreeHost | null = null,
    paneEvidence: PaneEvidenceStore | null = null,
    vaultService: VaultService | null = null,
    pathMemo: ResolvedPathMemo | null = null,
    clipboardImageQueue: ClipboardImageOperationQueue<vscode.Webview, TerminalInputAuthority> | null = null,
  ): TerminalEditorProvider {
    const provider = new TerminalEditorProvider(
      context.extensionUri,
      sessionManager,
      panel,
      gitDecorationProvider,
      watcherPool,
      panelId,
      restoreSnapshots,
      worktreeHost,
      paneEvidence,
      vaultService,
      pathMemo,
      clipboardImageQueue,
    );
    TerminalEditorProvider._activePanels.add(panel);
    TerminalEditorProvider._instances.set(panel, provider);
    sessionManager.registerEditorPanel(panelId);
    return provider;
  }

  /**
   * Set up the panel: HTML content, message handler, dispose handler.
   */
  private setupPanel(): void {
    // 1. Set HTML content using shared utility
    this._panel.webview.html = getTerminalHtml(this._panel.webview, this.extensionUri, "editor");

    // 2. Wire message handler
    const disposables: vscode.Disposable[] = [];

    disposables.push(
      this._panel.webview.onDidReceiveMessage((msg: unknown) => {
        this.handleMessage(msg);
      }),
    );

    // 3a. Wire theme-change bridge for hover-preview popup theming.
    // See: asimov/changes/add-hover-file-preview/design.md D8
    disposables.push(
      vscode.window.onDidChangeActiveColorTheme((theme) => {
        if (!this._ready) {
          return;
        }
        this.safePostMessage({
          type: "themeChanged",
          kind: themeKindFor(theme.kind),
        } satisfies ThemeChangedMessage);
      }),
    );

    // 3a-bis. Wire hover-preview settings bridge. See: design.md D17
    disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!affectsHoverPreview(event) || !this._ready) {
          return;
        }
        this.safePostMessage({
          type: "hoverPreviewSettings",
          settings: readHoverPreviewSettings(),
        });
      }),
    );

    // 3a-ter. Worktree row-activation bridge — live like every neighbour (D5).
    disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!affectsWorktreeRowActivation(event) || !this._ready) {
          return;
        }
        this.safePostMessage({
          type: "worktreeRowActivation",
          activation: readWorktreeRowActivation(),
        });
      }),
    );

    // 3b. Wire visibility handler (for deferred resize on tab switch)
    // Assigned by 3d below; this subscription only reads it at event time, which
    // is always after the attach.
    let worktreeAttachment: WorktreeAttachment | undefined;
    disposables.push(
      this._panel.onDidChangeViewState((e) => {
        // The worktree host pushes only to a surface the window is displaying —
        // this panel retains its context when hidden, so nothing else says so.
        worktreeAttachment?.setDisplayed(e.webviewPanel.visible);
        if (e.webviewPanel.visible && this._ready) {
          this.safePostMessage({ type: "viewShow" });
        }
      }),
    );

    // 3c. Workspace-folder bridge — delegated to fileTreeHost so all three
    // providers (sidebar/panel/editor) stay in lockstep on file-tree state.
    disposables.push(
      this.fileTreeHost.attach({
        isReady: () => this._ready,
        post: (msg) => this.safePostMessage(msg),
      }),
    );

    // 3d. Worktree tree — the editor panel mounts the same webview document as
    // the sidebar and panel, so it is a live surface of the window's host.
    this.worktreeSurface = {
      isReady: () => this._ready,
      post: (msg) => {
        if (msg.type === "worktreeTreeResponse") {
          const linked = new Set(
            msg.tree?.repos.flatMap((repo) => repo.worktrees.filter((wt) => wt.kind === "linked").map((wt) => wt.id)) ??
              [],
          );
          this.sessionManager.reconcileWorktreeOwners(this._viewId, linked);
        }
        this.safePostMessage(msg);
      },
      // See TerminalViewProvider: only the provider owning the view can create a
      // pane, and the cwd arrives already resolved by the host (design.md D2).
      openTerminal: async (cwd, worktreeId) => {
        this.newTerminalAt(cwd, worktreeId);
      },
    };
    worktreeAttachment = this.worktreeHost?.attach(this.worktreeSurface);
    if (worktreeAttachment) {
      // Seeded: a panel resolved while already active fires no view-state event.
      worktreeAttachment.setDisplayed(this._panel.visible);
      disposables.push(worktreeAttachment);
    }

    // 4. Wire dispose handler — clean up all subscriptions and sessions.
    //    NOTE: PTY destruction is DEFERRED via scheduleDestroyForView so a
    //    window-reload's webview swap can revive the panel before the grace
    //    period elapses. See: restore-terminal-sessions design.md D3.
    //
    //    KNOWN GAP (review round-2 F007): this is a destructive path the close
    //    confirmation does not cover. Closing the EDITOR TAB kills every pty in
    //    this view, agents included, with no question asked. It is not an
    //    oversight in the gate's inventory — `onDidDispose` fires after the fact
    //    and VS Code offers no veto for a webview panel, so confirming here is
    //    not possible. Closing it honestly needs a decision this commit does not
    //    make: either keep a live agent's sessions alive past the grace period
    //    for reattachment (and own the leak that implies), or adopt a
    //    pre-disposal protocol. Every door the host DOES control is gated in
    //    `src/session/closeGates.ts`.
    this._panel.onDidDispose(() => {
      for (const d of disposables) {
        d.dispose();
      }
      // Cancel any in-flight preview tokens (D10); the handlers own disposal.
      this._previewTokens.cancelAll();
      this.clipboardImageQueue?.cancelOrigin(this._panel.webview);
      // Permanent for this panel — it leaves `_instances` on the next line — so
      // the root it claimed in the shared path memo is released here. Panels
      // open and close without bound, and a closed one used to leave a dead
      // claimant that blocked the root's final release (round-3 B7).
      this.fileTreeHost.dispose();
      TerminalEditorProvider._activePanels.delete(this._panel);
      TerminalEditorProvider._instances.delete(this._panel);
      const { graceMs, running } = disposalGrace(
        this.sessionManager.getAllSessionsForView(this._viewId).map((s) => s.id),
        this.paneEvidence,
        { idle: GRACE_PERIOD_MS, agents: AGENT_GRACE_PERIOD_MS },
      );
      this.sessionManager.scheduleDestroyForView(this._viewId, graceMs, () => {
        // Live-panels registry is cleaned only on the REAL destroy (grace
        // window elapsed without revival). See: design.md D10.
        this.sessionManager.unregisterEditorPanel(this._panelId);
      });
      if (running.length > 0) {
        TerminalEditorProvider._onDisposedWithAgents?.({
          viewId: this._viewId,
          panelId: this._panelId,
          running,
          graceMs,
        });
      }
    });
  }

  /** Handle a hover-preview request. See: design.md D9 */
  private async handleRequestFilePreview(
    message: Extract<WebViewToExtensionMessage, { type: "requestFilePreview" }>,
  ): Promise<void> {
    await handleFilePreviewRequest(message, {
      webview: this._panel.webview,
      sessionManager: this.sessionManager,
      tokens: this._previewTokens,
      logSuffix: " (editor)",
    });
  }

  /**
   * Route incoming webview messages to appropriate handlers.
   *
   * See: docs/design/webview-provider.md#§8, docs/design/message-protocol.md#§10
   */
  /**
   * One new terminal tab in this panel. `cwd` overrides the configured working
   * directory — the worktree panel's "Open Terminal Here" passes a path the
   * HOST resolved, and everything else takes the setting.
   */
  private newTerminalAt(cwd?: string, worktreeId?: string): void {
    const createSettings = readTerminalSettings();
    const newSessionId = this.sessionManager.createSession(this._viewId, this._panel.webview, {
      shell: createSettings.shell,
      shellArgs: createSettings.shellArgs,
      cwd: cwd ?? createSettings.cwd,
      worktreeId,
    });
    this.sessionManager.attachSessionToPanel(this._panelId, newSessionId);
    const newSession = this.sessionManager.getSession(newSessionId);
    if (newSession) {
      this.safePostMessage({
        type: "tabCreated",
        tabId: newSessionId,
        name: newSession.name,
        customName: newSession.customName,
        worktreeId: newSession.worktreeId,
      });
    }
  }

  private handleMessage(msg: unknown): void {
    // Basic shape validation
    if (!msg || typeof msg !== "object" || !("type" in msg) || typeof (msg as { type: unknown }).type !== "string") {
      console.warn("[AnyWhere Terminal] Invalid message from editor webview:", msg);
      return;
    }

    const message = msg as WebViewToExtensionMessage;

    // See TerminalViewProvider: one membership test, not a list per provider
    // (design.md D1).
    if (isWorktreeMessage(message)) {
      if (this.worktreeSurface) {
        this.worktreeHost?.handleMessage(this.worktreeSurface, message);
      }
      return;
    }

    try {
      switch (message.type) {
        case "ready":
          void this.onReady();
          break;

        case "input":
          if (typeof message.tabId === "string" && typeof message.data === "string") {
            this.sessionManager.writeToSession(message.tabId, message.data);
          }
          break;

        case "clipboardImageAdmission":
          if (
            this.clipboardImageQueue &&
            typeof message.requestId === "string" &&
            message.requestId.length > 0 &&
            typeof message.tabId === "string" &&
            message.tabId.length > 0 &&
            isClipboardImageOperationKind(message.operationKind)
          ) {
            const origin = this._panel.webview;
            const terminalAuthority = this.sessionManager.captureTerminalInputAuthority(
              message.tabId,
              this._viewId,
              origin,
            );
            if (terminalAuthority) {
              this.clipboardImageQueue.admit({
                requestId: message.requestId,
                terminalId: message.tabId,
                operationKind: message.operationKind,
                origin,
                viewId: this._viewId,
                terminalAuthority,
              });
            }
          }
          break;

        case "clipboardImageSettlement":
          if (
            this.clipboardImageQueue &&
            typeof message.requestId === "string" &&
            message.requestId.length > 0 &&
            typeof message.hostLeaseId === "string" &&
            message.hostLeaseId.length > 0 &&
            typeof message.tabId === "string" &&
            message.tabId.length > 0 &&
            isClipboardImageOperationKind(message.operationKind) &&
            (message.disposition === "commit" || message.disposition === "complete" || message.disposition === "drop")
          ) {
            this.clipboardImageQueue.settle({
              requestId: message.requestId,
              hostLeaseId: message.hostLeaseId,
              terminalId: message.tabId,
              operationKind: message.operationKind,
              disposition: message.disposition,
              origin: this._panel.webview,
              viewId: this._viewId,
            });
          }
          break;

        case "pasteClipboardImage":
          if (
            typeof message.tabId === "string" &&
            message.tabId.length > 0 &&
            typeof message.data === "string" &&
            typeof message.requestId === "string" &&
            message.requestId.length > 0
          ) {
            const { requestId, tabId } = message;
            const originWebview = this._panel.webview;
            const session = this.sessionManager.getSession(tabId);
            const agentKind = session?.isAgentLaunch ? agentKindForExecutable(session.shell) : undefined;
            const hostLeaseId =
              "hostLeaseId" in message && typeof message.hostLeaseId === "string" ? message.hostLeaseId : "";
            if (this.clipboardImageQueue && hostLeaseId.length > 0) {
              this.clipboardImageQueue.prepare(
                {
                  requestId,
                  hostLeaseId,
                  terminalId: tabId,
                  operationKind: "webview-captured",
                  origin: originWebview,
                  viewId: this._viewId,
                },
                async (signal) => {
                  const prepared = await handlePasteClipboardImage(
                    {
                      tabId,
                      mimeType: typeof message.mimeType === "string" ? message.mimeType : "image/png",
                      data: message.data,
                    },
                    { agentKind, platform: process.platform, signal },
                  );
                  return prepared
                    ? { operationKind: "webview-captured" as const, outcome: "hit" as const, trigger: prepared.trigger }
                    : { operationKind: "webview-captured" as const, outcome: "miss" as const };
                },
              );
              break;
            }
            void handlePasteClipboardImage(
              {
                tabId,
                mimeType: typeof message.mimeType === "string" ? message.mimeType : "image/png",
                data: message.data,
              },
              { agentKind, platform: process.platform },
            ).then((prepared) => {
              postOnce(
                originWebview,
                prepared
                  ? {
                      type: "clipboardImageResult",
                      requestId,
                      tabId,
                      operationKind: "webview-captured",
                      outcome: "hit",
                      trigger: prepared.trigger,
                    }
                  : {
                      type: "clipboardImageResult",
                      requestId,
                      tabId,
                      operationKind: "webview-captured",
                      outcome: "miss",
                    },
              );
            });
          }
          break;

        case "requestClipboardImagePreview":
          if (
            typeof message.tabId === "string" &&
            message.tabId.length > 0 &&
            typeof message.requestId === "string" &&
            message.requestId.length > 0
          ) {
            const { requestId, tabId } = message;
            const originWebview = this._panel.webview;
            const hostLeaseId =
              "hostLeaseId" in message && typeof message.hostLeaseId === "string" ? message.hostLeaseId : "";
            if (this.clipboardImageQueue && hostLeaseId.length > 0) {
              this.clipboardImageQueue.prepare(
                {
                  requestId,
                  hostLeaseId,
                  terminalId: tabId,
                  operationKind: "os-clipboard-preview",
                  origin: originWebview,
                  viewId: this._viewId,
                },
                async (signal) => {
                  const img = await readImageFromOsClipboard(signal);
                  return img
                    ? {
                        operationKind: "os-clipboard-preview" as const,
                        outcome: "hit" as const,
                        mimeType: img.mimeType,
                        data: img.data,
                      }
                    : { operationKind: "os-clipboard-preview" as const, outcome: "miss" as const };
                },
              );
              break;
            }
            void readImageFromOsClipboard().then((img) => {
              postOnce(
                originWebview,
                img
                  ? {
                      type: "clipboardImageResult",
                      requestId,
                      tabId,
                      operationKind: "os-clipboard-preview",
                      outcome: "hit",
                      mimeType: img.mimeType,
                      data: img.data,
                    }
                  : {
                      type: "clipboardImageResult",
                      requestId,
                      tabId,
                      operationKind: "os-clipboard-preview",
                      outcome: "miss",
                    },
              );
            });
          }
          break;

        case "pasteOsClipboardImage":
          if (
            typeof message.tabId === "string" &&
            message.tabId.length > 0 &&
            typeof message.requestId === "string" &&
            message.requestId.length > 0
          ) {
            const { requestId, tabId } = message;
            const originWebview = this._panel.webview;
            const session = this.sessionManager.getSession(tabId);
            const agentKind = session?.isAgentLaunch ? agentKindForExecutable(session.shell) : undefined;
            const hostLeaseId =
              "hostLeaseId" in message && typeof message.hostLeaseId === "string" ? message.hostLeaseId : "";
            if (this.clipboardImageQueue && hostLeaseId.length > 0) {
              this.clipboardImageQueue.prepare(
                {
                  requestId,
                  hostLeaseId,
                  terminalId: tabId,
                  operationKind: "os-clipboard-paste",
                  origin: originWebview,
                  viewId: this._viewId,
                },
                async (signal) => {
                  const prepared = await handlePasteOsClipboardImage(tabId, {
                    agentKind,
                    platform: process.platform,
                    signal,
                  });
                  return prepared
                    ? {
                        operationKind: "os-clipboard-paste" as const,
                        outcome: "hit" as const,
                        mimeType: prepared.mimeType,
                        data: prepared.data,
                        trigger: prepared.trigger,
                      }
                    : { operationKind: "os-clipboard-paste" as const, outcome: "miss" as const };
                },
              );
              break;
            }
            void handlePasteOsClipboardImage(tabId, { agentKind, platform: process.platform }).then((prepared) => {
              postOnce(
                originWebview,
                prepared
                  ? {
                      type: "clipboardImageResult",
                      requestId,
                      tabId,
                      operationKind: "os-clipboard-paste",
                      outcome: "hit",
                      mimeType: prepared.mimeType,
                      data: prepared.data,
                      trigger: prepared.trigger,
                    }
                  : {
                      type: "clipboardImageResult",
                      requestId,
                      tabId,
                      operationKind: "os-clipboard-paste",
                      outcome: "miss",
                    },
              );
            });
          }
          break;

        case "resize":
          if (
            typeof message.tabId === "string" &&
            typeof message.cols === "number" &&
            typeof message.rows === "number" &&
            Number.isFinite(message.cols) &&
            Number.isFinite(message.rows)
          ) {
            this.sessionManager.resizeSession(message.tabId, message.cols, message.rows);
          }
          break;

        case "ack":
          if (typeof message.charCount === "number" && typeof message.tabId === "string") {
            this.sessionManager.handleAck(message.tabId, message.charCount);
          }
          break;

        case "scrollbackDump":
          if (
            typeof message.requestId === "string" &&
            typeof message.tabId === "string" &&
            typeof message.data === "string" &&
            typeof message.lineCount === "number" &&
            typeof message.truncated === "boolean"
          ) {
            this.sessionManager.handleScrollbackDump(message.requestId, message.tabId, {
              data: message.data,
              lineCount: message.lineCount,
              truncated: message.truncated,
              error: typeof message.error === "string" ? message.error : undefined,
            });
          }
          break;

        case "createTab": {
          this.newTerminalAt();
          break;
        }

        case "switchTab":
          break;

        case "terminalNavigationCommitted": {
          const validPair =
            (typeof message.activeTabId === "string" && typeof message.activePaneId === "string") ||
            (message.activeTabId === null && message.activePaneId === null);
          if (
            validPair &&
            this.sessionManager.commitNavigation(this._viewId, message.activeTabId, message.activePaneId)
          ) {
            this._activeNavigation =
              message.activeTabId === null || message.activePaneId === null
                ? null
                : { tabId: message.activeTabId, paneId: message.activePaneId };
          }
          break;
        }

        case "closeTab":
          if (typeof message.tabId === "string") {
            const tabId = message.tabId;
            // Same gate as the sidebar provider: the webview tears the tab down
            // only when `tabRemoved` comes back, so declining costs nothing.
            void confirmKill(this.sessionManager.panesOfTab(tabId), "tab", this.paneEvidence, vscode.window).then(
              (proceed) => {
                if (!proceed) {
                  return;
                }
                this._previewTokens.cancel(tabId);
                this.sessionManager.destroySession(tabId);
                this.safePostMessage({
                  type: "tabRemoved",
                  tabId,
                });
              },
            );
          }
          break;

        case "renameTab":
          if (typeof message.tabId === "string") {
            this.sessionManager.renameSession(message.tabId, message.customName ?? null);
          }
          break;

        case "requestCloseSplitPane": {
          // Mirrors TerminalViewProvider — cancel the in-flight hover preview
          // for the pane being closed BEFORE destroying its session.
          if (typeof (message as { sessionId?: unknown }).sessionId === "string") {
            const closeMsg = message as { sessionId: string };
            this._previewTokens.cancel(closeMsg.sessionId);
            this.sessionManager.destroySession(closeMsg.sessionId);
          }
          break;
        }

        case "clear":
          if (typeof message.tabId === "string") {
            this.sessionManager.clearScrollback(message.tabId);
          }
          break;

        case "request-read-directory":
        case "request-open-folder":
        case "request-file-tree-search":
        case "cancel-file-tree-search":
        case "request-subscribe-fs-changes":
        case "request-unsubscribe-fs-changes":
        case "file-tree-reveal-in-os":
        case "file-tree-copy-path":
        case "file-tree-copy-relative-path":
        case "file-tree-delete":
          // File-tree messages are dispatched by FileTreeHost so the
          // sidebar / panel / editor providers share one wiring. See
          // providers/fileTreeHost.ts.
          this.fileTreeHost.handleMessage(message, (response) => this.safePostMessage(response));
          break;

        case "paneEvidence":
          // Ungated by worktree-view visibility on purpose: presence is window
          // state, so a surface showing the sessions body still owns the only
          // view of its panes' titles. The store validates and drops unknown
          // ids, so no surface identity is needed here.
          this.paneEvidence?.report(message);
          break;

        case "openLink":
          if (typeof message.url === "string") {
            void openExternalLink(message.url);
          }
          break;

        case "openFile":
          if (typeof message.path === "string" && typeof message.sessionId === "string") {
            void openFileLink(message, {
              getInitialCwd: (id) => this.sessionManager.getInitialCwd(id),
              getCurrentCwd: (id) => this.sessionManager.getCurrentCwd(id),
              getLiveCwd: (id) => this.sessionManager.getLiveCwd(id),
              workspaceFolders: vscode.workspace.workspaceFolders,
              stat: (uri) => vscode.workspace.fs.stat(uri),
              findFiles: (include, exclude, maxResults, token) =>
                vscode.workspace.findFiles(include, exclude, maxResults, token),
              showWarning: vscode.window.showWarningMessage,
              showTextDocument: vscode.window.showTextDocument,
              showQuickPick: vscode.window.showQuickPick,
              getFileSearchMaxResults: () =>
                vscode.workspace
                  .getConfiguration("anywhereTerminal.fileSearch")
                  .get<number>("maxResults", DEFAULT_FIND_FILES_MAX_RESULTS),
            });
          }
          break;

        case "requestFilePreview":
          if (isValidPreviewRequest(message)) {
            void this.handleRequestFilePreview(message);
          }
          break;

        case "requestVaultSessions":
          void this.handleRequestVaultSessions();
          break;

        case "requestVaultSessionDetail":
          if (typeof message.entryId === "string") {
            void this.handleRequestVaultSessionDetail(
              message.entryId,
              typeof message.limit === "number" ? message.limit : undefined,
              typeof message.requestId === "string" ? message.requestId : undefined,
            );
          }
          break;

        case "requestSubagentPreview":
          void this.handleRequestSubagentPreview(message);
          break;

        case "updateHoverPreviewSetting":
          // Mirrors TerminalViewProvider — webview-driven setting update.
          if (
            typeof (message as { key?: unknown }).key === "string" &&
            (typeof (message as { value?: unknown }).value === "boolean" ||
              typeof (message as { value?: unknown }).value === "number")
          ) {
            void updateHoverPreviewSetting(
              (message as { key: string }).key as Parameters<typeof updateHoverPreviewSetting>[0],
              (message as { value: boolean | number }).value,
            ).catch((err) => {
              console.warn("[AnyWhere Terminal] updateHoverPreviewSetting failed (editor):", err);
            });
          }
          break;

        default:
          break;
      }
    } catch (err) {
      console.error(`[AnyWhere Terminal] Error handling editor message ${message.type}:`, err);
    }
  }

  /**
   * The vault list, so the preview overlay has the entry it opens ON. Mirrors
   * `TerminalViewProvider.handleRequestVaultSessions`; the sequence token drops a
   * refresh a newer request has already superseded, including across the retry
   * sleep, so a stale list can never overwrite a newer one.
   */
  private async handleRequestVaultSessions(): Promise<void> {
    if (!this.vaultService) {
      return;
    }
    const token = ++this._vaultRefreshSeq;
    await handleVaultSessionsRequest({
      webview: this._panel.webview,
      vaultService: this.vaultService,
      isCurrent: () => token === this._vaultRefreshSeq,
      logSuffix: " (editor)",
    });
  }

  /** The overlay's own content. `requestId` is echoed on every reply path — reads
   *  complete out of order, so the webview correlates by that token, not by entry id. */
  private async handleRequestVaultSessionDetail(entryId: string, limit?: number, requestId?: string): Promise<void> {
    if (!this.vaultService) {
      return;
    }
    await handleVaultSessionDetailRequest({
      webview: this._panel.webview,
      vaultService: this.vaultService,
      entryId,
      limit,
      requestId,
    });
  }

  /**
   * Mirrors `TerminalViewProvider.handleRequestSubagentPreview`, except that this
   * panel posts each reply ONCE where the view retries (D5 OBL-4).
   */
  private async handleRequestSubagentPreview(
    message: Extract<WebViewToExtensionMessage, { type: "requestSubagentPreview" }>,
  ): Promise<void> {
    await handleSubagentPreviewRequest(message, {
      sessionManager: this.sessionManager,
      post: (msg) => postOnce(this._panel.webview, msg),
    });
  }

  /**
   * Handle the 'ready' message from the webview.
   * Creates a session via SessionManager and sends 'init' to the webview.
   *
   * MUST be async + await `init` delivery before posting any `restore` /
   * `restoreFromSnapshot` payload — mirrors the round-2 [W4] fix for
   * TerminalViewProvider. Without the await, a transient postMessage
   * failure (50-150ms retry window) would let restore messages arrive at a
   * webview that hasn't processed init, triggering the `deferOpen`
   * mis-wrap with a default-config terminal. See .reviews/round-4.md [W1].
   */
  /** See TerminalViewProvider.postRowActivation — same race, same close (W2). */
  private postRowActivation(): void {
    this.safePostMessage({ type: "worktreeRowActivation", activation: readWorktreeRowActivation() });
  }

  private async onReady(): Promise<void> {
    this._ready = true;

    // Tell the webview which panelId VS Code will use to identify this panel
    // across reloads. The webview persists `{ panelId }` via vscode.setState
    // so the serializer's `state` arg carries it back. See design.md D2.
    this.safePostMessage({ type: "setPanelId", panelId: this._panelId } satisfies SetPanelIdMessage);

    // Post the initial theme so the popup renderer can pick the right Shiki
    // theme before the first hover.
    this.safePostMessage({
      type: "themeChanged",
      kind: themeKindFor(vscode.window.activeColorTheme.kind),
    } satisfies ThemeChangedMessage);

    // Post initial hover-preview settings — see design.md D17.
    this.safePostMessage({
      type: "hoverPreviewSettings",
      settings: readHoverPreviewSettings(),
    });

    try {
      const settings = readTerminalSettings();
      const existingSessions = this.sessionManager.getAllSessionsForView(this._viewId);

      if (existingSessions.length > 0) {
        // Phase A: window-reload revive — sessions survived the grace window.
        // Rebind their webview reference BEFORE replaying scrollback, otherwise
        // the surviving sessions still hold the disposed webview and
        // safePostMessage silently no-ops. See: design.md D3, D12.
        this.sessionManager.updateWebviewForView(this._viewId, this._panel.webview);
        const initDelivered = await this.safeSendWithRetry({
          type: "init",
          tabs: existingSessions,
          config: readTerminalConfig(),
          ...this.fileTreeHost.initPayload(),
          ...(this.worktreeHost?.initPayload() ?? { worktreeHasRepo: false }),
          // Read here, not in the host: this is VS Code configuration, and the
          // host deliberately holds no window API. Initial value only — a later
          // change arrives as its own message, and one that raced this send is
          // re-sent below rather than lost (design.md D5, round-1 W2).
          worktreeRowActivation: readWorktreeRowActivation(),
          vaultActionsAvailable: false,
          // Phase A in-memory re-resolve: live sessions survived, so the chosen scope stands.
          navigationBootstrap: "live",
          navigationHint:
            this._activeNavigation === undefined
              ? undefined
              : this._activeNavigation === null
                ? { activeTabId: null, activePaneId: null }
                : {
                    activeTabId: this._activeNavigation.tabId,
                    activePaneId: this._activeNavigation.paneId,
                  },
        });
        this.postRowActivation();
        if (initDelivered) {
          this.fileTreeHost.notifyInitDelivered();
        }
        if (!initDelivered) {
          console.error("[AnyWhere Terminal] init delivery failed during editor reload — skipping scrollback restore.");
          this.sessionManager.resumeOutputForView(this._viewId);
          return;
        }
        for (const session of existingSessions) {
          const scrollback = this.sessionManager.getScrollbackData(session.id);
          if (scrollback) {
            this.safePostMessage({ type: "restore", tabId: session.id, data: scrollback });
          }
        }
        this.sessionManager.resumeOutputForView(this._viewId);
      } else if (this.restoreSnapshots.length > 0) {
        // Phase B: cross-restart restore — consume staged snapshots from the
        // panel serializer and seed new sessions with the persisted metadata.
        for (const snap of this.restoreSnapshots) {
          const sessionId = this.sessionManager.createSession(this._viewId, this._panel.webview, {
            shell: settings.shell,
            shellArgs: settings.shellArgs,
            cwd: settings.cwd,
            restoreFrom: snap,
          });
          this.sessionManager.attachSessionToPanel(this._panelId, sessionId);
        }
        const restoredSessions = this.sessionManager.getAllSessionsForView(this._viewId);
        // Await init delivery before posting restoreFromSnapshot — same
        // W4 race as TerminalViewProvider. Pre-fix, a transient init drop
        // would deliver restoreFromSnapshot to a webview with no terminal
        // in store.terminals → deferOpen mis-wrap → blank editor tab.
        const initDelivered = await this.safeSendWithRetry({
          type: "init",
          tabs: restoredSessions,
          config: readTerminalConfig(),
          ...this.fileTreeHost.initPayload(),
          ...(this.worktreeHost?.initPayload() ?? { worktreeHasRepo: false }),
          // Read here, not in the host: this is VS Code configuration, and the
          // host deliberately holds no window API. Initial value only — a later
          // change arrives as its own message, and one that raced this send is
          // re-sent below rather than lost (design.md D5, round-1 W2).
          worktreeRowActivation: readWorktreeRowActivation(),
          vaultActionsAvailable: false,
          // Phase B cross-restart: a fresh open, so the surface lands on All.
          navigationBootstrap: "cold",
        });
        this.postRowActivation();
        if (initDelivered) {
          this.fileTreeHost.notifyInitDelivered();
        }
        if (!initDelivered) {
          console.error(
            "[AnyWhere Terminal] init delivery failed during editor restore — skipping restoreFromSnapshot posts.",
          );
          this.sessionManager.resumeOutputForView(this._viewId);
          return;
        }
        for (const snap of this.restoreSnapshots) {
          this.safePostMessage({
            type: "restoreFromSnapshot",
            tabId: snap.metadata.sessionId,
            serializedBuffer: snap.buffer,
            cols: snap.metadata.cols,
            rows: snap.metadata.rows,
            snapshotAt: snap.metadata.snapshotAt,
            shellExited: snap.metadata.shellExited,
            exitCode: snap.metadata.exitCode,
            isSplitPane: snap.metadata.isSplitPane,
            worktreeId: snap.metadata.worktreeId,
          });
        }
        // Resume output flushing for sessions paused by createSession({restoreFrom}).
        // Order is now: init → restoreFromSnapshot (per session) → buffered PTY
        // output flush. See round-1 B3.
        this.sessionManager.resumeOutputForView(this._viewId);
      } else {
        // Cold open: existing behaviour — spawn a fresh session.
        const newSessionId = this.sessionManager.createSession(this._viewId, this._panel.webview, {
          shell: settings.shell,
          shellArgs: settings.shellArgs,
          cwd: settings.cwd,
        });
        this.sessionManager.attachSessionToPanel(this._panelId, newSessionId);
        const tabs = this.sessionManager.getTabsForView(this._viewId);
        // Await delivery before the activation post: an activation that overtakes
        // init reaches a webview with no controller yet and is dropped, and the
        // reloaded and restored branches already await for exactly that reason
        // (.reviews/round-2.md W2).
        const initDelivered = await this.safeSendWithRetry({
          type: "init",
          tabs,
          config: readTerminalConfig(),
          ...this.fileTreeHost.initPayload(),
          ...(this.worktreeHost?.initPayload() ?? { worktreeHasRepo: false }),
          // Read here, not in the host: this is VS Code configuration, and the
          // host deliberately holds no window API. Initial value only — a later
          // change arrives as its own message, and one that raced this send is
          // re-sent below rather than lost (design.md D5, round-1 W2).
          worktreeRowActivation: readWorktreeRowActivation(),
          vaultActionsAvailable: false,
          // Cold open: no scope to preserve; All is the first-run state anyway.
          navigationBootstrap: "cold",
        });
        // Same ordering as the reloaded and restored branches — see W2 in
        // TerminalViewProvider.
        if (initDelivered) {
          this.fileTreeHost.notifyInitDelivered();
          this.postRowActivation();
        }
      }
    } catch (err) {
      console.error("[AnyWhere Terminal] Failed to initialize editor terminal:", err);

      void this.safeSendWithRetry({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to initialize terminal",
        severity: "error",
      });
    }
  }

  /**
   * Safely post a message to the webview, handling both sync throws and async rejections.
   */
  /**
   * `ExtensionToWebViewMessage`, not `unknown`. `init` does NOT come through here —
   * it goes through `safeSendWithRetry`, which is where round-1 B3 actually lived
   * and where round-2 V0 found the narrowing still missing. Typed all the same, so
   * the two senders cannot drift apart again.
   */
  private safePostMessage(message: ExtensionToWebViewMessage): void {
    postOnce(this._panel.webview, message);
  }

  /**
   * Post a message with retry logic for transient postMessage failures.
   * Retries up to `maxRetries` times with a 50ms delay between attempts.
   * Returns true if delivered, false if all attempts failed. Mirrors the
   * implementation in TerminalViewProvider so editor + sidebar/panel
   * providers share the same delivery guarantee. See .reviews/round-4.md [W1].
   */
  /**
   * `ExtensionToWebViewMessage`, not `unknown`. THIS is the sender every `init`
   * goes through, and while it took `unknown` a REQUIRED init field missing from
   * all three of this provider's branches type-checked clean — for a whole change
   * (round-1 B3), and then for a whole fix round after the narrowing went to the
   * wrong function (round-2 V0). The union is what makes an omission a compile
   * error instead of a surface that is silently inert.
   */
  private async safeSendWithRetry(
    message: ExtensionToWebViewMessage,
    maxRetries = 2,
    shouldAbort?: () => boolean,
  ): Promise<boolean> {
    return postWithRetry(this._panel.webview, message, maxRetries, shouldAbort);
  }
}
