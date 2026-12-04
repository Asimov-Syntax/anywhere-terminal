// @vitest-environment jsdom
// src/webview/terminal/TerminalFactory.oscLinks.test.ts — Verifies that
// TerminalFactory wires `linkHandler` into `new Terminal(...)` so OSC 8
// hyperlinks route through the extension host with the terminal's sessionId.

import type { IBufferRange, ILinkHandler, ITerminalOptions } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalConfig } from "../../types/messages";
import { TerminalFactory } from "./TerminalFactory";

const xterm = vi.hoisted(() => {
  const capturedOptions: ITerminalOptions[] = [];

  class FakeTerminal {
    element = document.createElement("div");
    options: ITerminalOptions;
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

    constructor(options: ITerminalOptions = {}) {
      this.options = options;
      capturedOptions.push(options);
    }
  }

  return { FakeTerminal, capturedOptions };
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
vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    onContextLoss() {}
    dispose() {}
  },
}));

const CONFIG = {
  fontSize: 14,
  fontFamily: "monospace",
  cursorBlink: false,
  scrollback: 1000,
  gpuAcceleration: "off",
} as TerminalConfig;

const DUMMY_RANGE: IBufferRange = {
  start: { x: 1, y: 1 },
  end: { x: 10, y: 1 },
};

beforeEach(() => {
  document.body.innerHTML = '<div id="terminal-container"></div>';
  xterm.capturedOptions.length = 0;
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("TerminalFactory OSC 8 linkHandler wiring", () => {
  it("passes an OSC 8 linkHandler bound to the pane sessionId and postMessage", () => {
    const postMessage = vi.fn();
    const store = {
      terminals: new Map(),
      tabLayouts: new Map(),
      tabActivePaneIds: new Map(),
      activeTabId: null,
      currentConfig: { ...CONFIG },
    };

    const factory = new TerminalFactory({
      themeManager: { getTheme: () => ({}), getMinimumContrastRatio: () => 1 } as any,
      store: store as any,
      postMessage,
      onTabBarUpdate: vi.fn(),
      getIsComposing: () => false,
      getHoverPreviewTheme: () => "dark",
      getHoverPreviewSettings: () => ({ delay: 300, blockSensitive: true }) as any,
    });

    factory.createTerminal("pane-42", "Terminal 1", CONFIG, true);

    expect(xterm.capturedOptions).toHaveLength(1);
    const linkHandler = xterm.capturedOptions[0].linkHandler as ILinkHandler | undefined;
    expect(linkHandler).toBeDefined();
    expect(linkHandler?.allowNonHttpProtocols).toBe(true);

    const click = { button: 0, preventDefault: vi.fn() } as unknown as MouseEvent;
    linkHandler?.activate(click, "https://example.com/docs", DUMMY_RANGE);
    expect(postMessage).toHaveBeenCalledWith({
      type: "openLink",
      url: "https://example.com/docs",
    });

    linkHandler?.activate(click, "file:///workspace/src/app.ts#L12C4", DUMMY_RANGE);
    expect(postMessage).toHaveBeenCalledWith({
      type: "openFile",
      path: "file:///workspace/src/app.ts",
      sessionId: "pane-42",
      line: 12,
      col: 4,
    });
  });
});
