import { MAX_PASTE_IMAGE_BYTES } from "../../shared/imagePasteTrigger";
import {
  base64ToBlob,
  clipboardEventHasPlainText,
  extractImageBlobFromClipboardItems,
  forwardImagePaste,
  ImagePasteDeduper,
  isPasteShortcut,
  probeClipboardForImage,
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

type TerminalCaptureOwnership = "allowed" | "modal" | "editable";

function terminalCaptureOwnership(target: EventTarget | null): TerminalCaptureOwnership {
  if (hasActiveSemanticModal()) {
    return "modal";
  }
  const element = eventTargetElement(target);
  return !element || isXtermCaptureTarget(element) || !isEditableTarget(element) ? "allowed" : "editable";
}

/**
 * Ordered document-capture ownership policy. An active semantic modal owns
 * globally; then real xterm DOM wins over generic editable classification.
 */
export function allowsTerminalCapture(target: EventTarget | null): boolean {
  return terminalCaptureOwnership(target) === "allowed";
}

export interface ClipboardImageResultHandlerOptions {
  clipboardImageRequests: ClipboardImageRequestCoordinator;
  getPastedImageStore: (targetId: string) => { add(file: File): void } | undefined;
  hasActiveSemanticModal?: () => boolean;
}

/** Settle one matching live preparation result after semantic-modal revalidation. */
export function createClipboardImageResultHandler(
  options: ClipboardImageResultHandlerOptions,
): (message: unknown) => void {
  const modalOwnsInput = options.hasActiveSemanticModal ?? hasActiveSemanticModal;

  return (message): void => {
    const result = options.clipboardImageRequests.consume(message);
    if (!result) {
      return;
    }
    if (modalOwnsInput()) {
      options.clipboardImageRequests.settleResult(result, "drop");
      return;
    }
    if (result.outcome === "miss") {
      options.clipboardImageRequests.settleResult(
        result,
        result.operationKind === "os-clipboard-preview" ? "complete" : "drop",
      );
      return;
    }

    if (result.operationKind === "webview-captured") {
      options.clipboardImageRequests.settleResult(result, "commit");
      return;
    }

    const blob = base64ToBlob(result.data, result.mimeType);
    if (!blob) {
      options.clipboardImageRequests.settleResult(result, "drop");
      return;
    }
    const file = new File([blob], "clipboard.png", { type: blob.type || "image/png" });
    if (result.operationKind === "os-clipboard-paste") {
      try {
        options.getPastedImageStore(result.tabId)?.add(file);
      } catch {
        // Preview failure must not suppress the already-authorized commit.
      }
      options.clipboardImageRequests.settleResult(result, "commit");
      return;
    }

    try {
      options.getPastedImageStore(result.tabId)?.add(file);
    } catch {
      // A preview cache failure still completes this terminal-inert operation.
    } finally {
      options.clipboardImageRequests.settleResult(result, "complete");
    }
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

function isOwnedRawShortcut(event: KeyboardEvent, isMac: boolean): boolean {
  if (event.key === "Enter") {
    return event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;
  }
  if (isMac && event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    return event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Backspace";
  }
  if (!isMac && event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    return event.key === "Backspace";
  }
  return (
    isMac &&
    event.altKey &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    (event.key === "ArrowLeft" || event.key === "ArrowRight")
  );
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
  let pasteProbeRequestId: string | null = null;
  let disposed = false;
  const captureIsDenied = (): boolean => disposed || hasActiveSemanticModal();

  const admitCapturedImage = (blob: File, targetId: string): string | null => {
    if (captureIsDenied()) {
      return null;
    }
    if (blob.size > MAX_PASTE_IMAGE_BYTES) {
      console.warn(`[AnyWhere Terminal] pasted image (${blob.size} bytes) exceeds the size cap — skipped`);
      return null;
    }
    return options.clipboardImageRequests.request("webview-captured", targetId, options.postMessage, async (grant) => {
      if (captureIsDenied() || !grant.isCurrent()) {
        grant.settle("drop");
        return;
      }
      if (await forwardImagePaste(blob, grant, captureIsDenied)) {
        options.getPastedImageStore(targetId)?.add(blob);
      }
    });
  };

  const handleRawShortcutKeydown = (event: KeyboardEvent): void => {
    const ownership = terminalCaptureOwnership(event.target);
    if (ownership !== "allowed") {
      if (ownership === "modal" && isXtermCaptureTarget(event.target) && isOwnedRawShortcut(event, options.isMac)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (options.isComposing()) {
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
    if (!isPasteShortcut(event, options.isMac)) {
      return;
    }
    const ownership = terminalCaptureOwnership(event.target);
    if (ownership !== "allowed") {
      if (ownership === "modal" && isXtermCaptureTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    imagePasteDeduper.reset();
    pasteProbeRequestId && options.clipboardImageRequests.abandon(pasteProbeRequestId);
    pasteProbeRequestId = null;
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
      const operationKind = nativeDelivers ? "os-clipboard-preview" : "webview-captured";
      let requestId: string | null = null;
      requestId = options.clipboardImageRequests.request(
        operationKind,
        targetId,
        options.postMessage,
        async (grant) => {
          const probe = await probeClipboardForImage(captureIsDenied);
          if (
            captureIsDenied() ||
            !grant.isCurrent() ||
            probeGeneration !== pasteProbeGeneration ||
            imagePasteDeduper.wasHandled()
          ) {
            grant.settle("drop");
            return;
          }
          if (probe.outcome === "unavailable") {
            grant.settle("drop");
            return;
          }
          if (probe.outcome === "miss") {
            if (nativeDelivers) {
              grant.postPreparation({ type: "requestClipboardImagePreview" });
            } else {
              grant.settle("drop");
            }
            return;
          }

          const file =
            probe.blob instanceof File
              ? probe.blob
              : new File([probe.blob], "clipboard.png", { type: probe.blob.type || "image/png" });
          if (file.size > MAX_PASTE_IMAGE_BYTES) {
            grant.settle("drop");
            return;
          }
          if (nativeDelivers) {
            options.getPastedImageStore(targetId)?.add(file);
            grant.settle("complete");
            return;
          }
          if (await forwardImagePaste(file, grant, captureIsDenied)) {
            options.getPastedImageStore(targetId)?.add(file);
          }
        },
        () => {
          if (pasteProbeRequestId === requestId) {
            pasteProbeRequestId = null;
          }
        },
      );
      pasteProbeRequestId = requestId;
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
      imagePasteDeduper.markHandled();
      pasteProbeGeneration += 1;
      pasteProbeRequestId && options.clipboardImageRequests.abandon(pasteProbeRequestId);
      pasteProbeRequestId = null;
      if (pasteProbeTimer !== undefined) {
        clearTimeout(pasteProbeTimer);
        pasteProbeTimer = undefined;
      }
      admitCapturedImage(blob, targetId);
      return;
    }

    const hasPlainText = clipboardEventHasPlainText(event.clipboardData);
    if (hasPlainText) {
      imagePasteDeduper.markHandled();
      pasteProbeGeneration += 1;
      pasteProbeRequestId && options.clipboardImageRequests.abandon(pasteProbeRequestId);
      pasteProbeRequestId = null;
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
      pasteProbeGeneration += 1;
      pasteProbeRequestId && options.clipboardImageRequests.abandon(pasteProbeRequestId);
      pasteProbeRequestId = null;
      if (pasteProbeTimer !== undefined) {
        clearTimeout(pasteProbeTimer);
        pasteProbeTimer = undefined;
      }
      options.clipboardImageRequests.request("os-clipboard-paste", targetId, options.postMessage, (grant) => {
        grant.postPreparation({ type: "pasteOsClipboardImage" });
      });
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
