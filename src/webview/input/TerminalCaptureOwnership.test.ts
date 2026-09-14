// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClipboardImageResultMessage } from "../../types/messages";
import { ClipboardImageRequestCoordinator } from "./ClipboardImageRequestCoordinator";
import { createClipboardImageResultHandler, createTerminalCaptureAdapters } from "./TerminalCaptureOwnership";

interface Harness {
  readonly postMessage: ReturnType<typeof vi.fn<(message: unknown) => void>>;
  readonly resolveTarget: ReturnType<typeof vi.fn<() => string | null>>;
  readonly addImage: ReturnType<typeof vi.fn<(file: File) => void>>;
  readonly coordinator: ClipboardImageRequestCoordinator;
  readonly adapter: ReturnType<typeof createTerminalCaptureAdapters>;
}

const captureAdapterCleanups: (() => void)[] = [];
let Terminal: typeof import("@xterm/xterm")["Terminal"];

function canvasContext(): CanvasRenderingContext2D {
  return new Proxy(
    {},
    {
      get: (_target, property) => (property === "measureText" ? () => ({ width: 0 }) : () => {}),
    },
  ) as CanvasRenderingContext2D;
}

function installCanvasContext(): void {
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: () => canvasContext(),
  });
}

beforeAll(async () => {
  installCanvasContext();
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

function createHarness(
  overrides: Partial<{ isMac: boolean; isWindows: boolean }> = {},
  requestIds: string[] = ["request-1", "request-2", "request-3"],
): Harness {
  const postMessage = vi.fn<(message: unknown) => void>();
  const resolveTarget = vi.fn<() => string | null>(() => "split-pane");
  const addImage = vi.fn<(file: File) => void>();
  const coordinator = new ClipboardImageRequestCoordinator({ idFactory: () => requestIds.shift() ?? "unexpected-id" });
  const adapter = createTerminalCaptureAdapters({
    isMac: overrides.isMac ?? false,
    isWindows: overrides.isWindows ?? false,
    isComposing: () => false,
    getActiveTerminalTargetId: resolveTarget,
    getPastedImageStore: () => ({ add: addImage }),
    postMessage,
    clipboardImageRequests: coordinator,
  });
  captureAdapterCleanups.push(adapter.install(document));
  return { postMessage, resolveTarget, addImage, coordinator, adapter };
}

function dispatchKey(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function dispatchPaste(target: Element, clipboardData: DataTransfer | null): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { get: () => clipboardData });
  target.dispatchEvent(event);
  return event;
}

function imageData(file: File): DataTransfer {
  return {
    items: {
      0: { type: file.type, getAsFile: () => file },
      length: 1,
    },
    getData: () => "",
  } as unknown as DataTransfer;
}

function semanticModal(attributes: Record<string, string> = {}): HTMLElement {
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  for (const [name, value] of Object.entries(attributes)) {
    dialog.setAttribute(name, value);
  }
  document.body.append(dialog);
  return dialog;
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((resolvePromise) => (resolve = resolvePromise)), resolve };
}

afterEach(() => {
  for (const cleanup of captureAdapterCleanups.splice(0)) {
    cleanup();
  }
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("TerminalCaptureOwnership production capture adapters", () => {
  it("denies raw shortcut, paste probe, and image paste before every initial ingress effect for search and rename owners", () => {
    const harness = createHarness();
    const editable = document.createElement("input");
    editable.type = "search";
    document.body.append(editable);
    const clipboardData = imageData(new File(["image"], "shot.png", { type: "image/png" }));
    const clipboardDataGetter = vi.fn(() => clipboardData);
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { get: clipboardDataGetter });
    const timer = vi.spyOn(globalThis, "setTimeout");

    const raw = dispatchKey(editable, { key: "Enter", shiftKey: true });
    const probe = dispatchKey(editable, { key: "v", ctrlKey: true });
    editable.dispatchEvent(paste);

    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(clipboardDataGetter).not.toHaveBeenCalled();
    expect(harness.addImage).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
    expect(raw.defaultPrevented).toBe(false);
    expect(probe.defaultPrevented).toBe(false);
    expect(paste.defaultPrevented).toBe(false);

    const rename = document.createElement("input");
    document.body.replaceChildren(rename);
    dispatchKey(rename, { key: "Enter", shiftKey: true });
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("denies every supported external text-editable owner", () => {
    const harness = createHarness();
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const contenteditable = document.createElement("div");
    contenteditable.setAttribute("contenteditable", "true");
    const ariaTextbox = document.createElement("div");
    ariaTextbox.setAttribute("role", "textbox");
    document.body.append(textarea, select, contenteditable, ariaTextbox);

    for (const target of [textarea, select, contenteditable, ariaTextbox]) {
      dispatchKey(target, { key: "Enter", shiftKey: true });
    }

    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("denies document capture globally for an active semantic modal even when xterm owns the event target", () => {
    const harness = createHarness();
    const terminalHost = document.createElement("div");
    document.body.append(terminalHost);
    const terminal = new Terminal();
    terminal.open(terminalHost);
    const helper = terminalHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(helper).not.toBeNull();
    semanticModal();

    const event = dispatchKey(helper!, { key: "Enter", shiftKey: true });

    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    terminal.dispose();
  });

  it("allows the installed xterm helper textarea before generic editable denial", () => {
    const harness = createHarness();
    const terminalHost = document.createElement("div");
    document.body.append(terminalHost);
    const terminal = new Terminal();
    terminal.open(terminalHost);
    const helper = terminalHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(helper).not.toBeNull();

    const event = dispatchKey(helper!, { key: "Enter", shiftKey: true });

    expect(harness.resolveTarget).toHaveBeenCalledOnce();
    expect(harness.postMessage).toHaveBeenCalledWith({ type: "input", tabId: "split-pane", data: "\x1b\r" });
    expect(event.defaultPrevented).toBe(true);
    terminal.dispose();
  });

  it("preserves active-pane raw shortcuts from non-editable File Tree and Vault surfaces", () => {
    const harness = createHarness();
    const fileTree = document.createElement("button");
    fileTree.textContent = "File Tree";
    const vault = document.createElement("button");
    vault.textContent = "Vault";
    document.body.append(fileTree, vault);

    dispatchKey(fileTree, { key: "Enter", shiftKey: true });
    dispatchKey(vault, { key: "Enter", shiftKey: true });

    expect(harness.postMessage).toHaveBeenNthCalledWith(1, { type: "input", tabId: "split-pane", data: "\x1b\r" });
    expect(harness.postMessage).toHaveBeenNthCalledWith(2, { type: "input", tabId: "split-pane", data: "\x1b\r" });
  });

  it("preserves macOS and non-macOS raw terminal key protocols", () => {
    const mac = createHarness({ isMac: true });
    const target = document.createElement("button");
    document.body.append(target);

    dispatchKey(target, { key: "ArrowLeft", metaKey: true });
    dispatchKey(target, { key: "ArrowRight", metaKey: true });
    dispatchKey(target, { key: "Backspace", metaKey: true });
    dispatchKey(target, { key: "ArrowLeft", altKey: true });
    dispatchKey(target, { key: "ArrowRight", altKey: true });

    expect(mac.postMessage).toHaveBeenNthCalledWith(1, { type: "input", tabId: "split-pane", data: "\x01" });
    expect(mac.postMessage).toHaveBeenNthCalledWith(2, { type: "input", tabId: "split-pane", data: "\x05" });
    expect(mac.postMessage).toHaveBeenNthCalledWith(3, { type: "input", tabId: "split-pane", data: "\x15" });
    expect(mac.postMessage).toHaveBeenNthCalledWith(4, { type: "input", tabId: "split-pane", data: "\x1bb" });
    expect(mac.postMessage).toHaveBeenNthCalledWith(5, { type: "input", tabId: "split-pane", data: "\x1bf" });

    const nonMac = createHarness();
    dispatchKey(target, { key: "Backspace", ctrlKey: true });
    expect(nonMac.postMessage).toHaveBeenCalledWith({ type: "input", tabId: "split-pane", data: "\x15" });
  });

  it("treats only connected, visible semantic dialogs as the modal veto", () => {
    const harness = createHarness();
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const hidden = semanticModal({ hidden: "", "aria-hidden": "true" });

    dispatchKey(fileTree, { key: "Enter", shiftKey: true });
    expect(harness.postMessage).toHaveBeenCalledOnce();

    hidden.remove();
    const ancestor = document.createElement("section");
    ancestor.setAttribute("aria-hidden", "true");
    const dialog = semanticModal();
    ancestor.append(dialog);
    document.body.append(ancestor);
    dispatchKey(fileTree, { key: "Enter", shiftKey: true });

    expect(harness.postMessage).toHaveBeenCalledTimes(2);
  });

  it("preserves the Windows host-image fallback protocol", () => {
    const harness = createHarness({ isWindows: true });
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const event = dispatchPaste(fileTree, { items: { length: 0 }, getData: () => "" } as unknown as DataTransfer);

    expect(event.defaultPrevented).toBe(true);
    expect(harness.postMessage).toHaveBeenCalledWith({
      type: "pasteOsClipboardImage",
      tabId: "split-pane",
      requestId: "request-1",
    });
  });

  it("preserves the macOS Ctrl+V preview protocol when clipboard image probing misses", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ isMac: true });
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: vi.fn(async () => []) } });

    dispatchKey(fileTree, { key: "v", ctrlKey: true });
    await vi.runAllTimersAsync();

    expect(harness.postMessage).toHaveBeenCalledWith({
      type: "requestClipboardImagePreview",
      tabId: "split-pane",
      requestId: "request-1",
    });
  });

  it("vetoes a permitted paste probe at the timer boundary before clipboard access", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const read = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    dispatchKey(fileTree, { key: "v", ctrlKey: true });
    semanticModal();
    await vi.runAllTimersAsync();

    expect(read).not.toHaveBeenCalled();
    expect(harness.addImage).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("vetoes a permitted paste probe after its clipboard await before cache mutation or messaging", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const clipboardRead = deferred<ClipboardItem[]>();
    const getType = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { read: vi.fn(() => clipboardRead.promise) },
    });

    dispatchKey(fileTree, { key: "v", ctrlKey: true });
    await vi.advanceTimersByTimeAsync(150);
    semanticModal();
    clipboardRead.resolve([{ types: ["image/png"], getType } as unknown as ClipboardItem]);
    await Promise.resolve();
    await Promise.resolve();

    expect(getType).not.toHaveBeenCalled();
    expect(harness.addImage).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("rechecks a newly active modal after image encoding before the terminal message", async () => {
    const harness = createHarness();
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const encoding = deferred<ArrayBuffer>();
    const file = new File(["image"], "shot.png", { type: "image/png" });
    Object.defineProperty(file, "arrayBuffer", { value: () => encoding.promise });

    dispatchPaste(fileTree, imageData(file));
    await Promise.resolve();
    semanticModal();
    encoding.resolve(new TextEncoder().encode("image").buffer);
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.addImage).toHaveBeenCalledWith(file);
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("registers a captured-image request before its outbound post", async () => {
    const harness = createHarness({}, ["captured-request"]);
    const target = document.createElement("button");
    document.body.append(target);

    dispatchPaste(target, imageData(new File(["image"], "shot.png", { type: "image/png" })));
    await vi.waitFor(() =>
      expect(harness.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "pasteClipboardImage",
          tabId: "split-pane",
          requestId: "captured-request",
        }),
      ),
    );

    expect(
      harness.coordinator.consume({
        type: "clipboardImageResult",
        requestId: "captured-request",
        tabId: "split-pane",
        operationKind: "webview-captured",
        outcome: "miss",
      }),
    ).not.toBeNull();
  });

  it("disposes pending image requests with the capture adapter lifecycle", () => {
    const harness = createHarness({ isWindows: true }, ["pending-request"]);
    const target = document.createElement("button");
    document.body.append(target);
    dispatchPaste(target, { items: { length: 0 }, getData: () => "" } as unknown as DataTransfer);

    captureAdapterCleanups.pop()?.();

    expect(
      harness.coordinator.consume({
        type: "clipboardImageResult",
        requestId: "pending-request",
        tabId: "split-pane",
        operationKind: "os-clipboard-paste",
        outcome: "miss",
      }),
    ).toBeNull();
  });
});

describe("correlated clipboard-image result commit", () => {
  function resultHarness(ids: string[]) {
    const coordinator = new ClipboardImageRequestCoordinator({ idFactory: () => ids.shift() ?? "unexpected-id" });
    const effects: string[] = [];
    const add = vi.fn(() => effects.push("cache"));
    const postMessage = vi.fn(() => effects.push("input"));
    let modalActive = false;
    const handleResult = createClipboardImageResultHandler({
      clipboardImageRequests: coordinator,
      getPastedImageStore: () => ({ add }),
      postMessage,
      hasActiveSemanticModal: () => modalActive,
    });
    return {
      coordinator,
      effects,
      add,
      postMessage,
      handleResult,
      setModal: (active: boolean) => (modalActive = active),
    };
  }

  it("commits each live hit to only its captured operation effects", () => {
    const harness = resultHarness(["captured", "preview", "windows"]);
    harness.coordinator.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "pane-a", mimeType: "image/png", data: "cG5n" },
      vi.fn(),
    );
    harness.coordinator.postOsClipboardPreview({ type: "requestClipboardImagePreview", tabId: "pane-b" }, vi.fn());
    harness.coordinator.postOsClipboardPaste({ type: "pasteOsClipboardImage", tabId: "pane-c" }, vi.fn());

    const results: ClipboardImageResultMessage[] = [
      {
        type: "clipboardImageResult",
        requestId: "captured",
        tabId: "pane-a",
        operationKind: "webview-captured",
        outcome: "hit",
        trigger: "captured-trigger",
      },
      {
        type: "clipboardImageResult",
        requestId: "preview",
        tabId: "pane-b",
        operationKind: "os-clipboard-preview",
        outcome: "hit",
        mimeType: "image/png",
        data: "cG5n",
      },
      {
        type: "clipboardImageResult",
        requestId: "windows",
        tabId: "pane-c",
        operationKind: "os-clipboard-paste",
        outcome: "hit",
        mimeType: "image/png",
        data: "cG5n",
        trigger: "windows-trigger",
      },
    ];
    for (const result of results) {
      harness.handleResult(result);
    }

    expect(harness.postMessage).toHaveBeenNthCalledWith(1, {
      type: "input",
      tabId: "pane-a",
      data: "captured-trigger",
    });
    expect(harness.postMessage).toHaveBeenNthCalledWith(2, {
      type: "input",
      tabId: "pane-c",
      data: "windows-trigger",
    });
    expect(harness.add).toHaveBeenCalledTimes(2);
    expect(harness.effects).toEqual(["input", "cache", "cache", "input"]);
  });

  it("consumes modal-denied hits and misses exactly once while mismatches remain coordinator-owned", () => {
    const harness = resultHarness(["modal", "miss", "mismatch"]);
    harness.coordinator.postCapturedImage(
      { type: "pasteClipboardImage", tabId: "pane-a", mimeType: "image/png", data: "cG5n" },
      vi.fn(),
    );
    harness.coordinator.postOsClipboardPreview({ type: "requestClipboardImagePreview", tabId: "pane-b" }, vi.fn());
    harness.coordinator.postOsClipboardPaste({ type: "pasteOsClipboardImage", tabId: "pane-c" }, vi.fn());

    const modalResult: ClipboardImageResultMessage = {
      type: "clipboardImageResult",
      requestId: "modal",
      tabId: "pane-a",
      operationKind: "webview-captured",
      outcome: "hit",
      trigger: "trigger",
    };
    harness.setModal(true);
    harness.handleResult(modalResult);
    harness.setModal(false);
    harness.handleResult(modalResult);
    harness.handleResult({
      type: "clipboardImageResult",
      requestId: "miss",
      tabId: "pane-b",
      operationKind: "os-clipboard-preview",
      outcome: "miss",
    });
    harness.handleResult({
      type: "clipboardImageResult",
      requestId: "mismatch",
      tabId: "wrong-pane",
      operationKind: "os-clipboard-paste",
      outcome: "miss",
    });

    expect(harness.add).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
    expect(
      harness.coordinator.consume({
        type: "clipboardImageResult",
        requestId: "mismatch",
        tabId: "pane-c",
        operationKind: "os-clipboard-paste",
        outcome: "miss",
      }),
    ).not.toBeNull();
  });
});
