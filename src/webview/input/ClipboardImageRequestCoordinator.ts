import type {
  ClipboardImageOperationKind,
  ClipboardImageResultMessage,
  CorrelatedClipboardImageRequestMessage,
  PasteClipboardImageMessage,
  PasteOsClipboardImageMessage,
  RequestClipboardImagePreviewMessage,
} from "../../types/messages";

export const CLIPBOARD_IMAGE_REQUEST_TTL_MS = 15_000;

type Timer = unknown;

export interface ClipboardImageRequestScheduler {
  setTimeout(callback: () => void, delayMs: number): Timer;
  clearTimeout(timer: Timer): void;
}

export interface ClipboardImageRequestCoordinatorDeps {
  idFactory?: () => string;
  clock?: () => number;
  scheduler?: ClipboardImageRequestScheduler;
}

interface PendingClipboardImageRequest {
  requestId: string;
  terminalId: string;
  operationKind: ClipboardImageOperationKind;
  expiresAt: number;
  timer: Timer;
}

const defaultScheduler: ClipboardImageRequestScheduler = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

function operationKindFor(request: CorrelatedClipboardImageRequestMessage): ClipboardImageOperationKind {
  switch (request.type) {
    case "pasteClipboardImage":
      return "webview-captured";
    case "requestClipboardImagePreview":
      return "os-clipboard-preview";
    case "pasteOsClipboardImage":
      return "os-clipboard-paste";
  }
}

function isResult(value: unknown): value is ClipboardImageResultMessage {
  if (!value || typeof value !== "object") {
    return false;
  }
  const result = value as Record<string, unknown>;
  if (
    result.type !== "clipboardImageResult" ||
    typeof result.requestId !== "string" ||
    result.requestId.length === 0 ||
    typeof result.tabId !== "string" ||
    result.tabId.length === 0 ||
    typeof result.operationKind !== "string" ||
    (result.outcome !== "hit" && result.outcome !== "miss")
  ) {
    return false;
  }

  switch (result.operationKind) {
    case "webview-captured":
      return result.outcome === "miss" || (typeof result.trigger === "string" && result.trigger.length > 0);
    case "os-clipboard-preview":
      return (
        result.outcome === "miss" ||
        (typeof result.mimeType === "string" &&
          result.mimeType.length > 0 &&
          typeof result.data === "string" &&
          result.data.length > 0)
      );
    case "os-clipboard-paste":
      return (
        result.outcome === "miss" ||
        (typeof result.mimeType === "string" &&
          result.mimeType.length > 0 &&
          typeof result.data === "string" &&
          result.data.length > 0 &&
          typeof result.trigger === "string" &&
          result.trigger.length > 0)
      );
    default:
      return false;
  }
}

/**
 * Bounded, webview-scoped ownership of clipboard-image request correlation.
 * It intentionally retains only identity and timeout metadata, never images,
 * MIME payloads, or terminal input.
 */
export class ClipboardImageRequestCoordinator {
  private readonly pending = new Map<string, PendingClipboardImageRequest>();
  private readonly idFactory: () => string;
  private readonly clock: () => number;
  private readonly scheduler: ClipboardImageRequestScheduler;

  constructor(deps: ClipboardImageRequestCoordinatorDeps = {}) {
    this.idFactory = deps.idFactory ?? (() => crypto.randomUUID());
    this.clock = deps.clock ?? Date.now;
    this.scheduler = deps.scheduler ?? defaultScheduler;
  }

  /** Register a coordinator-created request, refusing a live id collision. */
  private register(request: CorrelatedClipboardImageRequestMessage): boolean {
    if (request.requestId.length === 0 || this.pending.has(request.requestId)) {
      return false;
    }

    const expiresAt = this.clock() + CLIPBOARD_IMAGE_REQUEST_TTL_MS;
    const timer = this.scheduler.setTimeout(
      () => this.expire(request.requestId, expiresAt),
      CLIPBOARD_IMAGE_REQUEST_TTL_MS,
    );
    this.pending.set(request.requestId, {
      requestId: request.requestId,
      terminalId: request.tabId,
      operationKind: operationKindFor(request),
      expiresAt,
      timer,
    });
    return true;
  }

  /** Create, register, and immediately post a captured-image request. */
  postCapturedImage(
    request: Omit<PasteClipboardImageMessage, "requestId">,
    postMessage: (message: PasteClipboardImageMessage & { requestId: string }) => void,
  ): string | null {
    const message = { ...request, requestId: this.idFactory() };
    if (!this.register(message)) {
      return null;
    }
    postMessage(message);
    return message.requestId;
  }

  /** Create, register, and immediately post a macOS OS-clipboard preview request. */
  postOsClipboardPreview(
    request: Omit<RequestClipboardImagePreviewMessage, "requestId">,
    postMessage: (message: RequestClipboardImagePreviewMessage & { requestId: string }) => void,
  ): string | null {
    const message = { ...request, requestId: this.idFactory() };
    if (!this.register(message)) {
      return null;
    }
    postMessage(message);
    return message.requestId;
  }

  /** Create, register, and immediately post a Windows OS-clipboard paste request. */
  postOsClipboardPaste(
    request: Omit<PasteOsClipboardImageMessage, "requestId">,
    postMessage: (message: PasteOsClipboardImageMessage & { requestId: string }) => void,
  ): string | null {
    const message = { ...request, requestId: this.idFactory() };
    if (!this.register(message)) {
      return null;
    }
    postMessage(message);
    return message.requestId;
  }

  /**
   * Validate and consume one matching, still-live result. Consumption and timer
   * cleanup happen before callers can inspect modal state or perform an effect.
   */
  consume(result: unknown): ClipboardImageResultMessage | null {
    if (!isResult(result)) {
      return null;
    }
    const pending = this.pending.get(result.requestId);
    if (!pending || pending.terminalId !== result.tabId || pending.operationKind !== result.operationKind) {
      return null;
    }
    if (this.clock() >= pending.expiresAt) {
      this.clear(result.requestId, pending);
      return null;
    }

    this.clear(result.requestId, pending);
    return result;
  }

  dispose(): void {
    for (const pending of this.pending.values()) {
      this.scheduler.clearTimeout(pending.timer);
    }
    this.pending.clear();
  }

  private expire(requestId: string, expiresAt: number): void {
    const pending = this.pending.get(requestId);
    if (pending && pending.expiresAt === expiresAt) {
      this.pending.delete(requestId);
    }
  }

  private clear(requestId: string, pending: PendingClipboardImageRequest): void {
    this.scheduler.clearTimeout(pending.timer);
    this.pending.delete(requestId);
  }
}
