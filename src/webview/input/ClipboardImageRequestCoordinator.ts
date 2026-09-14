import { MAX_PASTE_IMAGE_BYTES } from "../../shared/imagePasteTrigger";
import type {
  ClipboardImageAdmissionMessage,
  ClipboardImageAdmissionResultMessage,
  ClipboardImageGrantMessage,
  ClipboardImageHostLeaseId,
  ClipboardImageOperationKind,
  ClipboardImageSettlementDisposition,
  ClipboardImageSettlementMessage,
  LeasedClipboardImageResultMessage,
} from "../../types/messages";

export const CLIPBOARD_IMAGE_REQUEST_TTL_MS = 15_000;

type Timer = unknown;

type ClipboardImageClientMessage =
  | ClipboardImageAdmissionMessage
  | ClipboardImageSettlementMessage
  | {
      type: "pasteClipboardImage";
      requestId: string;
      hostLeaseId: ClipboardImageHostLeaseId;
      tabId: string;
      mimeType: string;
      data: string;
    }
  | {
      type: "requestClipboardImagePreview";
      requestId: string;
      hostLeaseId: ClipboardImageHostLeaseId;
      tabId: string;
    }
  | {
      type: "pasteOsClipboardImage";
      requestId: string;
      hostLeaseId: ClipboardImageHostLeaseId;
      tabId: string;
    };

type ClipboardImagePreparation =
  | { type: "pasteClipboardImage"; mimeType: string; data: string }
  | { type: "requestClipboardImagePreview" }
  | { type: "pasteOsClipboardImage" };

export interface ClipboardImageRequestScheduler {
  setTimeout(callback: () => void, delayMs: number): Timer;
  clearTimeout(timer: Timer): void;
}

export interface ClipboardImageGrantContext {
  readonly requestId: string;
  readonly hostLeaseId: ClipboardImageHostLeaseId;
  readonly tabId: string;
  readonly operationKind: ClipboardImageOperationKind;
  isCurrent(): boolean;
  postPreparation(preparation: ClipboardImagePreparation): boolean;
  settle(disposition: ClipboardImageSettlementDisposition): boolean;
}

export interface ClipboardImageRequestCoordinatorDeps {
  idFactory?: () => string;
  clock?: () => number;
  scheduler?: ClipboardImageRequestScheduler;
}

type ClipboardImageClientState =
  | "provisional"
  | "abandoned-provisional"
  | "admitted"
  | "granted"
  | "preparing"
  | "result-received";

interface PendingClipboardImageRequest {
  readonly token: symbol;
  readonly requestId: string;
  readonly terminalId: string;
  readonly operationKind: ClipboardImageOperationKind;
  readonly postMessage: (message: ClipboardImageClientMessage) => void;
  onGrant: (context: ClipboardImageGrantContext) => void | Promise<void>;
  readonly onAbandoned?: () => void;
  state: ClipboardImageClientState;
  hostLeaseId?: ClipboardImageHostLeaseId;
  consumedResult?: LeasedClipboardImageResultMessage;
  abandonmentNotified?: boolean;
  expiresAt: number;
  timer: Timer;
}

const defaultScheduler: ClipboardImageRequestScheduler = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

function operationKindMatchesPreparation(
  operationKind: ClipboardImageOperationKind,
  preparation: ClipboardImagePreparation,
): boolean {
  return (
    (operationKind === "webview-captured" && preparation.type === "pasteClipboardImage") ||
    (operationKind === "os-clipboard-preview" && preparation.type === "requestClipboardImagePreview") ||
    (operationKind === "os-clipboard-paste" && preparation.type === "pasteOsClipboardImage")
  );
}

function isValidBase64Image(data: unknown): data is string {
  if (typeof data !== "string" || data.length === 0 || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    return false;
  }
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  const decodedLength = (data.length / 4) * 3 - padding;
  if (decodedLength <= 0 || decodedLength > MAX_PASTE_IMAGE_BYTES) {
    return false;
  }
  try {
    return atob(data).length === decodedLength;
  } catch {
    return false;
  }
}

/** Webview-scoped owner for admission, deferred preparation, results, and settlement. */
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

  request(
    operationKind: ClipboardImageOperationKind,
    terminalId: string,
    postMessage: (message: ClipboardImageClientMessage) => void,
    onGrant: (context: ClipboardImageGrantContext) => void | Promise<void>,
    onAbandoned?: () => void,
  ): string | null {
    if (!terminalId || this.hasProvisional()) {
      return null;
    }
    const requestId = this.idFactory();
    if (!requestId || this.pending.has(requestId)) {
      return null;
    }

    const entry = this.createEntry(requestId, terminalId, operationKind, postMessage, onGrant, onAbandoned);
    this.pending.set(requestId, entry);
    try {
      postMessage({ type: "clipboardImageAdmission", requestId, tabId: terminalId, operationKind });
    } catch {
      this.clear(entry);
      return null;
    }
    return requestId;
  }

  /** Transitional convenience wrapper; production callers retain raw work and use request(). */
  postCapturedImage(
    request: { type: "pasteClipboardImage"; tabId: string; mimeType: string; data: string },
    postMessage: (message: ClipboardImageClientMessage) => void,
  ): string | null {
    return this.request("webview-captured", request.tabId, postMessage, (grant) => {
      grant.postPreparation({ type: request.type, mimeType: request.mimeType, data: request.data });
    });
  }

  /** Transitional convenience wrapper; removed with the legacy protocol seam. */
  postOsClipboardPreview(
    request: { type: "requestClipboardImagePreview"; tabId: string },
    postMessage: (message: ClipboardImageClientMessage) => void,
  ): string | null {
    return this.request("os-clipboard-preview", request.tabId, postMessage, (grant) => {
      grant.postPreparation({ type: request.type });
    });
  }

  /** Transitional convenience wrapper; removed with the legacy protocol seam. */
  postOsClipboardPaste(
    request: { type: "pasteOsClipboardImage"; tabId: string },
    postMessage: (message: ClipboardImageClientMessage) => void,
  ): string | null {
    return this.request("os-clipboard-paste", request.tabId, postMessage, (grant) => {
      grant.postPreparation({ type: request.type });
    });
  }

  handleAdmissionResult(message: ClipboardImageAdmissionResultMessage): void {
    const entry = this.pending.get(message.requestId);
    if (
      !entry ||
      (entry.state !== "provisional" && entry.state !== "abandoned-provisional") ||
      entry.terminalId !== message.tabId ||
      entry.operationKind !== message.operationKind ||
      this.expireIfDue(entry)
    ) {
      return;
    }
    if (message.status === "busy") {
      this.clear(entry);
      return;
    }
    if (!message.hostLeaseId) {
      return;
    }

    entry.hostLeaseId = message.hostLeaseId;
    if (entry.state === "abandoned-provisional") {
      this.postSettlement(entry, "drop");
      return;
    }
    this.transition(entry, "admitted");
  }

  handleGrant(message: ClipboardImageGrantMessage): void {
    const entry = this.pending.get(message.requestId);
    if (
      !entry ||
      entry.state !== "admitted" ||
      entry.hostLeaseId !== message.hostLeaseId ||
      entry.terminalId !== message.tabId ||
      entry.operationKind !== message.operationKind ||
      this.expireIfDue(entry)
    ) {
      return;
    }

    this.transition(entry, "granted");
    const context = this.grantContext(entry);
    try {
      Promise.resolve(entry.onGrant(context)).catch(() => context.settle("drop"));
    } catch {
      context.settle("drop");
    }
  }

  /** Mark deferred local work obsolete; admitted work settles drop when possible. */
  abandon(requestId: string): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) {
      return false;
    }
    entry.onGrant = () => {};
    if (entry.state === "provisional") {
      this.transition(entry, "abandoned-provisional");
      return true;
    }
    if (entry.state === "admitted" || entry.state === "granted") {
      return this.postSettlement(entry, "drop");
    }
    return false;
  }

  consume(result: unknown): LeasedClipboardImageResultMessage | null {
    if (!this.isLeasedResult(result)) {
      return null;
    }
    const entry = this.pending.get(result.requestId);
    if (
      !entry ||
      entry.state !== "preparing" ||
      entry.hostLeaseId !== result.hostLeaseId ||
      entry.terminalId !== result.tabId ||
      entry.operationKind !== result.operationKind ||
      this.expireIfDue(entry)
    ) {
      return null;
    }
    entry.consumedResult = result;
    this.transition(entry, "result-received");
    return result;
  }

  settleResult(result: LeasedClipboardImageResultMessage, disposition: ClipboardImageSettlementDisposition): boolean {
    const entry = this.pending.get(result.requestId);
    return !!entry &&
      entry.state === "result-received" &&
      entry.hostLeaseId === result.hostLeaseId &&
      entry.consumedResult === result &&
      this.resultDispositionIsValid(result, disposition)
      ? this.postSettlement(entry, disposition)
      : false;
  }

  dispose(): void {
    for (const entry of [...this.pending.values()]) {
      if (
        entry.hostLeaseId &&
        (entry.state === "admitted" || entry.state === "granted" || entry.state === "result-received")
      ) {
        this.postSettlement(entry, "drop");
      } else {
        this.clear(entry);
      }
    }
  }

  private createEntry(
    requestId: string,
    terminalId: string,
    operationKind: ClipboardImageOperationKind,
    postMessage: (message: ClipboardImageClientMessage) => void,
    onGrant: (context: ClipboardImageGrantContext) => void | Promise<void>,
    onAbandoned?: () => void,
  ): PendingClipboardImageRequest {
    const entry = {
      token: Symbol("clipboard-image-request"),
      requestId,
      terminalId,
      operationKind,
      postMessage,
      onGrant,
      onAbandoned,
      state: "provisional" as const,
      expiresAt: 0,
      timer: undefined as Timer,
    };
    this.armDeadline(entry);
    return entry;
  }

  private grantContext(entry: PendingClipboardImageRequest): ClipboardImageGrantContext {
    const token = entry.token;
    const hostLeaseId = entry.hostLeaseId as ClipboardImageHostLeaseId;
    return {
      requestId: entry.requestId,
      hostLeaseId,
      tabId: entry.terminalId,
      operationKind: entry.operationKind,
      isCurrent: () => this.current(token, "granted") !== undefined,
      postPreparation: (preparation) => {
        const current = this.current(token, "granted");
        if (!current || !operationKindMatchesPreparation(current.operationKind, preparation)) {
          return false;
        }
        this.transition(current, "preparing");
        try {
          current.postMessage({
            ...preparation,
            requestId: current.requestId,
            hostLeaseId,
            tabId: current.terminalId,
          } as ClipboardImageClientMessage);
          return true;
        } catch {
          this.clear(current);
          return false;
        }
      },
      settle: (disposition) => {
        const current = this.current(token, "granted");
        if (!current || disposition === "commit") {
          return false;
        }
        if (disposition === "complete" && current.operationKind !== "os-clipboard-preview") {
          return false;
        }
        return this.postSettlement(current, disposition);
      },
    };
  }

  private resultDispositionIsValid(
    result: LeasedClipboardImageResultMessage,
    disposition: ClipboardImageSettlementDisposition,
  ): boolean {
    if (disposition === "drop") {
      return true;
    }
    if (result.operationKind === "os-clipboard-preview") {
      return disposition === "complete";
    }
    return disposition === "commit" && result.outcome === "hit";
  }

  private postSettlement(
    entry: PendingClipboardImageRequest,
    disposition: ClipboardImageSettlementDisposition,
  ): boolean {
    if (!entry.hostLeaseId) {
      return false;
    }
    try {
      entry.postMessage({
        type: "clipboardImageSettlement",
        requestId: entry.requestId,
        hostLeaseId: entry.hostLeaseId,
        tabId: entry.terminalId,
        operationKind: entry.operationKind,
        disposition,
      });
    } finally {
      this.clear(entry);
    }
    return true;
  }

  private transition(entry: PendingClipboardImageRequest, state: ClipboardImageClientState): void {
    entry.state = state;
    this.armDeadline(entry);
  }

  private armDeadline(entry: PendingClipboardImageRequest): void {
    if (entry.timer !== undefined) {
      this.scheduler.clearTimeout(entry.timer);
    }
    entry.expiresAt = this.clock() + CLIPBOARD_IMAGE_REQUEST_TTL_MS;
    const token = entry.token;
    const expiresAt = entry.expiresAt;
    entry.timer = this.scheduler.setTimeout(() => {
      const current = this.pending.get(entry.requestId);
      if (current?.token !== token || current.expiresAt !== expiresAt) {
        return;
      }
      this.notifyAbandoned(current);
      if (
        current.hostLeaseId &&
        (current.state === "admitted" || current.state === "granted" || current.state === "result-received")
      ) {
        this.postSettlement(current, "drop");
      } else {
        this.clear(current);
      }
    }, CLIPBOARD_IMAGE_REQUEST_TTL_MS);
  }

  private expireIfDue(entry: PendingClipboardImageRequest): boolean {
    if (this.clock() < entry.expiresAt) {
      return false;
    }
    this.notifyAbandoned(entry);
    if (
      entry.hostLeaseId &&
      (entry.state === "admitted" || entry.state === "granted" || entry.state === "result-received")
    ) {
      this.postSettlement(entry, "drop");
    } else {
      this.clear(entry);
    }
    return true;
  }

  private current(token: symbol, state: ClipboardImageClientState): PendingClipboardImageRequest | undefined {
    for (const entry of this.pending.values()) {
      if (entry.token === token && entry.state === state && !this.expireIfDue(entry)) {
        return entry;
      }
    }
    return undefined;
  }

  private hasProvisional(): boolean {
    for (const entry of this.pending.values()) {
      if (entry.state === "provisional") {
        return true;
      }
    }
    return false;
  }

  private notifyAbandoned(entry: PendingClipboardImageRequest): void {
    if (entry.abandonmentNotified) {
      return;
    }
    entry.abandonmentNotified = true;
    try {
      entry.onAbandoned?.();
    } catch {
      // Expiry still retires the request when observer cleanup throws.
    }
  }

  private clear(entry: PendingClipboardImageRequest): void {
    if (this.pending.get(entry.requestId)?.token !== entry.token) {
      return;
    }
    this.scheduler.clearTimeout(entry.timer);
    this.pending.delete(entry.requestId);
  }

  private isLeasedResult(value: unknown): value is LeasedClipboardImageResultMessage {
    if (!value || typeof value !== "object") {
      return false;
    }
    const result = value as Record<string, unknown>;
    if (
      result.type !== "clipboardImageResult" ||
      typeof result.requestId !== "string" ||
      result.requestId.length === 0 ||
      typeof result.hostLeaseId !== "string" ||
      result.hostLeaseId.length === 0 ||
      typeof result.tabId !== "string" ||
      result.tabId.length === 0 ||
      (result.outcome !== "hit" && result.outcome !== "miss")
    ) {
      return false;
    }
    if (result.operationKind === "webview-captured") {
      return result.outcome === "miss" || (typeof result.trigger === "string" && result.trigger.length > 0);
    }
    if (result.operationKind === "os-clipboard-preview") {
      return (
        result.outcome === "miss" ||
        (typeof result.mimeType === "string" && result.mimeType.length > 0 && isValidBase64Image(result.data))
      );
    }
    if (result.operationKind === "os-clipboard-paste") {
      return (
        result.outcome === "miss" ||
        (typeof result.mimeType === "string" &&
          result.mimeType.length > 0 &&
          isValidBase64Image(result.data) &&
          typeof result.trigger === "string" &&
          result.trigger.length > 0)
      );
    }
    return false;
  }
}
