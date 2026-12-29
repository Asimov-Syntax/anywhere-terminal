// src/webview/TabBarUtils.ts — Tab bar rendering utility
//
// Extracted for testability. Pure DOM rendering function with dependency injection.
// See: docs/design/flow-multi-tab.md#Data-Routing-Architecture

import { getAllSessionIds, type SplitNode } from "./SplitModel";
import type { TerminalInstance } from "./state/WebviewStateStore";
import { attachTooltip } from "./ui/Tooltip";
import { ICON_BRANCH } from "./worktree/worktreeIcons";

/** Minimal terminal info needed for tab bar rendering. */
const scopeTooltipDisposers = new WeakMap<HTMLElement, () => void>();
const scopeResizeObservers = new WeakMap<HTMLElement, ResizeObserver>();

type ScopeDensity = "full" | "kind" | "icon";

export function chooseScopeDensity(availableWidth: number, widths: { full: number; kind: number }): ScopeDensity {
  if (availableWidth >= widths.full) {
    return "full";
  }
  if (availableWidth >= widths.kind) {
    return "kind";
  }
  return "icon";
}

function syncScopeDensity(tabBarEl: HTMLElement): void {
  const scope = tabBarEl.querySelector<HTMLElement>(":scope > .tab-scope");
  if (!scope) {
    return;
  }
  // JSDOM and detached callers have no layout. Full is the honest fallback;
  // the browser re-runs this through ResizeObserver once a real width exists.
  if (tabBarEl.clientWidth <= 0) {
    scope.dataset.density = "full";
    return;
  }
  const occupied = Array.from(tabBarEl.children)
    .filter((child) => child !== scope)
    .reduce((total, child) => total + (child as HTMLElement).offsetWidth, 0);
  const available = Math.max(0, tabBarEl.clientWidth - occupied);
  const measure = (density: "full" | "kind"): number => {
    scope.dataset.density = density;
    return scope.scrollWidth;
  };
  const widths = {
    full: measure("full"),
    kind: measure("kind"),
  };
  scope.dataset.density = chooseScopeDensity(available, widths);
}

function observeScopeDensity(tabBarEl: HTMLElement): void {
  if (scopeResizeObservers.has(tabBarEl) || typeof ResizeObserver === "undefined") {
    return;
  }
  const observer = new ResizeObserver(() => syncScopeDensity(tabBarEl));
  observer.observe(tabBarEl);
  scopeResizeObservers.set(tabBarEl, observer);
}

export interface TabInfo {
  /** Auto-derived name (default "Terminal N"; mutated by OSC title events). */
  name: string;
  /** User-supplied name; when non-null wins over `name` in the rendered label. */
  customName?: string | null;
  /** Stable linked-worktree owner. Absent means main. */
  worktreeId?: string;
  /** Whether the terminal process has exited. */
  exited?: boolean;
  /** Recent PTY output activity for the status indicator. */
  activityStatus?: "idle" | "running" | "waiting";
}

/** Minimal store interface for buildTabBarData — avoids importing full WebviewStateStore. */
export interface TabBarDataSource {
  tabLayouts: Map<string, SplitNode>;
  tabActivePaneIds: Map<string, string>;
  terminals: Map<string, TerminalInstance>;
}

/** Linked-owner filter projected from the total active owner. Main is absent. */
export interface TabBarScope {
  worktreeId: string;
  /** Presence decorates hidden waiting counts; it never decides membership. */
  waiting?: ReadonlySet<string>;
}

/** Main is the absence of a linked owner; linked membership matches one stable id. */
export function inScope(scope: TabBarScope | undefined, _paneId: string, stableOwner?: string): boolean {
  return scope ? stableOwner === scope.worktreeId : stableOwner === undefined;
}

function ownerOf(store: TabBarDataSource, paneId: string): string | undefined {
  return store.terminals.get(paneId)?.worktreeId;
}

/**
 * Build a filtered terminals map for tab bar rendering.
 * Only includes "root" tabs (those with a tabLayout entry).
 * For split tabs, uses the active pane's name.
 */
/**
 * A pane's auto-derived label, falling back to the `Terminal N` it started with
 * when the program cleared its title. Resolved here rather than at each render
 * site so root tabs and split tabs cannot disagree about it, and so nothing
 * downstream has to know that an empty `name` is a real state
 * (process-title-tracking § "OSC Title Change Handling").
 */
function labelFor(instance: TerminalInstance | undefined): string | undefined {
  if (!instance) {
    return undefined;
  }
  return instance.name === "" ? instance.defaultName : instance.name;
}

/**
 * What the bar draws, and what it is holding back.
 *
 * One return rather than a map plus a second query: the count is over exactly the
 * tabs this pass DROPPED, so there is only ever one definition of "hidden". A
 * separate counter would be a second implementation of the filter, and the two
 * would drift into a badge naming panes the bar does not agree are missing.
 */
export interface TabBarData {
  tabs: Map<string, TabInfo>;
  /** Hidden tabs holding a waiting pane. `0` renders no mark at all, never a zero. */
  hiddenWaiting: number;
}

/**
 * Whether any pane of a hidden tab needs a human, by EITHER source.
 *
 * An exited pane is excluded the way the split aggregation already excludes it —
 * a finished process is not waiting on anybody. The unit is the TAB: a split with
 * two waiting panes is one hidden thing and counts once (worktree-scope.md § 4.2).
 */
function tabIsWaiting(paneIds: readonly string[], store: TabBarDataSource, waiting: ReadonlySet<string>): boolean {
  return paneIds.some((paneId) => {
    const instance = store.terminals.get(paneId);
    if (instance?.exited) {
      return false;
    }
    return instance?.activityStatus === "waiting" || waiting.has(paneId);
  });
}

export function buildTabBarData(store: TabBarDataSource, scope?: TabBarScope): TabBarData {
  const tabTerminals = new Map<string, TabInfo>();
  const waiting = scope?.waiting ?? new Set<string>();
  let hiddenWaiting = 0;
  for (const [tabId, layout] of store.tabLayouts) {
    if (layout.type === "branch") {
      // Split tab — show active pane's name and exited state. Custom name lives
      // on the root tab and wins over per-pane process names (see add-tab-rename
      // design.md D5 + split-focus-management spec). Activity aggregates across
      // panes: any non-exited leaf still producing output lights the tab.
      const activePaneId = store.tabActivePaneIds.get(tabId) ?? tabId;
      const activeInstance = store.terminals.get(activePaneId);
      const rootInstance = store.terminals.get(tabId);
      // Split children inherit their source owner's stable id. Membership is
      // still checked per live leaf so collapsed layouts keep their owner.
      const sessionIds = getAllSessionIds(layout);
      if (!sessionIds.some((sid) => inScope(scope, sid, ownerOf(store, sid)))) {
        // Counted HERE, at the drop, which is why a split can never be presented
        // and counted at once.
        if (tabIsWaiting(sessionIds, store, waiting)) {
          hiddenWaiting += 1;
        }
        continue;
      }
      const leaves = sessionIds.map((sid) => store.terminals.get(sid));
      const anyWaiting = leaves.some((inst) => inst?.activityStatus === "waiting" && !inst.exited);
      const anyRunning = leaves.some((inst) => inst?.activityStatus === "running" && !inst.exited);
      tabTerminals.set(tabId, {
        name: labelFor(activeInstance) ?? labelFor(rootInstance) ?? tabId,
        customName: rootInstance?.customName ?? null,
        exited: (activeInstance ?? rootInstance)?.exited,
        activityStatus: anyWaiting ? "waiting" : anyRunning ? "running" : "idle",
        worktreeId: activeInstance?.worktreeId ?? rootInstance?.worktreeId,
      });
    } else {
      // Single pane tab. The scope decision is keyed by the LEAF's session id, not
      // the tab id: collapsing a split leaves the tab keyed by its original pane
      // while the surviving leaf carries another, and judging the dead id hid the
      // live pane from the filter entirely (round-2 W3). The name lookup below is
      // pre-existing and stays keyed by the tab.
      const paneId = layout.sessionId;
      const instance = store.terminals.get(tabId);
      const presented = inScope(scope, paneId, ownerOf(store, paneId));
      if (instance && presented) {
        tabTerminals.set(tabId, {
          name: labelFor(instance) ?? tabId,
          customName: instance.customName,
          exited: instance.exited,
          activityStatus: instance.activityStatus,
          worktreeId: instance.worktreeId,
        });
      } else if (!presented && tabIsWaiting([paneId], store, waiting)) {
        // Gated on HIDDENNESS, not on holding an instance: the split branch counts
        // a pane on presence evidence alone, and a leaf the surface has not built
        // an instance for yet is the same hidden waiting thing (round-1 W5).
        hiddenWaiting += 1;
      }
    }
  }
  return { tabs: tabTerminals, hiddenWaiting };
}

interface TabHandlers {
  id: string;
  onTabClick: (tabId: string) => void;
  onTabClose: (tabId: string) => void;
  onTabRename?: (tabId: string, tabEl: HTMLElement) => void;
}

const tabHandlers = new WeakMap<HTMLElement, TabHandlers>();

/** Dependencies for renderTabBar — injected for testability. */
export interface RenderTabBarDeps {
  tabBarEl: HTMLElement;
  terminals: Map<string, TabInfo>;
  activeTabId: string | null;
  onTabClick: (tabId: string) => void;
  onTabClose: (tabId: string) => void;
  /** Create in the scoped worktree when one is selected; otherwise use defaults. */
  onAddClick: (worktreeId?: string) => void;
  /**
   * Double-click on a tab triggers inline rename. Receives the tab id and the
   * tab element so the caller can spawn an overlay anchored to it.
   * Optional so tests not exercising rename can omit it.
   */
  onTabRename?: (tabId: string, tabEl: HTMLElement) => void;
  /**
   * Hook called at the tail of renderTabBar — used by callers to reposition
   * an active inline-rename overlay over the (possibly re-rendered) tab DOM.
   */
  onAfterRender?: () => void;
  /**
   * Present exactly while this surface is scoped, which is why it is ONE field
   * rather than a boolean beside a label: the chip is the only thing on screen
   * saying the list is a subset, and a filter without it is the invisible filter
   * the whole change exists to avoid. It is also the SECOND, independent reason
   * for the bar to be visible — not a reinterpretation of the tab count — so a
   * scope filtering down to one tab cannot hide its own escape hatch (D3, D4).
   */
  scope?: {
    worktreeId: string;
    label: string;
    /**
     * Hidden tabs holding a waiting pane. `0` or absent renders NO mark — a badge
     * that is always there is a badge nobody reads (worktree-scope.md § 4.2).
     */
    hiddenWaiting?: number;
  };
}

/**
 * Render the tab bar UI inside the given element.
 *
 * - Reconciles tab elements by ID so in-flight pointer events survive updates
 * - Updates tab name, status, active state, and close button in place
 * - Appends "+" add button
 * - Hides tab bar when <= 1 tab and the surface is unscoped (clean single-tab UX)
 * - Shows tab bar when 2+ tabs, or whatever the count while the surface is scoped
 */
export function renderTabBar(deps: RenderTabBarDeps): void {
  const { tabBarEl, terminals, activeTabId, onTabClick, onTabClose, onAddClick, onTabRename, onAfterRender, scope } =
    deps;

  if (scope) {
    tabBarEl.dataset.worktreeScope = "active";
  } else {
    delete tabBarEl.dataset.worktreeScope;
  }

  const existingTabs = new Map<string, HTMLDivElement>();
  for (const child of Array.from(tabBarEl.children)) {
    if (child instanceof HTMLDivElement && child.classList.contains("tab-item") && child.dataset.tabId) {
      existingTabs.set(child.dataset.tabId, child);
    }
  }

  // The scope control shares the reconciled child list with tabs and "+", but
  // stays at the right edge so terminal identity still reads left-to-right.
  let chip = tabBarEl.querySelector<HTMLDivElement>(":scope > .tab-scope") ?? undefined;
  if (scope) {
    if (!chip) {
      chip = document.createElement("div");
      chip.className = "tab-scope";
      // A generic div carries no role, and an `aria-label` on one is not a
      // dependable accessible name — a screen reader would reach the branch and
      // the clear button without ever being told the list is filtered.
      chip.setAttribute("role", "group");
      const content = document.createElement("span");
      content.className = "tab-scope-chip";
      const icon = document.createElement("span");
      icon.className = "tab-scope-icon";
      icon.innerHTML = ICON_BRANCH;
      icon.setAttribute("aria-hidden", "true");
      const kind = document.createElement("span");
      kind.className = "tab-scope-kind";
      kind.textContent = "Worktree";
      const name = document.createElement("span");
      name.className = "tab-scope-name";
      content.append(icon, kind, name);
      chip.appendChild(content);
    }
    const name = chip.querySelector<HTMLElement>(".tab-scope-name");
    if (name && name.textContent !== scope.label) {
      name.textContent = scope.label;
    }
    // Said, not implied by a visual mark: the bar looks complete either way, so
    // the only thing distinguishing a subset from the whole list is this sentence.
    chip.dataset.scopeLabel = `Worktree: ${scope.label}`;
    chip.setAttribute("aria-label", `Showing only tabs in ${scope.label}`);
    if (!scopeTooltipDisposers.has(chip)) {
      scopeTooltipDisposers.set(chip, attachTooltip(chip, { getText: () => chip?.dataset.scopeLabel ?? "" }));
    }
    const hidden = scope.hiddenWaiting ?? 0;
    const content = chip.querySelector<HTMLElement>(".tab-scope-chip");
    let badge = content?.querySelector<HTMLSpanElement>(".tab-scope-badge") ?? undefined;
    if (hidden > 0 && content) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "tab-scope-badge";
        content.appendChild(badge);
      }
      badge.textContent = String(hidden);
      chip.setAttribute(
        "aria-label",
        `Showing terminals in ${scope.label}; ${hidden} hidden ${hidden === 1 ? "tab needs" : "tabs need"} you`,
      );
    } else {
      badge?.remove();
    }
  } else if (chip) {
    scopeTooltipDisposers.get(chip)?.();
    scopeTooltipDisposers.delete(chip);
    chip.remove();
    chip = undefined;
  }

  const orderedTabs: HTMLDivElement[] = [];
  for (const [id, instance] of terminals) {
    let tab = existingTabs.get(id);
    if (!tab) {
      tab = document.createElement("div");
      const statusSpan = document.createElement("span");
      statusSpan.className = "tab-status";
      statusSpan.setAttribute("aria-hidden", "true");
      tab.appendChild(statusSpan);

      const nameSpan = document.createElement("span");
      nameSpan.className = "tab-name";
      tab.appendChild(nameSpan);

      const closeBtn = document.createElement("button");
      closeBtn.className = "tab-close";
      closeBtn.textContent = "\u00d7";
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", "Close terminal tab");
      closeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        const handlers = tabHandlers.get(tab!);
        if (handlers) {
          handlers.onTabClose(handlers.id);
        }
      });
      closeBtn.addEventListener("dblclick", (event) => event.stopPropagation());
      tab.appendChild(closeBtn);

      tab.addEventListener("click", (event) => {
        // The second click of a native double-click is followed by `dblclick`.
        // Skip only that click; unlike the old timestamp heuristic, this cannot
        // consume a later click after a keyboard/programmatic tab switch.
        if (event.detail > 1) {
          return;
        }
        const handlers = tabHandlers.get(tab!);
        if (handlers) {
          handlers.onTabClick(handlers.id);
        }
      });
      tab.addEventListener("dblclick", (event) => {
        event.preventDefault();
        const handlers = tabHandlers.get(tab!);
        handlers?.onTabRename?.(handlers.id, tab!);
      });
    }
    existingTabs.delete(id);
    orderedTabs.push(tab);
    tabHandlers.set(tab, { id, onTabClick, onTabClose, onTabRename });

    tab.className = `tab-item${id === activeTabId ? " active" : ""}${instance.exited ? " tab-exited" : ""}`;
    tab.dataset.tabId = id;
    // VS Code native context menu support — `webviewSection == 'terminalTab'`
    // gates the `Rename Tab…` entry. The tabId is read by the command handler.
    tab.dataset.vscodeContext = JSON.stringify({ webviewSection: "terminalTab", tabId: id });

    // Custom name takes priority over the auto-derived (OSC-mutated) `name`.
    // See add-tab-rename design.md D1.
    const displayName = instance.customName ?? instance.name;
    const nameSpan = tab.querySelector<HTMLElement>(".tab-name")!;
    const renderedName = instance.exited ? `${displayName} (exited)` : displayName;
    if (nameSpan.textContent !== renderedName) {
      nameSpan.textContent = renderedName;
    }

    const status = instance.exited ? "exited" : (instance.activityStatus ?? "idle");
    const statusSpan = tab.querySelector<HTMLElement>(".tab-status")!;
    statusSpan.className = `tab-status tab-status-${status}`;
    statusSpan.title =
      status === "waiting"
        ? "Cursor approval required"
        : status === "running"
          ? "Terminal is producing output"
          : status === "exited"
            ? "Terminal exited"
            : "Terminal idle";
    tab.setAttribute("aria-label", status === "waiting" ? `${renderedName}: Cursor approval required` : renderedName);
    tab.dataset.status = status;
  }

  for (const staleTab of existingTabs.values()) {
    staleTab.remove();
  }

  let addBtn = Array.from(tabBarEl.children).find((child) => child.classList.contains("tab-add")) as
    | HTMLButtonElement
    | undefined;
  if (!addBtn) {
    addBtn = document.createElement("button");
    addBtn.className = "tab-add";
    addBtn.textContent = "+";
    addBtn.type = "button";
    addBtn.setAttribute("aria-label", "Create terminal tab");
  }
  addBtn.onclick = () => onAddClick(scope?.worktreeId);

  // Preserve nodes that are already in the right position. Avoiding even a
  // same-parent remove/reinsert is what keeps pointerdown/up targeting stable.
  let cursor = tabBarEl.firstElementChild;
  for (const tab of orderedTabs) {
    if (tab !== cursor) {
      tabBarEl.insertBefore(tab, cursor);
    }
    cursor = tab.nextElementSibling;
  }
  if (addBtn !== cursor) {
    tabBarEl.insertBefore(addBtn, cursor);
  }
  cursor = addBtn.nextElementSibling;
  if (chip) {
    if (chip !== cursor) {
      tabBarEl.insertBefore(chip, cursor);
    }
    cursor = chip.nextElementSibling;
  }
  while (cursor) {
    const next = cursor.nextElementSibling;
    cursor.remove();
    cursor = next;
  }

  // Toggle visibility: hide when <= 1 tab and unscoped, show when 2+ OR scoped.
  if (terminals.size >= 2 || scope !== undefined) {
    tabBarEl.classList.add("visible");
  } else {
    tabBarEl.classList.remove("visible");
  }
  syncScopeDensity(tabBarEl);
  observeScopeDensity(tabBarEl);

  // After-render hook (e.g. reposition the inline-rename overlay so it stays
  // anchored to the target tab across re-renders). See add-tab-rename D4.
  if (onAfterRender) {
    onAfterRender();
  }
}

/** Dependencies for tab keyboard shortcut handler. */
export interface TabKeyboardDeps {
  terminals: Map<string, TabInfo>;
  activeTabId: string | null;
  switchTab: (tabId: string) => void;
}

/**
 * Handle Ctrl+Tab / Ctrl+Shift+Tab keyboard events for tab cycling.
 * Returns true if the event was handled (caller should preventDefault).
 *
 * See: docs/design/flow-multi-tab.md#Keyboard-Shortcut
 */
export function handleTabKeyboardShortcut(
  e: { ctrlKey: boolean; shiftKey: boolean; key: string },
  deps: TabKeyboardDeps,
): boolean {
  if (!e.ctrlKey || e.key !== "Tab") {
    return false;
  }

  const tabIds = Array.from(deps.terminals.keys());
  if (tabIds.length <= 1) {
    return true; // Handled but no-op (single tab)
  }

  const currentIndex = deps.activeTabId ? tabIds.indexOf(deps.activeTabId) : -1;
  if (currentIndex === -1) {
    return true;
  }

  let nextIndex: number;
  if (e.shiftKey) {
    // Ctrl+Shift+Tab: cycle backward with wrap-around
    nextIndex = (currentIndex - 1 + tabIds.length) % tabIds.length;
  } else {
    // Ctrl+Tab: cycle forward with wrap-around
    nextIndex = (currentIndex + 1) % tabIds.length;
  }

  deps.switchTab(tabIds[nextIndex]);
  return true;
}
