import { MAIN_TERMINAL_OWNER, type TerminalOwner } from "./navigation/TerminalNavigationState";
import type { PaneReport } from "./paneAttribution";
import { buildTabBarData, type TabBarData, type TabBarDataSource } from "./TabBarUtils";
import {
  emptyOwnerProjection,
  labelForTerminalOwner,
  labelsForWorktreeTree,
  tabBarProjectionSignature,
  tabBarScopeForOwner,
} from "./tabBarScope";
import type { WorktreeTree } from "./worktree/worktreeViewTypes";

export interface TabBarScopeWiringDeps {
  activeOwner(): TerminalOwner;
  selectOwner(owner: TerminalOwner): void;
  source(): TabBarDataSource;
  render(data: TabBarData): void;
  revalidatePresence?: () => void;
  showEmptyScope(projection: { owner: TerminalOwner; label: string } | null): void;
}

export interface TabBarScopeWiring {
  onSelectWorktree(worktreeId: string | null): void;
  onAttribution(report: PaneReport): void;
  applyTree(tree: WorktreeTree | null, deliver: () => void): void;
  redraw(): void;
  needsPresence(): boolean;
  chip(hiddenWaiting?: number): { worktreeId: string; label: string; hiddenWaiting?: number } | undefined;
}

export function wireTabBarScope(deps: TabBarScopeWiringDeps): TabBarScopeWiring {
  let labels: ReadonlyMap<string, string> = new Map();
  let waiting: ReadonlySet<string> = new Set();
  let signature: string | null = null;
  let deliveringTree = false;
  let presenceNeeded = deps.activeOwner().kind === "linked";

  const syncPresence = (): void => {
    const next = deps.activeOwner().kind === "linked";
    if (next !== presenceNeeded) {
      presenceNeeded = next;
      deps.revalidatePresence?.();
    }
  };

  const redraw = (onlyIfMoved = false): void => {
    syncPresence();
    const source = deps.source();
    const owner = deps.activeOwner();
    const data = buildTabBarData(source, tabBarScopeForOwner(owner, waiting));
    const label = owner.kind === "linked" ? labelForTerminalOwner(owner, labels) : null;
    const next = tabBarProjectionSignature(source, owner, label, data.hiddenWaiting);
    if (onlyIfMoved && next === signature) {
      return;
    }
    deps.showEmptyScope(emptyOwnerProjection(source, owner, labels));
    signature = next;
    deps.render(data);
  };

  return {
    onSelectWorktree(worktreeId) {
      deps.selectOwner(worktreeId === null ? MAIN_TERMINAL_OWNER : { kind: "linked", id: worktreeId });
    },

    onAttribution(report) {
      waiting = report.waiting;
      if (!deliveringTree) {
        redraw(true);
      }
    },

    applyTree(tree, deliver) {
      const nextLabels = labelsForWorktreeTree(tree);
      if (nextLabels !== null) {
        labels = nextLabels;
      }
      deliveringTree = true;
      try {
        deliver();
      } finally {
        deliveringTree = false;
        redraw(true);
      }
    },

    redraw: () => redraw(),
    needsPresence: () => deps.activeOwner().kind === "linked",

    chip(hiddenWaiting) {
      const owner = deps.activeOwner();
      if (owner.kind === "main") {
        return undefined;
      }
      return {
        worktreeId: owner.id,
        label: labelForTerminalOwner(owner, labels),
        ...(hiddenWaiting === undefined || hiddenWaiting === 0 ? {} : { hiddenWaiting }),
      };
    },
  };
}
