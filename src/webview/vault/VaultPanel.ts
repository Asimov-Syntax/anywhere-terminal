// src/webview/vault/VaultPanel.ts — Flat, searchable AI-vault session list.
// See: asimov/changes/add-ai-coding-vault/specs/vault-panel/spec.md,
//      design.md D10 (mirrors FileTreePanel's composition, NOT its Tree).
//
// Renders the aggregated session list as a plain list with a client-side search
// box (no per-keystroke host round-trip). Session titles are UNTRUSTED (derived
// from agent transcripts) — every dynamic string is written via textContent,
// never innerHTML, so a crafted title cannot inject markup.

import type {
  RequestVaultLaunchTargetsMessage,
  RequestVaultMessageRecordMessage,
  RequestVaultSessionDetailMessage,
  RequestVaultSessionsMessage,
  VaultContinueSessionMessage,
  VaultCopyFilePathMessage,
  VaultCopyResumeCommandMessage,
  VaultLaunchTargetsMessage,
  VaultMessageRecordResponseMessage,
  VaultOpenSessionFileMessage,
  VaultOpenWorkingDirMessage,
  VaultRenameSessionMessage,
  VaultResumeMessage,
  VaultRevealInOSMessage,
  VaultSessionDetailResponseMessage,
  VaultWatchSessionMessage,
} from "../../types/messages";
import type { VaultListResult, VaultSessionEntry } from "../../vault/types";
import type { VaultPreviewGeometry } from "../state/WebviewState";
import { attachTooltip, attachTooltipDelegate } from "../ui/Tooltip";
import { ICON_BRANCH, ICON_PLUS } from "../worktree/worktreeIcons";
import { agentLabel, isWithin } from "./format";
import { type GroupMode, groupEntries } from "./grouping";
import { ICON_AGENT, ICON_CHEVRON_DOWN, ICON_CLOSE, ICON_FOLDER, ICON_RECENT, ICON_SEARCH } from "./icons";
import { PreviewController } from "./PreviewController";
import { VaultContextMenu } from "./VaultContextMenu";
import {
  beginInlineRename,
  buildListStatus,
  renderGroupHeader,
  renderRow,
  renderShowMore,
  type VaultRowCallbacks,
} from "./vaultListView";
import { entriesSignature } from "./vaultRenderSignature";

/** Every message the panel can post — all webview→host vault messages carry entryId only. */
export type VaultPanelPostMessage = (
  m:
    | RequestVaultSessionsMessage
    | VaultResumeMessage
    | RequestVaultSessionDetailMessage
    | RequestVaultMessageRecordMessage
    | RequestVaultLaunchTargetsMessage
    | VaultContinueSessionMessage
    | VaultRevealInOSMessage
    | VaultOpenSessionFileMessage
    | VaultOpenWorkingDirMessage
    | VaultCopyResumeCommandMessage
    | VaultCopyFilePathMessage
    | VaultRenameSessionMessage
    | VaultWatchSessionMessage,
) => void;

/** Rows shown per group before a "Show more" affordance keeps the list scannable. */
const MAX_VISIBLE_PER_GROUP = 10;

/**
 * Which BODY the panel shows. Deliberately a sibling of `GroupMode` rather than a
 * fourth value in it: `groupEntries()` buckets already-loaded sessions, so a
 * worktree with zero agents would vanish from a grouping mode. It is a different
 * entity, so it gets a different body (docs/design/worktree-panel-ui.md § 2).
 */
export type VaultView = "sessions" | "worktree";

export interface VaultPanelDeps {
  /** DOM host element (`#vault-panel`). */
  host: HTMLElement;
  postMessage: VaultPanelPostMessage;
  /**
   * Whether this surface can perform vault actions. False on an editor surface,
   * which answers the preview's two reads and none of the action messages — so
   * every control that would post one is absent rather than present and inert
   * (.reviews/round-2.md B4). Defaults to true: the sidebar and panel surfaces
   * are action-capable and predate the flag.
   */
  actionsAvailable?: boolean;
  /** Reserved for future active-session highlighting; mirrors FileTreePanel (D10). */
  getActiveSessionId?: () => string | null;
  /** Initial collapsed state (default true). Read once on construction. */
  getInitialCollapsed?: () => boolean;
  /** Persist the collapsed state whenever it changes. */
  persistCollapsed?: (collapsed: boolean) => void;
  /** Initial "This folder only" filter state (default false). Read once. */
  getInitialFolderOnly?: () => boolean;
  /** Persist the "This folder only" filter state whenever it changes. */
  persistFolderOnly?: (folderOnly: boolean) => void;
  /** Initial grouping mode (default "recent"). Read once on construction. */
  getInitialGroupMode?: () => GroupMode;
  /** Persist the grouping mode whenever it changes. */
  persistGroupMode?: (mode: GroupMode) => void;
  /**
   * The Worktree segment's body (a `WorktreeView.element`). Absent → the fourth
   * segment is not rendered at all, which is what keeps the panel honest before
   * the host can supply a tree.
   */
  worktreeBody?: HTMLElement;
  /** Toolbar "+" while the Worktree view is active. Absent → no create affordance. */
  onCreateWorktree?: () => void;
  /** The search box filters the worktree tree too — branch, path, agent title. */
  onWorktreeQuery?: (query: string) => void;
  /** Initial body (default "sessions"). Read once on construction. */
  /**
   * Whether the Worktree body is being shown — this panel owns both halves of
   * that (`view` and `collapsed`), and the host gates every push on it.
   */
  onWorktreeVisibility?: (visible: boolean) => void;
  getInitialView?: () => VaultView;
  /** Persist the active body whenever it changes. */
  persistView?: (view: VaultView) => void;
  /**
   * Initial floating geometry of the session-preview overlay (size + position +
   * maximized). Read once on construction to restore the user's last layout
   * across reloads / restarts. Absent / null → auto-anchor to the row on open.
   */
  getInitialPreviewGeometry?: () => VaultPreviewGeometry | null;
  /**
   * Persist the preview overlay geometry whenever the user drags / resizes /
   * maximizes it (or `null` is never sent — geometry only grows once set). Wired
   * to `WebviewStateStore.updateState({ vaultPreviewGeometry })` in main.ts.
   */
  persistPreviewGeometry?: (geometry: VaultPreviewGeometry) => void;
  /**
   * Resolve the active terminal pane's CURRENT cwd on demand (live, OSC 7
   * tracked). Pulled on every render so "This folder only" reflects where the
   * focused terminal is right now — not a value captured before OSC 7 fired
   * (e.g. the user opening the vault and toggling the filter on a shell that
   * had already `cd`'d). Falls back to the pushed `setContextCwd` value in
   * tests where this getter is absent.
   */
  getContextCwd?: () => string | null;
  /**
   * Run the collapse animation around the visual state change. Receives an
   * `apply` callback that performs the actual class toggle; the implementation
   * (in `main.ts`) FLIP-animates the shared `#aux-region` in pixels so the
   * file tree (the in-region grow-sibling) doesn't bounce. Called only on
   * user-initiated toggles; the constructor seed applies the change directly.
   * When absent (tests), the change is applied synchronously with no animation.
   */
  animateCollapse?: (apply: () => void) => void;
}

export class VaultPanel {
  private readonly host: HTMLElement;
  private readonly postMessage: VaultPanelPostMessage;

  private readonly headerEl: HTMLElement;
  private readonly collapseBtnEl: HTMLButtonElement;
  private readonly headerMainEl: HTMLElement;
  private readonly searchInput: HTMLInputElement;
  private readonly searchBarEl: HTMLElement;
  private readonly searchBtnEl: HTMLButtonElement;
  private readonly folderToggleEl: HTMLLabelElement;
  private readonly folderCheckboxEl: HTMLInputElement;
  /** Built by `composeControls`, which the constructor calls — hence not readonly. */
  private segmentedEl!: HTMLElement;
  /** Level 1 — which body. */
  private viewToggleEl!: HTMLElement;
  /** Level 2's home: a strip inside the sessions body. */
  private groupBarEl!: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly bodyEl: HTMLElement;
  private readonly listEl: HTMLElement;
  private readonly persistCollapsed?: (collapsed: boolean) => void;
  private readonly persistFolderOnly?: (folderOnly: boolean) => void;
  private readonly persistGroupMode?: (mode: GroupMode) => void;
  private readonly getContextCwd?: () => string | null;
  private readonly animateCollapse?: (apply: () => void) => void;

  private entries: VaultSessionEntry[] = [];
  /** A host-resolved preview waiting for the list that holds its entry (B1). */
  private pendingPreviewId: string | null = null;
  private readonly actionsAvailable: boolean;
  /** Includes the latest deferred projection so duplicate pushes preserve its one-shot flash. */
  private lastRenderSig: string | null = null;
  /** Compare consecutive projections even when only the last one reaches the DOM. */
  private readonly modifiedById = new Map<string, number>();
  private deferredList: { visible: VaultSessionEntry[]; freshIds: Set<string> | null } | null = null;
  private query = "";
  private collapsed = true;
  /** Whether the inline header search is open. Transient — never persisted. */
  private searchActive = false;
  /** "This folder only" filter — scope the list to `contextCwd` when on. */
  private folderOnly = false;
  /** Grouping mode for the list (client-side, persisted). */
  private groupMode: GroupMode = "recent";
  /** Which body is shown. Independent of `groupMode`, which keeps its meaning. */
  private view: VaultView = "sessions";
  private readonly worktreeBodyEl: HTMLElement | null;
  /** Whether the tree holds any repository. False until one is reported. */
  private createAvailable = false;
  private readonly createWorktreeBtn: HTMLButtonElement | null;
  private readonly onWorktreeQuery?: (query: string) => void;
  private readonly persistView?: (view: VaultView) => void;
  private readonly onWorktreeVisibility?: (visible: boolean) => void;
  /** Collapsed group keys (`<mode>:<key>`) — Agent and Folder groups both
   *  collapse; mode-prefixed so an agent id can't clash with a folder cwd. */
  private readonly collapsedGroups = new Set<string>();
  /** Group keys the user has expanded past the per-group row cap ("Show more"). */
  private readonly expandedGroups = new Set<string>();
  /** Active terminal pane's cwd; the folder filter scopes to this. */
  private contextCwd: string | null = null;
  /** Entry id being inline-renamed (enhance-vault-sessions D1). While set, an
   *  incoming list push defers its DOM rebuild so it can't destroy the open
   *  editor mid-edit; the next render after the edit ends repaints. */
  private renamingEntryId: string | null = null;
  /** Right-click context menu (at most one open) — owns its own DOM + listeners. */
  private readonly contextMenu: VaultContextMenu;
  /** Row interaction handlers, passed to the pure `renderRow` builder. */
  private readonly rowCallbacks: VaultRowCallbacks;
  /** Floating session-preview overlay — owns its own DOM, state, and listeners. */
  private readonly preview: PreviewController;
  /** Disposers for resources owned directly by the panel (header tooltips). */
  private readonly disposers: Array<() => void> = [];

  constructor(deps: VaultPanelDeps) {
    this.host = deps.host;
    this.postMessage = deps.postMessage;
    this.actionsAvailable = deps.actionsAvailable ?? true;
    this.contextMenu = new VaultContextMenu({
      host: this.host,
      postMessage: this.postMessage,
      actionsAvailable: this.actionsAvailable,
      beginRename: (entry, row) => this.beginRename(entry, row),
    });
    this.rowCallbacks = {
      onActivate: (entry) => this.preview.open(entry),
      onContextMenu: (entry, ev, row) => this.contextMenu.open(entry, ev, row),
      onResume: this.actionsAvailable
        ? (entryId) => {
            if (this.entries.find((entry) => entry.id === entryId)?.canResume === false) {
              return;
            }
            this.postMessage({ type: "vaultResume", entryId });
          }
        : undefined,
    };
    this.preview = new PreviewController({
      postMessage: this.postMessage,
      actionsAvailable: this.actionsAvailable,
      isContextMenuOpen: () => this.contextMenu.isOpen(),
      closeContextMenu: () => this.contextMenu.close(),
      // VaultPanel owns the list DOM: it resolves the active row live (anchoring)
      // and owns the selection highlight (no cross-module rebind seam).
      getActiveRow: () => this.previewAnchor(),
      syncHighlight: () => this.applyActiveHighlight(),
      getInitialPreviewGeometry: deps.getInitialPreviewGeometry,
      persistPreviewGeometry: deps.persistPreviewGeometry,
    });
    this.persistCollapsed = deps.persistCollapsed;
    this.persistFolderOnly = deps.persistFolderOnly;
    this.persistGroupMode = deps.persistGroupMode;
    this.getContextCwd = deps.getContextCwd;
    this.animateCollapse = deps.animateCollapse;
    this.groupMode = deps.getInitialGroupMode?.() ?? "recent";

    this.host.classList.add("vault-panel");
    this.host.replaceChildren();

    // The header is navigation, not a giant collapse target. Only the dedicated
    // chevron button changes the section state; every control owns its hover.
    const header = document.createElement("div");
    header.className = "vault-header";

    const mainRow = document.createElement("div");
    mainRow.className = "vault-header__main";

    const collapseBtn = document.createElement("button");
    collapseBtn.type = "button";
    collapseBtn.className = "vault-header__collapse-btn";
    collapseBtn.setAttribute("aria-label", "Expand worktrees and sessions");
    collapseBtn.setAttribute("aria-expanded", "false");
    const chevron = document.createElement("span");
    chevron.className = "vault-header__chevron";
    chevron.innerHTML = ICON_CHEVRON_DOWN;
    chevron.setAttribute("aria-hidden", "true");
    collapseBtn.appendChild(chevron);
    collapseBtn.addEventListener("click", () => this.toggleCollapsed());

    mainRow.appendChild(collapseBtn);
    this.collapseBtnEl = collapseBtn;
    this.headerMainEl = mainRow;
    this.headerEl = header;

    // Search stays out of the persistent header so switching Worktrees/Sessions
    // remains available while a query is open.
    const searchBar = document.createElement("div");
    searchBar.className = "vault-header__search";
    searchBar.style.display = "none";
    const searchIcon = document.createElement("span");
    searchIcon.className = "vault-search-icon";
    searchIcon.innerHTML = ICON_SEARCH;
    searchIcon.setAttribute("aria-hidden", "true");
    this.searchInput = document.createElement("input");
    this.searchInput.type = "text";
    this.searchInput.className = "vault-search-input";
    this.searchInput.placeholder = "Search sessions…";
    this.searchInput.setAttribute("aria-label", "Search sessions");
    this.searchInput.addEventListener("input", () => {
      this.query = this.searchInput.value.trim().toLowerCase();
      this.onWorktreeQuery?.(this.query);
      this.renderList();
    });
    this.searchInput.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.exitSearch({ focusButton: true });
      }
    });
    searchBar.append(searchIcon, this.searchInput);
    this.searchBarEl = searchBar;

    const searchBtn = document.createElement("button");
    searchBtn.type = "button";
    searchBtn.className = "vault-header__search-btn";
    searchBtn.innerHTML = ICON_SEARCH;
    searchBtn.setAttribute("aria-label", "Search sessions");
    searchBtn.addEventListener("click", (ev) => {
      ev.stopPropagation(); // don't toggle the panel collapse
      this.toggleSearch();
    });
    this.searchBtnEl = searchBtn;

    header.append(mainRow, searchBtn);

    // Reliable hover/focus tooltips — native `title` doesn't render dependably in
    // VSCode webviews (see fileTree/Tooltip). `getText` for search so the hint
    // tracks the open/close toggle WITHOUT a `title` attribute that would
    // reintroduce the native tooltip. The panel lives for the webview's lifetime
    // (never rebuilt), so these aren't leaked in practice — but `dispose()` still
    // releases them for tests / hot-reload / a future rebuild.
    this.disposers.push(
      attachTooltip(searchBtn, {
        getText: () =>
          this.searchActive
            ? "Close search"
            : this.view === "worktree"
              ? "Search worktrees by branch, path, or agent"
              : "Search sessions by title, folder, or agent",
      }),
    );

    this.worktreeBodyEl = deps.worktreeBody ?? null;
    this.onWorktreeVisibility = deps.onWorktreeVisibility;

    // Create lives in the persistent header and only appears for Worktrees.
    if (this.worktreeBodyEl && deps.onCreateWorktree) {
      this.createWorktreeBtn = document.createElement("button");
      this.createWorktreeBtn.type = "button";
      this.createWorktreeBtn.className = "vault-header__search-btn";
      this.createWorktreeBtn.innerHTML = ICON_PLUS;
      this.createWorktreeBtn.title = "Create worktree";
      this.createWorktreeBtn.setAttribute("aria-label", "Create worktree");
      this.createWorktreeBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        deps.onCreateWorktree?.();
      });
      header.insertBefore(this.createWorktreeBtn, searchBtn);
    } else {
      this.createWorktreeBtn = null;
    }

    // "This folder only" — a checkbox; when checked, scope the list to the
    // active terminal pane's cwd.
    this.folderToggleEl = document.createElement("label");
    this.folderToggleEl.className = "vault-folder-toggle";
    this.folderCheckboxEl = document.createElement("input");
    this.folderCheckboxEl.type = "checkbox";
    this.folderCheckboxEl.className = "vault-folder-toggle-cb";
    const folderText = document.createElement("span");
    folderText.textContent = "This folder only";
    this.folderToggleEl.append(this.folderCheckboxEl, folderText);
    this.folderCheckboxEl.addEventListener("change", () => this.setFolderOnly(this.folderCheckboxEl.checked));

    this.statusEl = document.createElement("div");
    this.statusEl.className = "vault-status";

    this.bodyEl = document.createElement("div");
    this.bodyEl.className = "vault-body";
    this.listEl = document.createElement("div");
    this.listEl.className = "vault-list";
    this.listEl.setAttribute("role", "listbox");
    this.listEl.setAttribute("aria-label", "Sessions");
    // Delegated: renderList() rebuilds every row, so rows carry `data-tip` and
    // nothing is attached or disposed per render. The two `attachTooltip` calls
    // above stay per-element — their targets are never rebuilt and their text is
    // dynamic.
    this.disposers.push(attachTooltipDelegate(this.listEl));
    this.bodyEl.appendChild(this.listEl);
    if (this.worktreeBodyEl) {
      this.bodyEl.appendChild(this.worktreeBodyEl);
    }

    this.host.append(header, searchBar, this.statusEl, this.bodyEl, this.preview.element);

    // Seed collapsed state (default collapsed) — reconciles the HTML's
    // `vault-collapsed` default with any persisted preference.
    this.setCollapsed(deps.getInitialCollapsed?.() ?? true, { persist: false });
    this.setFolderOnly(deps.getInitialFolderOnly?.() ?? false, { persist: false });
    this.onWorktreeQuery = deps.onWorktreeQuery;
    this.persistView = deps.persistView;
    this.view = this.worktreeBodyEl ? (deps.getInitialView?.() ?? "sessions") : "sessions";
    this.composeControls();
  }

  /**
   * Build both control levels and mount them. Called once, from the constructor.
   */
  private composeControls(): void {
    this.segmentedEl = document.createElement("div");
    this.segmentedEl.className = "vault-segmented";
    this.segmentedEl.setAttribute("role", "tablist");
    this.segmentedEl.setAttribute("aria-label", "Group by");
    const segment = (
      into: HTMLElement,
      label: string,
      icon: string,
      hint: string,
      onClick: () => void,
    ): HTMLButtonElement => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.title = hint;
      btn.setAttribute("role", "tab");
      const iconSpan = document.createElement("span");
      iconSpan.className = "vault-segmented-icon";
      iconSpan.innerHTML = icon;
      iconSpan.setAttribute("aria-hidden", "true");
      const labelSpan = document.createElement("span");
      labelSpan.className = "vault-segmented-label";
      labelSpan.textContent = label;
      btn.append(iconSpan, labelSpan);
      btn.addEventListener("click", onClick);
      into.appendChild(btn);
      return btn;
    };
    for (const [mode, label, icon, hint] of [
      ["recent", "Recent", ICON_RECENT, "Group by most recently used"],
      ["agent", "Agent", ICON_AGENT, "Group by agent (Claude / Codex / OpenCode)"],
      ["folder", "Folder", ICON_FOLDER, "Group by working folder"],
    ] as const) {
      const btn = segment(this.segmentedEl, label, icon, hint, () => this.setGroupMode(mode));
      btn.dataset.mode = mode;
    }
    // Level 1 stays in the header so both bodies are always visible and the
    // panel no longer needs an umbrella title row above the actual navigation.
    this.viewToggleEl = document.createElement("div");
    // Both classes: `vault-segmented` IS the segment styling, and re-declaring
    // it under a second selector only adds a descending-specificity rule beside
    // the one the file already carries. `vault-view-toggle` is the hook that
    // names this level, and what the tests address it by.
    this.viewToggleEl.className = "vault-segmented vault-view-toggle";
    this.viewToggleEl.setAttribute("role", "tablist");
    this.viewToggleEl.setAttribute("aria-label", "View");
    for (const [view, label, icon, hint] of [
      ["worktree", "Worktrees", ICON_BRANCH, "Show the workspace's worktrees"],
      ["sessions", "Sessions", ICON_RECENT, "Show agent sessions"],
    ] as const) {
      const btn = segment(this.viewToggleEl, label, icon, hint, () => {
        this.setView(view);
        this.expand();
      });
      btn.dataset.view = view;
      btn.setAttribute("aria-label", label);
      btn.removeAttribute("title");
      this.disposers.push(attachTooltip(btn, { text: hint }));
      btn.addEventListener("click", (ev) => ev.stopPropagation());
    }
    // A toggle whose worktree half leads nowhere would be a control offering a
    // body that does not exist, so it is built only once one is supplied.
    if (this.worktreeBodyEl) {
      this.headerMainEl.appendChild(this.viewToggleEl);
    }
    this.groupBarEl = document.createElement("div");
    this.groupBarEl.className = "vault-groupbar";
    this.groupBarEl.append(this.segmentedEl, this.folderToggleEl);
    this.bodyEl.insertBefore(this.groupBarEl, this.bodyEl.firstChild);
    this.wireTablist(this.viewToggleEl);
    this.wireTablist(this.segmentedEl);
    this.syncView();
    this.syncSegmented();
  }

  /** Which body is active. */
  getView(): VaultView {
    return this.view;
  }

  /**
   * Swap the panel body. Grouping is unaffected: `groupMode` keeps its meaning
   * within the sessions body, so returning to it restores the same grouping.
   */
  /**
   * Whether there is any repository a create could act in. Only the worktree
   * controller knows, and it reports on every tree it receives.
   */
  setCreateWorktreeAvailable(available: boolean): void {
    if (this.createAvailable === available) {
      return;
    }
    this.createAvailable = available;
    this.syncView();
  }

  setView(view: VaultView, opts: { persist?: boolean } = {}): void {
    const next = this.worktreeBodyEl ? view : "sessions";
    if (next === this.view) {
      return;
    }
    this.view = next;
    if (next === "sessions" && this.deferredList) {
      const { visible, freshIds } = this.deferredList;
      this.deferredList = null;
      this.paintList(visible, freshIds);
    }
    this.syncView();
    this.syncSegmented();
    if (opts.persist !== false) {
      this.persistView?.(next);
    }
  }

  private syncView(): void {
    const worktree = this.view === "worktree";
    this.listEl.style.display = worktree ? "none" : "";
    if (this.worktreeBodyEl) {
      this.worktreeBodyEl.style.display = worktree ? "" : "none";
    }
    // Grouping buckets sessions and the Worktree body holds none, so the control
    // is withdrawn rather than left present and inert.
    this.groupBarEl.hidden = worktree;
    // The worktree tree is already folder-scoped, so "This folder only" has
    // nothing to scope and is hidden rather than shown doing nothing.
    this.folderToggleEl.hidden = worktree;
    this.statusEl.hidden = worktree;
    if (this.createWorktreeBtn) {
      // Two gates, not one. The body gate says the control acts on what is
      // showing; the availability gate says there is something to act on at all.
      // An action the view cannot perform is absent, never present and disabled.
      this.createWorktreeBtn.hidden = !worktree || !this.createAvailable;
    }
    this.searchInput.placeholder = worktree ? "Search worktrees…" : "Search sessions…";
    this.searchInput.setAttribute("aria-label", worktree ? "Search worktrees" : "Search sessions");
    if (!this.searchActive) {
      this.searchBtnEl.setAttribute("aria-label", worktree ? "Search worktrees" : "Search sessions");
    }
    this.syncWorktreeVisibility();
  }

  /** A collapsed section shows the body no more than another segment does. */
  private syncWorktreeVisibility(): void {
    this.onWorktreeVisibility?.(this.worktreeBodyEl !== null && this.view === "worktree" && !this.collapsed);
  }

  /** Set the grouping mode (segmented control). Persists unless seeding. */
  setGroupMode(mode: GroupMode, opts: { persist?: boolean } = {}): void {
    if (mode === this.groupMode) {
      return;
    }
    this.groupMode = mode;
    this.syncSegmented();
    if (opts.persist !== false) {
      this.persistGroupMode?.(mode);
    }
    this.renderList();
  }

  /**
   * The ARIA tabs pattern: the tablist is ONE tab stop and arrows move within it.
   * Selection follows focus because neither body needs a host round-trip.
   */
  private wireTablist(el: HTMLElement): void {
    el.addEventListener("keydown", (ev) => {
      const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>("button"));
      const from = buttons.findIndex((b) => b.getAttribute("aria-selected") === "true");
      const last = buttons.length - 1;
      let to: number;
      switch (ev.key) {
        case "ArrowRight":
        case "ArrowDown":
          to = from >= last ? 0 : from + 1;
          break;
        case "ArrowLeft":
        case "ArrowUp":
          to = from <= 0 ? last : from - 1;
          break;
        case "Home":
          to = 0;
          break;
        case "End":
          to = last;
          break;
        default:
          return; // every other key belongs to whatever else is listening
      }
      const target = buttons[to];
      if (!target) {
        return;
      }
      ev.preventDefault();
      target.click();
      target.focus();
    });
  }

  private syncSegmented(): void {
    // role="tab" → active state is communicated via aria-selected, not aria-pressed (W7).
    for (const el of [this.segmentedEl, this.viewToggleEl]) {
      for (const btn of Array.from(el.querySelectorAll<HTMLButtonElement>("button"))) {
        // The grouping tablist is only shown in the sessions body, so its
        // selection is the grouping alone.
        const selected = btn.dataset.view ? this.view === btn.dataset.view : btn.dataset.mode === this.groupMode;
        btn.setAttribute("aria-selected", selected ? "true" : "false");
        // Roving: focus order follows selection, so Tab lands on the value the
        // control is currently showing rather than always on its first.
        btn.tabIndex = selected ? 0 : -1;
      }
    }
  }

  /** Whether the vault section is collapsed to its header strip. */
  isCollapsed(): boolean {
    return this.collapsed;
  }

  /** Whether the "This folder only" filter is active (gates the cwd re-query). */
  isFolderOnly(): boolean {
    return this.folderOnly;
  }

  /**
   * Collapse/expand the section. Persists unless `persist: false`, and animates
   * on the same condition: every caller is the user's own toggle except the
   * constructor seed, which must land instantly.
   */
  setCollapsed(collapsed: boolean, opts: { persist?: boolean } = {}): void {
    const wasCollapsed = this.collapsed;
    this.collapsed = collapsed;
    // The class toggle is what changes the flex layout; the animator FLIPs the
    // region around it (pixel basis, no grow tween → the file tree doesn't
    // bounce). User-initiated toggles animate; the constructor seed (persist:
    // false) and the no-animator case (tests) apply the change instantly.
    const applyVisual = (): void => {
      this.host.classList.toggle("vault-collapsed", collapsed);
    };
    if (collapsed !== wasCollapsed && opts.persist !== false && this.animateCollapse) {
      this.animateCollapse(applyVisual);
    } else {
      applyVisual();
    }
    this.collapseBtnEl.setAttribute("aria-expanded", collapsed ? "false" : "true");
    this.collapseBtnEl.setAttribute(
      "aria-label",
      collapsed ? "Expand worktrees and sessions" : "Collapse worktrees and sessions",
    );
    if (opts.persist !== false) {
      this.persistCollapsed?.(collapsed);
    }
    // Becoming visible → re-read the session list (the agents' on-disk files
    // are the source of truth, D2; matches the "refresh on open" spec). Only
    // on the collapsed→expanded transition so re-collapsing doesn't fetch and
    // an already-open panel isn't re-fetched on a no-op.
    this.syncWorktreeVisibility();
    if (!collapsed && wasCollapsed) {
      // Drop the render-guard key so the first response after re-expand always
      // paints, rather than being skipped as "unchanged" against a pre-collapse
      // signature (the list DOM may have been cleared/altered while hidden).
      this.lastRenderSig = null;
      this.requestRefresh();
    }
  }

  /** Toggle collapsed state (chevron / file-tree toolbar button). */
  toggleCollapsed(): void {
    this.setCollapsed(!this.collapsed);
  }

  /** Expand the section if collapsed (the `openVault` command path). */
  expand(): void {
    if (this.collapsed) {
      this.setCollapsed(false);
    }
  }

  /** Header search button: open the inline search, or close it if already open. */
  private toggleSearch(): void {
    if (this.searchActive) {
      this.exitSearch({ focusButton: true });
    } else {
      this.enterSearch();
    }
  }

  /**
   * Open search below the persistent header and focus it.
   */
  private enterSearch(): void {
    if (this.searchActive) {
      return;
    }
    if (this.collapsed) {
      this.setCollapsed(false);
    }
    this.searchActive = true;
    this.headerEl.classList.add("is-searching");
    this.searchBarEl.style.display = "flex";
    this.searchBtnEl.innerHTML = ICON_CLOSE;
    this.searchBtnEl.setAttribute("aria-label", "Close search");
    this.searchInput.value = "";
    this.searchInput.focus();
  }

  /** Close search and clear any active query. */
  private exitSearch(opts: { focusButton?: boolean } = {}): void {
    if (!this.searchActive) {
      return;
    }
    this.searchActive = false;
    this.headerEl.classList.remove("is-searching");
    this.searchBarEl.style.display = "none";
    this.searchBtnEl.innerHTML = ICON_SEARCH;
    this.searchBtnEl.setAttribute("aria-label", this.view === "worktree" ? "Search worktrees" : "Search sessions");
    this.searchInput.value = "";
    if (this.query) {
      this.query = "";
      this.onWorktreeQuery?.("");
      this.renderList();
    }
    if (opts.focusButton) {
      this.searchBtnEl.focus();
    }
  }

  /**
   * Update the active terminal pane's cwd that the "This folder only" filter
   * scopes to. Re-renders only when the filter is on (otherwise nothing visible
   * changes). Called when the user selects a different pane / switches tabs.
   */
  setContextCwd(cwd: string | null): void {
    if (cwd === this.contextCwd) {
      return;
    }
    this.contextCwd = cwd;
    this.syncFolderToggleTitle();
    if (this.folderOnly) {
      this.renderList();
    }
  }

  /** Toggle the "This folder only" filter (the search-row toggle button). */
  toggleFolderOnly(): void {
    this.setFolderOnly(!this.folderOnly);
  }

  /** Set the "This folder only" filter. Persists unless `persist: false`. */
  setFolderOnly(folderOnly: boolean, opts: { persist?: boolean } = {}): void {
    this.folderOnly = folderOnly;
    this.folderCheckboxEl.checked = folderOnly;
    this.folderToggleEl.classList.toggle("is-active", folderOnly);
    this.syncFolderToggleTitle();
    if (opts.persist !== false) {
      this.persistFolderOnly?.(folderOnly);
    }
    this.renderList();
  }

  private syncFolderToggleTitle(): void {
    this.folderToggleEl.title =
      this.folderOnly && this.contextCwd
        ? `Showing sessions in ${this.contextCwd}`
        : "Show only sessions in the active terminal's folder";
  }

  /** Ask the host to (re-)read the agents' session stores. */
  requestRefresh(): void {
    this.postMessage({ type: "requestVaultSessions" });
  }

  /**
   * Render the aggregated result; preserves the current search query. `this.entries`
   * is ALWAYS updated (so client-side search/filter never operate on stale data),
   * but the DOM re-render is skipped when the entries are equivalent to what is
   * already painted (cache-vault-load D6) — the common case for the cache→fresh
   * refresh — so an open preview, scroll position, and selection are undisturbed.
   */
  render(result: VaultListResult): void {
    this.entries = result.entries;
    this.openPendingPreview();
    // Keep the open preview's entry reference live even when the DOM re-render is
    // skipped below — preview re-render paths (e.g. "show more steps") read
    // `activePreviewEntry` directly, so a skipped render must not leave it stale.
    const activeId = this.preview.activeEntryId;
    if (activeId) {
      const fresh = result.entries.find((e) => e.id === activeId);
      if (fresh) {
        this.preview.refreshActiveEntry(fresh);
      }
    }
    // An inline rename is open: defer the DOM rebuild so an auto-refresh push
    // can't destroy the editor mid-edit. Drop the guard key so the next render
    // (after the edit commits/cancels) repaints against the fresh entries.
    if (this.renamingEntryId) {
      this.lastRenderSig = null;
      return;
    }
    // Local filters update this key too; an unchanged push must not disturb selection or flash.
    if (this.currentSignature() === this.lastRenderSig) {
      return;
    }
    this.renderList(this.computeFreshIds());
  }

  /** An empty baseline must not flash the entire initial list. */
  private computeFreshIds(): Set<string> {
    const fresh = new Set<string>();
    if (this.modifiedById.size === 0) {
      return fresh;
    }
    for (const e of this.entries) {
      const prev = this.modifiedById.get(e.id);
      if (prev === undefined || e.modified > prev) {
        fresh.add(e.id);
      }
    }
    return fresh;
  }

  /** Signature of the full rendered projection: entries + every input renderList
   *  consumes (search query, folder-only + the live context cwd it re-pulls,
   *  group mode), including changes made while Sessions is hidden. */
  private currentSignature(): string {
    const liveCwd = this.getContextCwd ? this.getContextCwd() : this.contextCwd;
    return JSON.stringify([
      entriesSignature(this.entries),
      this.query,
      this.folderOnly,
      liveCwd ?? null,
      this.groupMode,
    ]);
  }

  private matchesQuery(entry: VaultSessionEntry): boolean {
    if (!this.query) {
      return true;
    }
    return (
      entry.title.toLowerCase().includes(this.query) ||
      entry.cwd.toLowerCase().includes(this.query) ||
      agentLabel(entry.agent).toLowerCase().includes(this.query) ||
      entry.agent.toLowerCase().includes(this.query)
    );
  }

  /** When "This folder only" is on, scope to the active pane's cwd subtree. */
  private matchesFolder(entry: VaultSessionEntry): boolean {
    if (!this.folderOnly || !this.contextCwd) {
      return true;
    }
    return isWithin(entry.cwd, this.contextCwd);
  }

  private renderStatus(visibleCount: number): void {
    const status = buildListStatus({
      totalCount: this.entries.length,
      visibleCount,
      folderOnly: this.folderOnly,
      contextCwd: this.contextCwd,
      query: this.query,
    });
    this.statusEl.replaceChildren(...(status ? [status] : []));
  }

  private renderList(freshIds: Set<string> | null = null): void {
    // Pull the freshest active-pane cwd before filtering so "This folder only"
    // reflects where the focused terminal is NOW. The pushed `setContextCwd`
    // value is captured at mount / pane-change, which can be null if OSC 7
    // hadn't fired yet — without this live pull the toggle is a no-op (the
    // filter falls through to "show all" on a null contextCwd).
    if (this.getContextCwd) {
      this.contextCwd = this.getContextCwd();
      this.syncFolderToggleTitle();
    }
    const visible = this.entries.filter((e) => this.matchesFolder(e) && this.matchesQuery(e));
    this.lastRenderSig = this.currentSignature();
    this.modifiedById.clear();
    for (const e of this.entries) {
      this.modifiedById.set(e.id, e.modified);
    }
    if (this.view === "worktree") {
      this.deferredList = { visible, freshIds };
      return;
    }
    this.paintList(visible, freshIds);
  }

  private listGroups(visible: VaultSessionEntry[]) {
    return groupEntries(visible, this.groupMode).map((group) => {
      const collapsed = this.collapsedGroups.has(`${group.mode}:${group.key}`);
      const expanded = this.expandedGroups.has(group.key);
      const shown = collapsed ? [] : expanded ? group.entries : group.entries.slice(0, MAX_VISIBLE_PER_GROUP);
      return { group, collapsed, shown };
    });
  }

  private previewAnchor(): HTMLElement | null {
    const id = this.preview.activeEntryId;
    if (!this.deferredList) {
      return this.findRow(id);
    }
    // A display:none list has the same zero rect as its rows, but filtered or capped rows had no anchor.
    const groups = this.listGroups(this.deferredList.visible);
    return groups.some(({ shown }) => shown.some((entry) => entry.id === id)) ? this.listEl : null;
  }

  private paintList(visible: VaultSessionEntry[], freshIds: Set<string> | null): void {
    this.renderStatus(visible.length);

    // Preserve the scroll position across the rebuild so an auto-refresh push (or
    // any re-render) doesn't jump the list back to the top (enhance-vault-sessions
    // D4 — non-disruptive auto-update). The selection highlight is re-derived from
    // the preview's active entryId below, and the preview overlay is separate DOM
    // (untouched here), so an open preview also survives.
    const prevScrollTop = this.bodyEl.scrollTop;
    this.listEl.replaceChildren();
    // Recent → flat list (no group headers). Agent/Folder → grouped headers.
    for (const { group, collapsed, shown } of this.listGroups(visible)) {
      if (group.mode !== "recent") {
        this.listEl.appendChild(
          renderGroupHeader(group.mode, group.key, group.label, group.entries.length, collapsed, () =>
            this.toggleGroup(group.mode, group.key),
          ),
        );
        if (collapsed) {
          continue; // group collapsed → skip its rows
        }
      }
      for (const entry of shown) {
        const fresh = freshIds?.has(entry.id) ?? false;
        this.listEl.appendChild(renderRow(entry, { hideCwd: group.hideCwd, fresh }, this.rowCallbacks));
      }
      const overflow = group.entries.length - shown.length;
      if (overflow > 0) {
        const key = group.key;
        this.listEl.appendChild(
          renderShowMore(overflow, () => {
            this.expandedGroups.add(key);
            this.renderList();
          }),
        );
      }
    }

    // A re-render rebuilds every row, so the open preview's selection highlight
    // lands on a now-detached node. Re-derive it from the active entryId against
    // the fresh rows (W4). If that row is gone (filtered / collapsed / behind "show
    // more"), nothing is highlighted — the preview stays open, just unanchored.
    this.applyActiveHighlight();

    // Restore the pre-rebuild scroll position (clamped by the browser to the new
    // content height). Keeps an auto-refresh update from scrolling the list.
    this.bodyEl.scrollTop = prevScrollTop;
  }

  /** The list row for an entryId (or null). Matches on `dataset.entryId` rather
   *  than a `[data-entry-id="…"]` selector so the `:` separator needs no CSS escaping. */
  private findRow(entryId: string | null): HTMLElement | null {
    if (!entryId) {
      return null;
    }
    return (
      Array.from(this.listEl.querySelectorAll<HTMLElement>(".vault-row")).find((r) => r.dataset.entryId === entryId) ??
      null
    );
  }

  /** Re-derive the selection highlight from the preview's active entryId: clear any
   *  stale `aria-selected`, then mark the active row if it is currently visible.
   *  Single owner of the highlight (the panel owns the list DOM). */
  private applyActiveHighlight(): void {
    for (const r of Array.from(this.listEl.querySelectorAll<HTMLElement>('.vault-row[aria-selected="true"]'))) {
      r.removeAttribute("aria-selected");
    }
    this.findRow(this.preview.activeEntryId)?.setAttribute("aria-selected", "true");
  }

  private toggleGroup(mode: GroupMode, key: string): void {
    const groupKey = `${mode}:${key}`;
    if (this.collapsedGroups.has(groupKey)) {
      this.collapsedGroups.delete(groupKey);
    } else {
      this.collapsedGroups.add(groupKey);
    }
    this.renderList();
  }

  /** Begin an inline rename of a row (context-menu "Rename"). Guards the row from
   *  a concurrent list rebuild while editing, then commits by posting the rename —
   *  the host round-trips an overlaid list that repaints the row (D1). */
  private beginRename(entry: VaultSessionEntry, row: HTMLElement): void {
    // No rename editor on a surface that cannot commit it — an inline field that
    // silently discards the new name is worse than no field (B4).
    if (!this.actionsAvailable) {
      return;
    }
    const titleEl = row.querySelector<HTMLElement>(".vault-row-title");
    if (!titleEl) {
      return;
    }
    this.renamingEntryId = entry.id;
    beginInlineRename(titleEl, entry, {
      commit: (name) => this.postMessage({ type: "vaultRenameSession", entryId: entry.id, name }),
      onDone: () => {
        this.renamingEntryId = null;
        // render() deferred rebuilds while editing (lastRenderSig = null). A commit
        // round-trips a fresh push that repaints; an Esc-cancel does not, so if an
        // auto-refresh landed mid-edit the DOM is stale — repaint now against the
        // stored entries (W4).
        if (this.lastRenderSig === null) {
          this.renderList();
        }
      },
    });
  }

  /**
   * Open the preview for an entry named by id — the worktree panel's route into
   * the overlay it does not own. False when this list holds no such entry, which
   * is what a session outside the current filter or scope looks like from here.
   */
  /**
   * Whether the session preview is open over this panel.
   *
   * The Worktree drawer's Escape handler defers to it: `FloatingPreviewShell`
   * never moves focus, so an Escape pressed with the preview up still targets
   * the row underneath, and the drawer would otherwise close the wrong layer —
   * and stop the preview closing at all, since the preview listens on `document`
   * in the bubble phase.
   */
  isPreviewOpen(): boolean {
    return this.preview.isOpen();
  }

  openPreviewById(entryId: string): boolean {
    this.expand();
    const entry = this.entries.find((e) => e.id === entryId);
    if (!entry) {
      // The vault list is fetched independently of the worktree tree, so a
      // preview raised before it lands would otherwise be discarded even though
      // the host resolved it (round-1 B1). One slot, not a queue: a second
      // request supersedes the first, exactly as opening two previews would.
      this.pendingPreviewId = entryId;
      this.requestRefresh();
      return false;
    }
    this.pendingPreviewId = null;
    this.preview.open(entry);
    return true;
  }

  /** Open a preview that was waiting on this list. */
  private openPendingPreview(): void {
    const pending = this.pendingPreviewId;
    if (pending === null) {
      return;
    }
    const entry = this.entries.find((e) => e.id === pending);
    if (!entry) {
      return;
    }
    this.pendingPreviewId = null;
    this.preview.open(entry);
  }

  /** Host → webview session-detail reply — forwarded to the preview controller. */
  handleSessionDetailResponse(msg: VaultSessionDetailResponseMessage): void {
    this.preview.handleSessionDetailResponse(msg);
  }

  handleLaunchTargets(msg: VaultLaunchTargetsMessage): void {
    this.preview.handleLaunchTargets(msg);
  }

  handleMessageRecordResponse(msg: VaultMessageRecordResponseMessage): void {
    this.preview.handleMessageRecordResponse(msg);
  }

  /** Release every owned resource: the context menu, preview controller, and
   * header tooltip. */
  dispose(): void {
    this.contextMenu.close();
    this.preview.dispose();
    for (const dispose of this.disposers) {
      dispose();
    }
    this.disposers.length = 0;
  }
}
