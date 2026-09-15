// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createKeyEventHandler } from "../InputHandler";
import { ImagePasteDeduper } from "../imagePasteBridge";
import { hideRenameOverlay, showRenameOverlay } from "../tabRenameOverlay";
import { ClipboardImageRequestCoordinator } from "./ClipboardImageRequestCoordinator";
import { createTerminalCaptureAdapters } from "./TerminalCaptureOwnership";
import {
  TERMINAL_COMPOSITION_INACTIVITY_MS,
  TerminalCompositionTracker,
  type TerminalCompositionTrackerScheduler,
} from "./TerminalCompositionTracker";

interface ScheduledCallback {
  callback: () => void;
  delay: number;
  cleared: boolean;
}

class RetainedScheduler implements TerminalCompositionTrackerScheduler {
  readonly scheduled: ScheduledCallback[] = [];

  setTimeout(callback: () => void, delay: number): ScheduledCallback {
    const scheduled = { callback, delay, cleared: false };
    this.scheduled.push(scheduled);
    return scheduled;
  }

  clearTimeout(handle: unknown): void {
    (handle as ScheduledCallback).cleared = true;
  }

  latest(): ScheduledCallback {
    const scheduled = this.scheduled.at(-1);
    if (!scheduled) {
      throw new Error("Expected a scheduled composition deadline");
    }
    return scheduled;
  }
}

const disposals: (() => void)[] = [];
let Terminal: typeof import("@xterm/xterm")["Terminal"];

function canvasContext(): CanvasRenderingContext2D {
  return new Proxy(
    {},
    {
      get: (_target, property) => (property === "measureText" ? () => ({ width: 0 }) : () => {}),
    },
  ) as CanvasRenderingContext2D;
}

beforeAll(async () => {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => canvasContext(),
  });
  ({ Terminal } = await import("@xterm/xterm"));
});

beforeEach(() => {
  globalThis.matchMedia = (() => ({
    matches: false,
    media: "",
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof matchMedia;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => canvasContext());
});

afterEach(() => {
  hideRenameOverlay();
  for (const dispose of disposals.splice(0)) {
    dispose();
  }
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function dispatchKey(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

describe("terminal composition production integration", () => {
  it("preserves native shortcut suppression after application timeout recovery", () => {
    const scheduler = new RetainedScheduler();
    const tracker = new TerminalCompositionTracker({ scheduler });
    disposals.push(tracker.install(document));
    const postMessage = vi.fn();
    const resolveTarget = vi.fn(() => "pane-1");
    const adapter = createTerminalCaptureAdapters({
      isMac: false,
      isWindows: false,
      isComposing: () => tracker.active,
      getActiveTerminalTargetId: resolveTarget,
      getPastedImageStore: () => undefined,
      postMessage,
      clipboardImageRequests: new ClipboardImageRequestCoordinator(),
    });
    disposals.push(adapter.install(document));
    const target = document.createElement("button");
    document.body.append(target);
    const targetListener = vi.fn();
    target.addEventListener("keydown", targetListener);

    const ownerRoot = document.createElement("div");
    ownerRoot.className = "xterm";
    const owner = document.createElement("textarea");
    ownerRoot.append(owner);
    document.body.append(ownerRoot);
    owner.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    expect(tracker.active).toBe(true);
    expect(scheduler.latest().delay).toBe(TERMINAL_COMPOSITION_INACTIVITY_MS);
    scheduler.latest().callback();
    expect(tracker.active).toBe(false);

    const reset = vi.spyOn(ImagePasteDeduper.prototype, "reset");
    const timer = vi.spyOn(globalThis, "setTimeout");
    const read = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    const raw = dispatchKey(target, { key: "Enter", shiftKey: true, isComposing: true });
    const paste = dispatchKey(target, { key: "v", ctrlKey: true, isComposing: true });

    expect(raw.defaultPrevented).toBe(false);
    expect(paste.defaultPrevented).toBe(false);
    expect(targetListener).toHaveBeenCalledTimes(2);
    expect(reset).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(resolveTarget).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("recovers on owner blur, hidden document, and timeout without terminal effects", () => {
    const scheduler = new RetainedScheduler();
    const tracker = new TerminalCompositionTracker({ scheduler });
    disposals.push(tracker.install(document));
    const terminalHost = document.createElement("div");
    document.body.append(terminalHost);
    const terminal = new Terminal();
    terminal.open(terminalHost);
    disposals.push(() => terminal.dispose());
    const helper = terminalHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(helper).not.toBeNull();
    const postMessage = vi.fn();
    terminal.attachCustomKeyEventHandler(
      createKeyEventHandler({
        terminal,
        clipboard: undefined,
        postMessage,
        getActiveTabId: () => "pane-1",
        getIsComposing: () => tracker.active,
        isMac: false,
      }),
    );
    const onData = vi.fn();
    const dataDisposable = terminal.onData(onData);
    disposals.push(() => dataDisposable.dispose());
    const inputEvent = vi.fn();
    const keyEvent = vi.fn();
    const compositionEnd = vi.fn();
    document.addEventListener("input", inputEvent);
    document.addEventListener("keydown", keyEvent);
    document.addEventListener("compositionend", compositionEnd);
    disposals.push(() => {
      document.removeEventListener("input", inputEvent);
      document.removeEventListener("keydown", keyEvent);
      document.removeEventListener("compositionend", compositionEnd);
    });
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);

    helper!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    helper!.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
    expect(tracker.active).toBe(false);

    helper!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(tracker.active).toBe(false);

    hidden = false;
    helper!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    scheduler.latest().callback();
    expect(tracker.active).toBe(false);

    expect(postMessage).not.toHaveBeenCalled();
    expect(onData).not.toHaveBeenCalled();
    expect(inputEvent).not.toHaveBeenCalled();
    expect(keyEvent).not.toHaveBeenCalled();
    expect(compositionEnd).not.toHaveBeenCalled();
  });

  it("keeps bubbling rename composition independent from a stale terminal owner", async () => {
    const scheduler = new RetainedScheduler();
    const tracker = new TerminalCompositionTracker({ scheduler });
    disposals.push(tracker.install(document));
    const postMessage = vi.fn();
    const adapter = createTerminalCaptureAdapters({
      isMac: false,
      isWindows: false,
      isComposing: () => tracker.active,
      getActiveTerminalTargetId: () => "pane-1",
      getPastedImageStore: () => undefined,
      postMessage,
      clipboardImageRequests: new ClipboardImageRequestCoordinator(),
    });
    disposals.push(adapter.install(document));

    const terminalHost = document.createElement("div");
    document.body.append(terminalHost);
    const terminal = new Terminal();
    terminal.open(terminalHost);
    disposals.push(() => terminal.dispose());
    terminal.attachCustomKeyEventHandler(
      createKeyEventHandler({
        terminal,
        clipboard: undefined,
        postMessage,
        getActiveTabId: () => "pane-1",
        getIsComposing: () => tracker.active,
        isMac: false,
      }),
    );
    const onData = vi.fn();
    const dataDisposable = terminal.onData(onData);
    disposals.push(() => dataDisposable.dispose());
    const terminalOwner = terminalHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(terminalOwner).not.toBeNull();
    terminalOwner!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    const terminalDeadline = scheduler.latest();

    const tabBarEl = document.createElement("div");
    const targetTabEl = document.createElement("div");
    const tabName = document.createElement("span");
    tabName.className = "tab-name";
    targetTabEl.append(tabName);
    tabBarEl.append(targetTabEl);
    document.body.append(tabBarEl);
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    showRenameOverlay({
      tabBarEl,
      targetTabEl,
      initialValue: "Terminal 1",
      callbacks: { onCommit, onCancel },
    });
    await Promise.resolve();
    const renameInput = document.querySelector<HTMLInputElement>(".tab-rename-overlay");
    expect(renameInput).not.toBeNull();
    renameInput!.value = "日本語";

    renameInput!.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    renameInput!.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "日本" }));
    const composingEnter = dispatchKey(renameInput!, { key: "Enter" });
    renameInput!.dispatchEvent(new FocusEvent("blur", { bubbles: false }));

    expect(composingEnter.defaultPrevented).toBe(true);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(tracker.owner).toBe(terminalOwner);
    expect(scheduler.scheduled).toHaveLength(1);
    expect(terminalDeadline.cleared).toBe(false);

    renameInput!.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    dispatchKey(renameInput!, { key: "Enter" });

    expect(onCommit).toHaveBeenCalledOnce();
    expect(onCommit).toHaveBeenCalledWith("日本語");
    expect(onCancel).not.toHaveBeenCalled();
    expect(tracker.owner).toBe(terminalOwner);
    expect(scheduler.scheduled).toHaveLength(1);
    expect(terminalDeadline.cleared).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
    expect(onData).not.toHaveBeenCalled();
  });
});
