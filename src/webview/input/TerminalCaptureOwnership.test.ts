// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PASTE_IMAGE_BYTES } from "../../shared/imagePasteTrigger";
import type { ClipboardImageOperationKind, LeasedClipboardImageResultMessage } from "../../types/messages";
import { createKeyEventHandler } from "../InputHandler";
import { ImagePasteDeduper } from "../imagePasteBridge";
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
  overrides: Partial<{ isMac: boolean; isWindows: boolean; isComposing: () => boolean }> = {},
  requestIds: string[] = ["request-1", "request-2", "request-3"],
): Harness {
  const postMessage = vi.fn<(message: unknown) => void>();
  const resolveTarget = vi.fn<() => string | null>(() => "split-pane");
  const addImage = vi.fn<(file: File) => void>();
  const coordinator = new ClipboardImageRequestCoordinator({ idFactory: () => requestIds.shift() ?? "unexpected-id" });
  const adapter = createTerminalCaptureAdapters({
    isMac: overrides.isMac ?? false,
    isWindows: overrides.isWindows ?? false,
    isComposing: overrides.isComposing ?? (() => false),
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

function dispatchXtermKey(target: Element, init: KeyboardEventInit, keyCode: number): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "keyCode", { value: keyCode });
  target.dispatchEvent(event);
  return event;
}

function dispatchPasteWithGetter(target: Element, getClipboardData: () => DataTransfer | null): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { get: getClipboardData });
  target.dispatchEvent(event);
  return event;
}

function dispatchPaste(target: Element, clipboardData: DataTransfer | null): Event {
  return dispatchPasteWithGetter(target, () => clipboardData);
}

function textData(text: string): DataTransfer {
  return {
    items: { length: 0 },
    getData: (type: string) => (type === "text/plain" ? text : ""),
  } as unknown as DataTransfer;
}

function imageData(file: File, text = ""): DataTransfer {
  return {
    items: {
      0: { type: file.type, getAsFile: () => file },
      length: 1,
    },
    getData: (type: string) => (type === "text/plain" ? text : ""),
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

function wireProductionInput(
  terminal: InstanceType<typeof Terminal>,
  postMessage: (message: unknown) => void,
  getIsComposing: () => boolean,
): void {
  terminal.attachCustomKeyEventHandler(
    createKeyEventHandler({
      terminal,
      clipboard: undefined,
      postMessage,
      getActiveTabId: () => "root-tab",
      getIsComposing,
      isMac: false,
    }),
  );
  terminal.onData((data) => postMessage({ type: "input", tabId: "split-pane", data }));
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((resolvePromise) => (resolve = resolvePromise)), resolve };
}

function acceptAndGrant(
  coordinator: ClipboardImageRequestCoordinator,
  requestId: string,
  tabId: string,
  operationKind: ClipboardImageOperationKind,
  hostLeaseId = `lease-${requestId}`,
): void {
  coordinator.handleAdmissionResult({
    type: "clipboardImageAdmissionResult",
    status: "accepted",
    requestId,
    hostLeaseId,
    tabId,
    operationKind,
  });
  coordinator.handleGrant({
    type: "clipboardImageGrant",
    requestId,
    hostLeaseId,
    tabId,
    operationKind,
  });
}

afterEach(() => {
  for (const cleanup of captureAdapterCleanups.splice(0)) {
    cleanup();
  }
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TerminalCaptureOwnership production capture adapters", () => {
  it("denies raw shortcut, paste probe, and image paste before every initial ingress effect for search and rename owners", () => {
    const harness = createHarness();
    const editable = document.createElement("input");
    editable.type = "search";
    editable.className = "file-tree-search-input";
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
    rename.className = "vault-row-rename-input";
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

  it("consumes modal-denied xterm shortcuts before production custom-handler and onData emission", () => {
    const controlHost = document.createElement("div");
    document.body.append(controlHost);
    const controlTerminal = new Terminal();
    controlTerminal.open(controlHost);
    const controlPost = vi.fn<(message: unknown) => void>();
    wireProductionInput(controlTerminal, controlPost, () => false);
    const controlHelper = controlHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(controlHelper).not.toBeNull();

    dispatchXtermKey(controlHelper!, { key: "Enter", code: "Enter", shiftKey: true }, 13);
    expect(controlPost).toHaveBeenCalledWith(
      expect.objectContaining({ type: "input", tabId: "split-pane", data: expect.any(String) }),
    );
    controlTerminal.dispose();
    controlHost.remove();

    let composing = false;
    const harness = createHarness({ isComposing: () => composing });
    const terminalHost = document.createElement("div");
    document.body.append(terminalHost);
    const terminal = new Terminal();
    terminal.open(terminalHost);
    wireProductionInput(terminal, harness.postMessage, () => composing);
    const helper = terminalHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(helper).not.toBeNull();
    const laterCapture = vi.fn();
    document.addEventListener("keydown", laterCapture, true);
    captureAdapterCleanups.push(() => document.removeEventListener("keydown", laterCapture, true));
    const modal = semanticModal();
    const modalInput = document.createElement("input");
    modal.append(modalInput);

    const customHandlerEvent = dispatchXtermKey(helper!, { key: "Backspace", code: "Backspace", ctrlKey: true }, 8);
    const onDataEvent = dispatchXtermKey(helper!, { key: "Enter", code: "Enter", shiftKey: true }, 13);
    const pasteEvent = dispatchXtermKey(helper!, { key: "v", code: "KeyV", ctrlKey: true }, 86);
    composing = true;
    const composingEvent = dispatchXtermKey(helper!, { key: "Backspace", code: "Backspace", ctrlKey: true }, 8);
    const modalInputEvent = dispatchKey(modalInput, { key: "Backspace", ctrlKey: true });

    expect(customHandlerEvent.defaultPrevented).toBe(true);
    expect(onDataEvent.defaultPrevented).toBe(true);
    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(composingEvent.defaultPrevented).toBe(true);
    expect(modalInputEvent.defaultPrevented).toBe(false);
    expect(laterCapture).toHaveBeenCalledTimes(5);
    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();

    modal.remove();
    composing = false;
    dispatchXtermKey(helper!, { key: "Backspace", code: "Backspace", ctrlKey: true }, 8);
    dispatchXtermKey(helper!, { key: "Enter", code: "Enter", shiftKey: true }, 13);

    expect(harness.postMessage).toHaveBeenNthCalledWith(1, { type: "input", tabId: "split-pane", data: "\x15" });
    expect(harness.postMessage).toHaveBeenNthCalledWith(2, { type: "input", tabId: "split-pane", data: "\x1b\r" });
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ tabId: "root-tab" }));
    terminal.dispose();
  });

  it("consumes every modal-denied xterm paste before clipboard inspection or onData", () => {
    const controlHost = document.createElement("div");
    document.body.append(controlHost);
    const controlTerminal = new Terminal();
    controlTerminal.open(controlHost);
    const controlPost = vi.fn<(message: unknown) => void>();
    wireProductionInput(controlTerminal, controlPost, () => false);
    const controlHelper = controlHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(controlHelper).not.toBeNull();

    dispatchPaste(controlHelper!, imageData(new File(["image"], "shot.png", { type: "image/png" }), "PASTED-TEXT"));
    expect(controlPost).toHaveBeenCalledWith({ type: "input", tabId: "split-pane", data: "PASTED-TEXT" });
    controlTerminal.dispose();
    controlHost.remove();

    const harness = createHarness();
    const terminalHost = document.createElement("div");
    document.body.append(terminalHost);
    const terminal = new Terminal();
    terminal.open(terminalHost);
    wireProductionInput(terminal, harness.postMessage, () => false);
    const helper = terminalHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(helper).not.toBeNull();
    const laterCapture = vi.fn();
    const targetLocal = vi.fn();
    document.addEventListener("paste", laterCapture, true);
    helper!.addEventListener("paste", targetLocal);
    captureAdapterCleanups.push(() => {
      document.removeEventListener("paste", laterCapture, true);
      helper!.removeEventListener("paste", targetLocal);
    });
    semanticModal();

    const imageGetter = vi.fn(() => imageData(new File(["image"], "shot.png", { type: "image/png" }), "PASTED-TEXT"));
    const imagePaste = dispatchPasteWithGetter(helper!, imageGetter);
    const textGetter = vi.fn(() => textData("PASTED-TEXT"));
    const textPaste = dispatchPasteWithGetter(helper!, textGetter);

    expect(imagePaste.defaultPrevented).toBe(true);
    expect(textPaste.defaultPrevented).toBe(true);
    expect(imageGetter).not.toHaveBeenCalled();
    expect(textGetter).not.toHaveBeenCalled();
    expect(laterCapture).toHaveBeenCalledTimes(2);
    expect(targetLocal).not.toHaveBeenCalled();
    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "input" }));
    terminal.dispose();
  });

  it("preserves no-modal xterm image precedence and native text paste", () => {
    const imageHarness = createHarness({}, ["captured-image"]);
    const imageHost = document.createElement("div");
    document.body.append(imageHost);
    const imageTerminal = new Terminal();
    imageTerminal.open(imageHost);
    wireProductionInput(imageTerminal, imageHarness.postMessage, () => false);
    const imageHelper = imageHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(imageHelper).not.toBeNull();

    const imagePaste = dispatchPaste(
      imageHelper!,
      imageData(new File(["image"], "shot.png", { type: "image/png" }), "PASTED-TEXT"),
    );

    expect(imagePaste.defaultPrevented).toBe(true);
    expect(imageHarness.resolveTarget).toHaveBeenCalledOnce();
    expect(imageHarness.postMessage).toHaveBeenCalledWith({
      type: "clipboardImageAdmission",
      requestId: "captured-image",
      tabId: "split-pane",
      operationKind: "webview-captured",
    });
    expect(imageHarness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "input" }));
    imageTerminal.dispose();
    imageHost.remove();
    captureAdapterCleanups.shift()?.();

    const textHarness = createHarness();
    const textHost = document.createElement("div");
    document.body.append(textHost);
    const textTerminal = new Terminal();
    textTerminal.open(textHost);
    wireProductionInput(textTerminal, textHarness.postMessage, () => false);
    const textHelper = textHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(textHelper).not.toBeNull();

    const textPaste = dispatchPaste(textHelper!, textData("PASTED-TEXT"));

    expect(textPaste.defaultPrevented).toBe(false);
    expect(textHarness.postMessage.mock.calls.map(([message]) => message)).toEqual([
      { type: "input", tabId: "split-pane", data: "PASTED-TEXT" },
    ]);
    expect(textHarness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ tabId: "root-tab" }));
    textTerminal.dispose();
  });

  it("preserves modal-internal and external editable paste owners", () => {
    const harness = createHarness();
    const modal = semanticModal();
    const modalInput = document.createElement("input");
    modal.append(modalInput);
    const externalInput = document.createElement("textarea");
    document.body.append(externalInput);
    const modalTarget = vi.fn();
    const externalTarget = vi.fn();
    modalInput.addEventListener("paste", modalTarget);
    externalInput.addEventListener("paste", externalTarget);
    const modalGetter = vi.fn(() => textData("modal"));
    const externalGetter = vi.fn(() => textData("external"));

    const modalPaste = dispatchPasteWithGetter(modalInput, modalGetter);
    const externalPaste = dispatchPasteWithGetter(externalInput, externalGetter);

    expect(modalPaste.defaultPrevented).toBe(false);
    expect(externalPaste.defaultPrevented).toBe(false);
    expect(modalTarget).toHaveBeenCalledOnce();
    expect(externalTarget).toHaveBeenCalledOnce();
    expect(modalGetter).not.toHaveBeenCalled();
    expect(externalGetter).not.toHaveBeenCalled();
    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("suppresses permitted paste probes during composition without consuming native paste", () => {
    const composing = vi.fn(() => true);
    const harness = createHarness({ isComposing: composing });
    const target = document.createElement("button");
    document.body.append(target);
    const targetListener = vi.fn();
    target.addEventListener("keydown", targetListener);
    const reset = vi.spyOn(ImagePasteDeduper.prototype, "reset");
    const timer = vi.spyOn(globalThis, "setTimeout");
    const read = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    const event = dispatchKey(target, { key: "v", ctrlKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(targetListener).toHaveBeenCalledOnce();
    expect(composing).toHaveBeenCalledOnce();
    expect(reset).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("bypasses native composing shortcuts without consuming permitted events", () => {
    const composing = vi.fn(() => false);
    const harness = createHarness({ isComposing: composing });
    const target = document.createElement("button");
    document.body.append(target);
    const targetListener = vi.fn();
    target.addEventListener("keydown", targetListener);
    const reset = vi.spyOn(ImagePasteDeduper.prototype, "reset");
    const timer = vi.spyOn(globalThis, "setTimeout");
    const read = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    const raw = dispatchKey(target, { key: "Enter", shiftKey: true, isComposing: true });
    const paste = dispatchKey(target, { key: "v", ctrlKey: true, isComposing: true });

    expect(raw.defaultPrevented).toBe(false);
    expect(paste.defaultPrevented).toBe(false);
    expect(targetListener).toHaveBeenCalledTimes(2);
    expect(composing).toHaveBeenCalledTimes(2);
    expect(reset).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("consumes modal xterm native composing shortcuts before consulting tracker state", () => {
    const composing = vi.fn(() => false);
    const harness = createHarness({ isComposing: composing });
    const root = document.createElement("div");
    root.className = "xterm";
    const helper = document.createElement("textarea");
    root.append(helper);
    document.body.append(root);
    const targetLocal = vi.fn();
    helper.addEventListener("keydown", targetLocal);
    semanticModal();
    const reset = vi.spyOn(ImagePasteDeduper.prototype, "reset");
    const timer = vi.spyOn(globalThis, "setTimeout");
    const read = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    const raw = dispatchKey(helper, { key: "Enter", shiftKey: true, isComposing: true });
    const paste = dispatchKey(helper, { key: "v", ctrlKey: true, isComposing: true });

    expect(raw.defaultPrevented).toBe(true);
    expect(paste.defaultPrevented).toBe(true);
    expect(targetLocal).not.toHaveBeenCalled();
    expect(composing).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
  });

  it("consumes modal xterm paste shortcuts before consulting composition", () => {
    const composing = vi.fn(() => true);
    const harness = createHarness({ isComposing: composing });
    const terminalHost = document.createElement("div");
    document.body.append(terminalHost);
    const terminal = new Terminal();
    terminal.open(terminalHost);
    wireProductionInput(terminal, harness.postMessage, composing);
    const helper = terminalHost.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea");
    expect(helper).not.toBeNull();
    const laterCapture = vi.fn();
    const targetLocal = vi.fn();
    document.addEventListener("keydown", laterCapture, true);
    helper!.addEventListener("keydown", targetLocal);
    captureAdapterCleanups.push(() => {
      document.removeEventListener("keydown", laterCapture, true);
      helper!.removeEventListener("keydown", targetLocal);
    });
    semanticModal();
    const reset = vi.spyOn(ImagePasteDeduper.prototype, "reset");
    const timer = vi.spyOn(globalThis, "setTimeout");
    const read = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    const event = dispatchXtermKey(helper!, { key: "v", code: "KeyV", ctrlKey: true }, 86);

    expect(event.defaultPrevented).toBe(true);
    expect(laterCapture).toHaveBeenCalledOnce();
    expect(targetLocal).not.toHaveBeenCalled();
    expect(composing).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(harness.resolveTarget).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalled();
    terminal.dispose();
  });

  it("rejects unsupported raw key shapes before ownership, composition, routing, or effects", () => {
    const nonMacComposition = vi.fn(() => false);
    const macComposition = vi.fn(() => false);
    const nonMac = createHarness({ isComposing: nonMacComposition });
    const mac = createHarness({ isMac: true, isComposing: macComposition });
    const modalQuery = vi.spyOn(document, "querySelectorAll");
    const nonMacEvents: KeyboardEventInit[] = [
      { key: "a" },
      { key: "Enter" },
      { key: "Enter", shiftKey: true, ctrlKey: true },
      { key: "ArrowLeft" },
      { key: "ArrowRight", ctrlKey: true },
      { key: "Backspace" },
      { key: "Backspace", ctrlKey: true, shiftKey: true },
      { key: "v", ctrlKey: true },
    ];
    const macEvents: KeyboardEventInit[] = [
      { key: "ArrowLeft" },
      { key: "ArrowLeft", metaKey: true, shiftKey: true },
      { key: "ArrowRight", altKey: true, ctrlKey: true },
      { key: "Backspace", metaKey: true, altKey: true },
      { key: "v", metaKey: true },
    ];

    for (const init of nonMacEvents) {
      nonMac.adapter.handleRawShortcutKeydown(new KeyboardEvent("keydown", init));
    }
    for (const init of macEvents) {
      mac.adapter.handleRawShortcutKeydown(new KeyboardEvent("keydown", init));
    }

    expect(modalQuery).not.toHaveBeenCalled();
    expect(nonMacComposition).not.toHaveBeenCalled();
    expect(macComposition).not.toHaveBeenCalled();
    expect(nonMac.resolveTarget).not.toHaveBeenCalled();
    expect(mac.resolveTarget).not.toHaveBeenCalled();
    expect(nonMac.postMessage).not.toHaveBeenCalled();
    expect(mac.postMessage).not.toHaveBeenCalled();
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

  it("preserves active-pane raw shortcuts from production-shaped File Tree and Vault surfaces", () => {
    const harness = createHarness();
    const fileTree = document.createElement("div");
    fileTree.setAttribute("role", "button");
    fileTree.tabIndex = 0;
    const fileTreeLabel = document.createElement("span");
    fileTreeLabel.textContent = "File Tree";
    fileTree.append(fileTreeLabel);
    const vault = document.createElement("div");
    vault.setAttribute("role", "option");
    vault.tabIndex = 0;
    const vaultLabel = document.createElement("span");
    vaultLabel.textContent = "Vault";
    vault.append(vaultLabel);
    document.body.append(fileTree, vault);

    dispatchKey(fileTreeLabel, { key: "Enter", shiftKey: true });
    dispatchKey(vaultLabel, { key: "Enter", shiftKey: true });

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

  it("admits Windows host-image fallback before starting the host read", async () => {
    const harness = createHarness({ isWindows: true });
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const event = dispatchPaste(fileTree, { items: { length: 0 }, getData: () => "" } as unknown as DataTransfer);

    expect(event.defaultPrevented).toBe(true);
    expect(harness.postMessage).toHaveBeenCalledWith({
      type: "clipboardImageAdmission",
      requestId: "request-1",
      tabId: "split-pane",
      operationKind: "os-clipboard-paste",
    });
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "pasteOsClipboardImage" }));

    acceptAndGrant(harness.coordinator, "request-1", "split-pane", "os-clipboard-paste");
    await Promise.resolve();
    expect(harness.postMessage).toHaveBeenCalledWith({
      type: "pasteOsClipboardImage",
      requestId: "request-1",
      hostLeaseId: "lease-request-1",
      tabId: "split-pane",
    });
  });

  it("cancels the keydown probe when Windows paste falls back to the host", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ isWindows: true });
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const read = vi.fn(async () => []);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    dispatchKey(fileTree, { key: "v", ctrlKey: true });
    dispatchPaste(fileTree, { items: { length: 0 }, getData: () => "" } as unknown as DataTransfer);
    await vi.advanceTimersByTimeAsync(150);

    expect(harness.postMessage.mock.calls.map(([message]) => message)).toEqual([
      {
        type: "clipboardImageAdmission",
        requestId: "request-1",
        tabId: "split-pane",
        operationKind: "os-clipboard-paste",
      },
    ]);
    expect(read).not.toHaveBeenCalled();
  });

  it("starts macOS Ctrl+V probing only after grant and falls back under the same lease", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ isMac: true });
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const read = vi.fn(async () => []);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });

    const event = dispatchKey(fileTree, { key: "v", ctrlKey: true });
    await vi.advanceTimersByTimeAsync(150);

    expect(event.defaultPrevented).toBe(false);
    expect(harness.postMessage).toHaveBeenCalledWith({
      type: "clipboardImageAdmission",
      requestId: "request-1",
      tabId: "split-pane",
      operationKind: "os-clipboard-preview",
    });
    expect(read).not.toHaveBeenCalled();

    acceptAndGrant(harness.coordinator, "request-1", "split-pane", "os-clipboard-preview");
    await Promise.resolve();
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    expect(harness.postMessage).toHaveBeenCalledWith({
      type: "requestClipboardImagePreview",
      requestId: "request-1",
      hostLeaseId: "lease-request-1",
      tabId: "split-pane",
    });
  });

  it("settles a granted macOS Ctrl+V browser hit without a second terminal trigger", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ isMac: true });
    const fileTree = document.createElement("button");
    document.body.append(fileTree);
    const blob = new Blob(["image"], { type: "image/png" });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        read: vi.fn(async () => [{ types: ["image/png"], getType: vi.fn(async () => blob) }]),
      },
    });

    dispatchKey(fileTree, { key: "v", ctrlKey: true });
    await vi.advanceTimersByTimeAsync(150);
    acceptAndGrant(harness.coordinator, "request-1", "split-pane", "os-clipboard-preview");
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(harness.addImage).toHaveBeenCalledOnce();
    expect(harness.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "clipboardImageSettlement",
        requestId: "request-1",
        hostLeaseId: "lease-request-1",
        disposition: "complete",
      }),
    );
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "input" }));
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "pasteClipboardImage" }));
  });

  it("vetoes a permitted paste probe at the timer boundary before admission or clipboard access", async () => {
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

  it("drops a granted probe when a modal appears during clipboard read", async () => {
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
    acceptAndGrant(harness.coordinator, "request-1", "split-pane", "webview-captured");
    semanticModal();
    clipboardRead.resolve([{ types: ["image/png"], getType } as unknown as ClipboardItem]);
    await Promise.resolve();
    await Promise.resolve();

    expect(getType).not.toHaveBeenCalled();
    expect(harness.addImage).not.toHaveBeenCalled();
    expect(harness.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "clipboardImageSettlement", disposition: "drop" }),
    );
  });

  it("defers captured-image cache, normalization, and encoding until grant", async () => {
    const harness = createHarness({}, ["captured-request"]);
    const target = document.createElement("button");
    document.body.append(target);
    const encoding = deferred<ArrayBuffer>();
    const file = new File(["image"], "shot.png", { type: "image/png" });
    const arrayBuffer = vi.fn(() => encoding.promise);
    Object.defineProperty(file, "arrayBuffer", { value: arrayBuffer });

    dispatchPaste(target, imageData(file));
    expect(harness.postMessage).toHaveBeenCalledWith({
      type: "clipboardImageAdmission",
      requestId: "captured-request",
      tabId: "split-pane",
      operationKind: "webview-captured",
    });
    expect(harness.addImage).not.toHaveBeenCalled();
    expect(arrayBuffer).not.toHaveBeenCalled();

    acceptAndGrant(harness.coordinator, "captured-request", "split-pane", "webview-captured", "captured-lease");
    await Promise.resolve();
    expect(harness.addImage).not.toHaveBeenCalled();
    expect(arrayBuffer).toHaveBeenCalledOnce();
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "pasteClipboardImage" }));

    encoding.resolve(new TextEncoder().encode("image").buffer);
    await vi.waitFor(() => expect(harness.addImage).toHaveBeenCalledWith(file));
    expect(harness.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "pasteClipboardImage",
        requestId: "captured-request",
        hostLeaseId: "captured-lease",
        tabId: "split-pane",
      }),
    );
  });

  it("does not cache a captured image whose normalized PNG exceeds the cap", async () => {
    const harness = createHarness({}, ["captured-request"]);
    const target = document.createElement("button");
    document.body.append(target);
    const oversizedPng = {
      type: "image/png",
      size: MAX_PASTE_IMAGE_BYTES + 1,
      arrayBuffer: vi.fn(),
    } as unknown as Blob;
    const bitmap = { width: 1, height: 1, close: vi.fn() };
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => bitmap),
    );
    vi.stubGlobal(
      "OffscreenCanvas",
      class {
        getContext(): { drawImage(): void } {
          return { drawImage: vi.fn() };
        }

        convertToBlob(): Promise<Blob> {
          return Promise.resolve(oversizedPng);
        }
      },
    );
    const file = new File([new Uint8Array([1])], "shot.jpg", { type: "image/jpeg" });

    dispatchPaste(target, imageData(file));
    acceptAndGrant(harness.coordinator, "captured-request", "split-pane", "webview-captured", "captured-lease");
    await vi.waitFor(() =>
      expect(harness.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: "clipboardImageSettlement", disposition: "drop" }),
      ),
    );

    expect(harness.addImage).not.toHaveBeenCalled();
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "pasteClipboardImage" }));
    expect(harness.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "clipboardImageSettlement", disposition: "drop" }),
    );
  });

  it("abandons a pending shortcut admission when native text paste supersedes it", async () => {
    vi.useFakeTimers();
    const harness = createHarness({}, ["probe"]);
    const target = document.createElement("button");
    document.body.append(target);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: vi.fn() } });

    dispatchKey(target, { key: "v", ctrlKey: true });
    await vi.advanceTimersByTimeAsync(150);
    dispatchPaste(target, { items: { length: 0 }, getData: () => "text" } as unknown as DataTransfer);
    harness.coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "probe",
      hostLeaseId: "probe-lease",
      tabId: "split-pane",
      operationKind: "webview-captured",
    });

    expect(harness.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "clipboardImageSettlement",
        requestId: "probe",
        hostLeaseId: "probe-lease",
        disposition: "drop",
      }),
    );
  });

  it("disposes pending image requests with the capture adapter lifecycle", () => {
    const harness = createHarness({ isWindows: true }, ["pending-request"]);
    const target = document.createElement("button");
    document.body.append(target);
    dispatchPaste(target, { items: { length: 0 }, getData: () => "" } as unknown as DataTransfer);

    captureAdapterCleanups.pop()?.();
    harness.coordinator.handleAdmissionResult({
      type: "clipboardImageAdmissionResult",
      status: "accepted",
      requestId: "pending-request",
      hostLeaseId: "late-lease",
      tabId: "split-pane",
      operationKind: "os-clipboard-paste",
    });

    expect(harness.postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "pasteOsClipboardImage", hostLeaseId: "late-lease" }),
    );
  });
});

describe("correlated clipboard-image result settlement", () => {
  function resultHarness(ids: string[]) {
    const coordinator = new ClipboardImageRequestCoordinator({ idFactory: () => ids.shift() ?? "unexpected-id" });
    const add = vi.fn();
    const postMessage = vi.fn<(message: unknown) => void>();
    let modalActive = false;
    const handleResult = createClipboardImageResultHandler({
      clipboardImageRequests: coordinator,
      getPastedImageStore: () => ({ add }),
      hasActiveSemanticModal: () => modalActive,
    });
    const prepare = (requestId: string, tabId: string, operationKind: ClipboardImageOperationKind) => {
      coordinator.request(operationKind, tabId, postMessage, (grant) => {
        if (operationKind === "webview-captured") {
          grant.postPreparation({ type: "pasteClipboardImage", mimeType: "image/png", data: "cG5n" });
        } else if (operationKind === "os-clipboard-preview") {
          grant.postPreparation({ type: "requestClipboardImagePreview" });
        } else {
          grant.postPreparation({ type: "pasteOsClipboardImage" });
        }
      });
      acceptAndGrant(coordinator, requestId, tabId, operationKind);
    };
    return {
      coordinator,
      add,
      postMessage,
      handleResult,
      prepare,
      setModal: (active: boolean) => (modalActive = active),
    };
  }

  it("maps live hits to host settlement and never posts generic terminal input", () => {
    const harness = resultHarness(["captured", "preview", "windows"]);
    harness.prepare("captured", "pane-a", "webview-captured");
    harness.prepare("preview", "pane-b", "os-clipboard-preview");
    harness.prepare("windows", "pane-c", "os-clipboard-paste");

    const results: LeasedClipboardImageResultMessage[] = [
      {
        type: "clipboardImageResult",
        requestId: "captured",
        hostLeaseId: "lease-captured",
        tabId: "pane-a",
        operationKind: "webview-captured",
        outcome: "hit",
        trigger: "captured-trigger",
      },
      {
        type: "clipboardImageResult",
        requestId: "preview",
        hostLeaseId: "lease-preview",
        tabId: "pane-b",
        operationKind: "os-clipboard-preview",
        outcome: "hit",
        mimeType: "image/png",
        data: "cG5n",
      },
      {
        type: "clipboardImageResult",
        requestId: "windows",
        hostLeaseId: "lease-windows",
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

    const settlements = harness.postMessage.mock.calls
      .map(([message]) => message as { type?: string; requestId?: string; disposition?: string })
      .filter((message) => message.type === "clipboardImageSettlement");
    expect(settlements).toEqual([
      expect.objectContaining({ requestId: "captured", disposition: "commit" }),
      expect.objectContaining({ requestId: "preview", disposition: "complete" }),
      expect.objectContaining({ requestId: "windows", disposition: "commit" }),
    ]);
    expect(harness.add).toHaveBeenCalledTimes(2);
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "input" }));
  });

  it("drops modal-denied hits and settles preview misses without replay", () => {
    const harness = resultHarness(["modal", "miss"]);
    harness.prepare("modal", "pane-a", "webview-captured");
    harness.prepare("miss", "pane-b", "os-clipboard-preview");
    const modalResult: LeasedClipboardImageResultMessage = {
      type: "clipboardImageResult",
      requestId: "modal",
      hostLeaseId: "lease-modal",
      tabId: "pane-a",
      operationKind: "webview-captured",
      outcome: "hit",
      trigger: "trigger",
    };
    const missResult: LeasedClipboardImageResultMessage = {
      type: "clipboardImageResult",
      requestId: "miss",
      hostLeaseId: "lease-miss",
      tabId: "pane-b",
      operationKind: "os-clipboard-preview",
      outcome: "miss",
    };

    harness.setModal(true);
    harness.handleResult(modalResult);
    harness.setModal(false);
    harness.handleResult(modalResult);
    harness.handleResult(missResult);
    harness.handleResult(missResult);

    const settlements = harness.postMessage.mock.calls
      .map(([message]) => message as { type?: string; requestId?: string; disposition?: string })
      .filter((message) => message.type === "clipboardImageSettlement");
    expect(settlements).toEqual([
      expect.objectContaining({ requestId: "modal", disposition: "drop" }),
      expect.objectContaining({ requestId: "miss", disposition: "complete" }),
    ]);
    expect(harness.add).not.toHaveBeenCalled();
  });

  it("settles valid cache failures without suppressing Windows commit or emitting preview input", () => {
    const harness = resultHarness(["windows", "preview"]);
    harness.prepare("windows", "pane-a", "os-clipboard-paste");
    harness.prepare("preview", "pane-b", "os-clipboard-preview");
    harness.add.mockImplementation(() => {
      throw new Error("cache full");
    });

    harness.handleResult({
      type: "clipboardImageResult",
      requestId: "windows",
      hostLeaseId: "lease-windows",
      tabId: "pane-a",
      operationKind: "os-clipboard-paste",
      outcome: "hit",
      mimeType: "image/png",
      data: "cG5n",
      trigger: "windows-trigger",
    });
    harness.handleResult({
      type: "clipboardImageResult",
      requestId: "preview",
      hostLeaseId: "lease-preview",
      tabId: "pane-b",
      operationKind: "os-clipboard-preview",
      outcome: "hit",
      mimeType: "image/png",
      data: "cG5n",
    });

    const settlements = harness.postMessage.mock.calls
      .map(([message]) => message as { type?: string; requestId?: string; disposition?: string })
      .filter((message) => message.type === "clipboardImageSettlement");
    expect(settlements).toEqual([
      expect.objectContaining({ requestId: "windows", disposition: "commit" }),
      expect.objectContaining({ requestId: "preview", disposition: "complete" }),
    ]);
    expect(harness.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: "input" }));
  });
});
