import { MAX_PASTE_IMAGE_BYTES } from "../../shared/imagePasteTrigger";
import type { ClipboardImageResultMessage } from "../../types/messages";
import {
  base64ToBlob,
  clipboardEventHasPlainText,
  extractImageBlobFromClipboardItems,
  forwardImagePaste,
  ImagePasteDeduper,
  isPasteShortcut,
  probeClipboardForImageBlob,
  shouldHostReadOsClipboardImage,
} from "../imagePasteBridge";
import type { ClipboardImageRequestCoordinator } from "./ClipboardImageRequestCoordinator";

const PASTE_PROBE_DEBOUNCE_MS = 150;

function isHiddenFromAssistiveTechnology(element: Element): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true") {
      return true;
    }
  }
  return false;
}

/** Whether a visible, connected semantic modal owns all document-capture input. */
export function hasActiveSemanticModal(documentRoot: Document = document): boolean {
  return [...documentRoot.querySelectorAll<HTMLElement>('[role~="dialog"][aria-modal="true"]')].some(
    (dialog) => dialog.isConnected && !isHiddenFromAssistiveTechnology(dialog),
  );
}

function eventTargetElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) {
    return target;
  }
  return target instanceof Node ? target.parentElement : null;
}

export function isXtermCaptureTarget(target: EventTarget | null): boolean {
  return eventTargetElement(target)?.closest(".xterm") !== null;
}

function isTextEntryInput(input: HTMLInputElement): boolean {
  return new Set([
    "text",
    "search",
    "email",
    "password",
    "url",
    "tel",
    "number",
    "date",
    "datetime-local",
    "month",
    "time",
    "week",
  ]).has(input.type);
}

function isEditableTarget(target: Element): boolean {
  const input = target.closest("input");
  if (input instanceof HTMLInputElement && isTextEntryInput(input)) {
    return true;
  }
  return (
    target.closest(
      'textarea, select, [contenteditable]:not([contenteditable="false"]), [role~="textbox"], [role~="searchbox"], [role~="combobox"], [role~="spinbutton"]',
    ) !== null
  );
}

/**
 * Ordered document-capture ownership policy. An active semantic modal owns
 * globally; then real xterm DOM wins over generic editable classification.
 */
export function allowsTerminalCapture(target: EventTarget | null): boolean {
  if (hasActiveSemanticModal()) {
    return false;
  }
  const element = eventTargetElement(target);
  return !element || isXtermCaptureTarget(element) || !isEditableTarget(element);
}

export interface ClipboardImageResultHandlerOptions {
  clipboardImageRequests: ClipboardImageRequestCoordinator;
  getPastedImageStore: (targetId: string) => { add(file: File): void } | undefined;
  postMessage: (message: unknown) => void;
  hasActiveSemanticModal?: () => boolean;
}

/** Commit one matching live preparation result after semantic-modal revalidation. */
export function createClipboardImageResultHandler(
  options: ClipboardImageResultHandlerOptions,
): (message: ClipboardImageResultMessage) => void {
  const modalOwnsInput = options.hasActiveSemanticModal ?? hasActiveSemanticModal;

  return (message): void => {
    const result = options.clipboardImageRequests.consume(message);
    if (!result || modalOwnsInput() || result.outcome === "miss") {
      return;
    }

    if (result.operationKind === "webview-captured") {
      options.postMessage({ type: "input", tabId: result.tabId, data: result.trigger });
      return;
    }

    const blob = base64ToBlob(result.data, result.mimeType);
    if (!blob) {
      return;
    }
    const file = new File([blob], "clipboard.png", { type: blob.type || "image/png" });
    if (result.operationKind === "os-clipboard-paste") {
      try {
        options.getPastedImageStore(result.tabId)?.add(file);
      } catch {
        // Preview failure must not suppress the already-authorized paste trigger.
      }
      options.postMessage({ type: "input", tabId: result.tabId, data: result.trigger });
      return;
    }

    options.getPastedImageStore(result.tabId)?.add(file);
  };
}

export interface TerminalCaptureAdaptersOptions {
  isMac: boolean;
  isWindows: boolean;
  isComposing: () => boolean;
  getActiveTerminalTargetId: () => string | null;
  getPastedImageStore: (targetId: string) => { add(file: File): void } | undefined;
  postMessage: (message: unknown) => void;
  clipboardImageRequests: ClipboardImageRequestCoordinator;
}

/**
 * Production adapters for every terminal-directed document-capture ingress.
 * They intentionally share the ownership boundary before resolving a pane or
 * touching clipboard/event state.
 */
export function createTerminalCaptureAdapters(options: TerminalCaptureAdaptersOptions): {
  install(documentRoot: Document): () => void;
  handleRawShortcutKeydown(event: KeyboardEvent): void;
  handlePasteShortcutKeydown(event: KeyboardEvent): void;
  handlePaste(event: ClipboardEvent): void;
} {
  const imagePasteDeduper = new ImagePasteDeduper();
  let pasteProbeGeneration = 0;
  let pasteProbeTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const captureIsDenied = (): boolean => disposed || hasActiveSemanticModal();

  const handleImagePasteBlob = (blob: File, targetId: string, forward = true): void => {
    if (captureIsDenied()) {
      return;
    }
    if (blob.size > MAX_PASTE_IMAGE_BYTES) {
      console.warn(`[AnyWhere Terminal] pasted image (${blob.size} bytes) exceeds the size cap — skipped`);
      return;
    }
    options.getPastedImageStore(targetId)?.add(blob);
    imagePasteDeduper.markHandled();
    if (forward) {
      void forwardImagePaste(blob, targetId, options.postMessage, captureIsDenied, options.clipboardImageRequests);
    }
  };

  const handleRawShortcutKeydown = (event: KeyboardEvent): void => {
    if (!allowsTerminalCapture(event.target) || options.isComposing()) {
      return;
    }
    const targetId = options.getActiveTerminalTargetId();
    if (!targetId) {
      return;
    }

    if (event.key === "Enter" && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      options.postMessage({ type: "input", tabId: targetId, data: "\x1b\r" });
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (options.isMac && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      if (event.key === "ArrowLeft") {
        options.postMessage({ type: "input", tabId: targetId, data: "\x01" });
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "ArrowRight") {
        options.postMessage({ type: "input", tabId: targetId, data: "\x05" });
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "Backspace") {
        options.postMessage({ type: "input", tabId: targetId, data: "\x15" });
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    if (
      !options.isMac &&
      event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      event.key === "Backspace"
    ) {
      options.postMessage({ type: "input", tabId: targetId, data: "\x15" });
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (options.isMac && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      if (event.key === "ArrowLeft") {
        options.postMessage({ type: "input", tabId: targetId, data: "\x1bb" });
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key === "ArrowRight") {
        options.postMessage({ type: "input", tabId: targetId, data: "\x1bf" });
        event.preventDefault();
        event.stopPropagation();
      }
    }
  };

  const handlePasteShortcutKeydown = (event: KeyboardEvent): void => {
    if (!isPasteShortcut(event, options.isMac) || !allowsTerminalCapture(event.target)) {
      return;
    }
    imagePasteDeduper.reset();
    const probeGeneration = ++pasteProbeGeneration;
    const targetId = options.getActiveTerminalTargetId();
    const nativeDelivers = options.isMac && event.ctrlKey && !event.metaKey;
    if (!targetId) {
      return;
    }
    if (pasteProbeTimer !== undefined) {
      clearTimeout(pasteProbeTimer);
    }
    pasteProbeTimer = setTimeout(() => {
      pasteProbeTimer = undefined;
      if (captureIsDenied()) {
        return;
      }
      void probeClipboardForImageBlob(captureIsDenied).then((blob) => {
        if (captureIsDenied() || probeGeneration !== pasteProbeGeneration || imagePasteDeduper.wasHandled()) {
          return;
        }
        if (blob) {
          const file =
            blob instanceof File ? blob : new File([blob], "clipboard.png", { type: blob.type || "image/png" });
          handleImagePasteBlob(file, targetId, !nativeDelivers);
          return;
        }
        if (nativeDelivers && !captureIsDenied()) {
          options.clipboardImageRequests.postOsClipboardPreview(
            { type: "requestClipboardImagePreview", tabId: targetId },
            options.postMessage,
          );
        }
      });
    }, PASTE_PROBE_DEBOUNCE_MS);
  };

  const handlePaste = (event: ClipboardEvent): void => {
    if (!allowsTerminalCapture(event.target)) {
      return;
    }
    const items = event.clipboardData?.items;
    const blob = items ? extractImageBlobFromClipboardItems(items) : null;
    const targetId = options.getActiveTerminalTargetId();
    if (!targetId) {
      return;
    }

    if (blob) {
      event.preventDefault();
      event.stopPropagation();
      handleImagePasteBlob(blob, targetId);
      return;
    }

    const hasPlainText = clipboardEventHasPlainText(event.clipboardData);
    if (hasPlainText) {
      imagePasteDeduper.markHandled();
      pasteProbeGeneration += 1;
      if (pasteProbeTimer !== undefined) {
        clearTimeout(pasteProbeTimer);
        pasteProbeTimer = undefined;
      }
      return;
    }
    if (shouldHostReadOsClipboardImage({ isWindows: options.isWindows, hasImageBlob: false, hasPlainText })) {
      event.preventDefault();
      event.stopPropagation();
      imagePasteDeduper.markHandled();
      options.clipboardImageRequests.postOsClipboardPaste(
        { type: "pasteOsClipboardImage", tabId: targetId },
        options.postMessage,
      );
    }
  };

  return {
    install(documentRoot) {
      documentRoot.addEventListener("keydown", handleRawShortcutKeydown, true);
      documentRoot.addEventListener("keydown", handlePasteShortcutKeydown, true);
      documentRoot.addEventListener("paste", handlePaste, true);
      return () => {
        disposed = true;
        documentRoot.removeEventListener("keydown", handleRawShortcutKeydown, true);
        documentRoot.removeEventListener("keydown", handlePasteShortcutKeydown, true);
        documentRoot.removeEventListener("paste", handlePaste, true);
        if (pasteProbeTimer !== undefined) {
          clearTimeout(pasteProbeTimer);
          pasteProbeTimer = undefined;
        }
        options.clipboardImageRequests.dispose();
      };
    },
    handleRawShortcutKeydown,
    handlePasteShortcutKeydown,
    handlePaste,
  };
}
