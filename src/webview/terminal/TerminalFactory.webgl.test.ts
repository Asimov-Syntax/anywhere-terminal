// @vitest-environment jsdom
// src/webview/terminal/TerminalFactory.webgl.test.ts — Regression witness for
// repaint-after-webgl-loss: after WebGL context loss the terminal must repaint
// every visible row via `refresh(0, rows - 1)`, on BOTH terminal-open paths
// (`createTerminal()`'s inline open, and the deferred-open restore path via
// `attachDeferredTerminal()`), while preserving the factory's failure memory
// (no WebGL retry after a loss), the exact warning text, and renderer selection.
//
// See: asimov/changes/repaint-after-webgl-loss/tasks.md 1_1;
// asimov/specs/webgl-renderer-hardening/spec.md#webgl-context-loss-recovery;
// docs/audit/2026-09-13-vscode-sidebar-terminal-learnings.md#vst-01--refresh-xterm-after-webgl-context-loss

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalConfig } from "../../types/messages";
import { TerminalFactory } from "./TerminalFactory";

// ─── xterm + WebGL addon stand-ins ──────────────────────────────────
//
// Hoisted with the mock factories: `vi.mock` runs before module-level code, so
// plain classes declared below would not exist yet when the factory runs.

const xterm = vi.hoisted(() => {
  class FakeTerminal {
    element = document.createElement("div");
    options: Record<string, unknown> = {};
    rows = 24;
    cols = 80;
    parser = { registerOscHandler: () => ({ dispose: () => {} }) };
    loadAddon = () => {};
    open = vi.fn();
    focus = () => {};
    resize = () => {};
    refresh = vi.fn();
    dispose = () => {};
    attachCustomKeyEventHandler = () => {};
    registerLinkProvider = () => ({ dispose: () => {} });
    onData = () => ({ dispose: () => {} });
    onResize = () => ({ dispose: () => {} });
    onTitleChange = () => ({ dispose: () => {} });
  }
  return { FakeTerminal };
});

const webgl = vi.hoisted(() => {
  // One instance per `new WebglAddon()` call, so each test can drive its own
  // `onContextLoss` callback and the factory-scoped "no retry after failure"
  // invariant can be observed as "no further instances constructed".
  class FakeWebglAddon {
    dispose = vi.fn();
    private lossHandler?: () => void;
    constructor() {
      if (webglState.shouldThrow) {
        throw new Error("WebGL init failed");
      }
      webglState.instances.push(this);
    }
    onContextLoss(handler: () => void): void {
      this.lossHandler = handler;
    }
    triggerContextLoss(): void {
      this.lossHandler?.();
    }
  }
  const webglState: { instances: FakeWebglAddon[]; shouldThrow: boolean } = { instances: [], shouldThrow: false };
  return { FakeWebglAddon, state: webglState };
});

vi.mock("@xterm/xterm", () => ({ Terminal: xterm.FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
    dispose() {}
  },
}));
vi.mock("@xterm/addon-web-links", () => ({
  WebLinksAddon: class {
    dispose() {}
  },
}));
vi.mock("@xterm/addon-webgl", () => ({ WebglAddon: webgl.FakeWebglAddon }));

// ─── Harness ────────────────────────────────────────────────────────

const CONFIG = { fontSize: 14, fontFamily: "monospace", cursorBlink: false, scrollback: 1000 } as TerminalConfig;

function makeFactory(): TerminalFactory {
  const store = {
    terminals: new Map(),
    tabLayouts: new Map(),
    tabActivePaneIds: new Map(),
    activeTabId: null,
    currentConfig: undefined,
  };
  return new TerminalFactory({
    themeManager: { getTheme: () => ({}), getMinimumContrastRatio: () => 1 } as any,
    store: store as any,
    postMessage: vi.fn(),
    onTabBarUpdate: vi.fn(),
    getIsComposing: () => false,
    getHoverPreviewTheme: () => "dark",
    getHoverPreviewSettings: () => ({ delay: 300, blockSensitive: true }) as any,
  });
}

let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  document.body.innerHTML = '<div id="terminal-container"></div>';
  webgl.state.instances.length = 0;
  webgl.state.shouldThrow = false;
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  document.body.innerHTML = "";
  warnSpy.mockRestore();
  vi.clearAllMocks();
});

// ─── Tests ──────────────────────────────────────────────────────────

describe("WebGL context-loss repaint", () => {
  it("createTerminal(): repaints every visible row, disposes the addon, warns, and remembers the failure", () => {
    const factory = makeFactory();
    const instance = factory.createTerminal("pane-1", "Terminal 1", CONFIG, true);
    const addon = webgl.state.instances[0];
    expect(addon).toBeDefined();

    addon.triggerContextLoss();

    // Disposal — the failed addon must not linger.
    expect(addon.dispose).toHaveBeenCalledTimes(1);
    // Repaint every visible row, bounded by the terminal's CURRENT row count.
    expect(instance.terminal.refresh).toHaveBeenCalledExactlyOnceWith(0, instance.terminal.rows - 1);
    // Exact warning text is a preserved contract, not paraphrased.
    expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
      "[AnyWhere Terminal] WebGL context lost, falling back to canvas renderer",
    );

    // Factory-scoped failure memory: a later terminal must not retry WebGL.
    webgl.state.instances.length = 0;
    factory.createTerminal("pane-2", "Terminal 2", CONFIG, false);
    expect(webgl.state.instances).toHaveLength(0);
  });

  it("attachDeferredTerminal(): repaints every visible row, disposes the addon, warns, and remembers the failure", () => {
    const factory = makeFactory();
    const terminal = new xterm.FakeTerminal();
    const container = document.createElement("div");

    factory.attachDeferredTerminal({ terminal: terminal as any, container });
    const addon = webgl.state.instances[0];
    expect(addon).toBeDefined();

    addon.triggerContextLoss();

    expect(addon.dispose).toHaveBeenCalledTimes(1);
    expect(terminal.refresh).toHaveBeenCalledExactlyOnceWith(0, terminal.rows - 1);
    expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
      "[AnyWhere Terminal] WebGL context lost, falling back to canvas renderer",
    );

    // Failure memory is shared across both open paths, not path-local.
    webgl.state.instances.length = 0;
    factory.createTerminal("pane-3", "Terminal 3", CONFIG, false);
    expect(webgl.state.instances).toHaveLength(0);
  });

  it("refreshes using the row count AT THE MOMENT OF LOSS, not a value captured at open time", () => {
    const factory = makeFactory();
    const instance = factory.createTerminal("pane-1", "Terminal 1", CONFIG, true);
    // `Terminal.rows` is readonly on the real xterm type; the fake underneath is a
    // plain mutable field, so route the write through an untyped seam rather than
    // widening the production-facing `TerminalInstance` contract.
    (instance.terminal as unknown as { rows: number }).rows = 50;
    const addon = webgl.state.instances[0];

    addon.triggerContextLoss();

    expect(instance.terminal.refresh).toHaveBeenCalledExactlyOnceWith(0, 49);
  });

  it("construction-time WebGL failure (not context loss) still does not refresh — repaint is loss-specific", () => {
    webgl.state.shouldThrow = true;
    const factory = makeFactory();
    const instance = factory.createTerminal("pane-1", "Terminal 1", CONFIG, true);

    expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
      "[AnyWhere Terminal] WebGL renderer failed, using canvas fallback for all future terminals",
    );
    expect(instance.terminal.refresh).not.toHaveBeenCalled();
  });
});
