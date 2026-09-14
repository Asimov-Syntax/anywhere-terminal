import { randomUUID } from "node:crypto";
import type {
  ClipboardImageAdmissionResultMessage,
  ClipboardImageGrantMessage,
  ClipboardImageHostLeaseId,
  ClipboardImageOperationKind,
  ClipboardImageRevocationMessage,
  ClipboardImageSettlementDisposition,
  LeasedClipboardImageResultMessage,
} from "../types/messages";

export const CLIPBOARD_IMAGE_OPERATION_CAPACITY = 16;
export const CLIPBOARD_IMAGE_OPERATION_TIMEOUT_MS = 15_000;

export function isClipboardImageOperationKind(value: unknown): value is ClipboardImageOperationKind {
  return value === "webview-captured" || value === "os-clipboard-preview" || value === "os-clipboard-paste";
}

type Timer = unknown;

export interface ClipboardImageOperationScheduler {
  setTimeout(callback: () => void, delayMs: number): Timer;
  clearTimeout(timer: Timer): void;
}

export type ClipboardImageOperationState =
  | "admission-accepted"
  | "queued"
  | "granted"
  | "preparing"
  | "revoked-preparing"
  | "awaiting-settlement"
  | "revocation-pending"
  | "terminal";

export type ClipboardImageQueueMessage =
  | ClipboardImageAdmissionResultMessage
  | ClipboardImageGrantMessage
  | ClipboardImageRevocationMessage
  | LeasedClipboardImageResultMessage;

export interface ClipboardImageMessageTarget {
  postMessage(message: ClipboardImageQueueMessage): PromiseLike<boolean>;
}

export interface ClipboardImageOperationReference<TOrigin extends ClipboardImageMessageTarget> {
  requestId: string;
  hostLeaseId: ClipboardImageHostLeaseId;
  terminalId: string;
  operationKind: ClipboardImageOperationKind;
  origin: TOrigin;
  viewId: string;
}

export interface ClipboardImageOperationAdmission<TOrigin extends ClipboardImageMessageTarget, TTerminalAuthority> {
  requestId: string;
  terminalId: string;
  operationKind: ClipboardImageOperationKind;
  origin: TOrigin;
  viewId: string;
  terminalAuthority: TTerminalAuthority;
}

export type ClipboardImageAdmissionDecision =
  | { status: "accepted"; hostLeaseId: ClipboardImageHostLeaseId }
  | { status: "busy" };

export interface ClipboardImageOperationSettlement<TOrigin extends ClipboardImageMessageTarget>
  extends ClipboardImageOperationReference<TOrigin> {
  disposition: ClipboardImageSettlementDisposition;
}

export type ClipboardImagePreparedResult =
  | {
      operationKind: "webview-captured";
      outcome: "hit";
      trigger: string;
    }
  | {
      operationKind: "webview-captured";
      outcome: "miss";
    }
  | {
      operationKind: "os-clipboard-preview";
      outcome: "hit";
      mimeType: string;
      data: string;
    }
  | {
      operationKind: "os-clipboard-preview";
      outcome: "miss";
    }
  | {
      operationKind: "os-clipboard-paste";
      outcome: "hit";
      mimeType: string;
      data: string;
      trigger: string;
    }
  | {
      operationKind: "os-clipboard-paste";
      outcome: "miss";
    };

export type ClipboardImageTerminalOutcome =
  | "committed"
  | "commit-failed"
  | "authority-rejected"
  | "completed"
  | "dropped"
  | "delivery-failed"
  | "preparation-failed"
  | "expired"
  | "canceled"
  | "disposed";

export type ClipboardImageSettlementResult =
  | "ignored"
  | "committed"
  | "commit-failed"
  | "authority-rejected"
  | "completed"
  | "dropped";

export interface ClipboardImageOperationSnapshot {
  requestId: string;
  hostLeaseId: ClipboardImageHostLeaseId;
  terminalId: string;
  operationKind: ClipboardImageOperationKind;
  viewId: string;
  state: ClipboardImageOperationState;
}

export interface ClipboardImageTerminalEvent extends ClipboardImageOperationSnapshot {
  outcome: ClipboardImageTerminalOutcome;
  error?: unknown;
}

export interface ClipboardImageOperationQueueOptions<TTerminalAuthority> {
  createHostLeaseId?: () => ClipboardImageHostLeaseId;
  clock?: () => number;
  scheduler?: ClipboardImageOperationScheduler;
  isTerminalAuthorityCurrent: (authority: TTerminalAuthority) => boolean;
  writeTerminalTrigger: (authority: TTerminalAuthority, trigger: string) => boolean;
  onStateChange?: (snapshot: ClipboardImageOperationSnapshot) => void;
  onTerminal?: (event: ClipboardImageTerminalEvent) => void;
}

interface QueueEntry<TOrigin extends ClipboardImageMessageTarget, TTerminalAuthority>
  extends ClipboardImageOperationSnapshot {
  readonly token: symbol;
  readonly origin: TOrigin;
  readonly terminalAuthority: TTerminalAuthority;
  timer?: Timer;
  expiresAt?: number;
  prepareAbortController?: AbortController;
  revokedOutcome?: Extract<ClipboardImageTerminalOutcome, "expired" | "canceled" | "disposed" | "dropped">;
  preparedOutcome?: "hit" | "miss";
  trigger?: string;
}

const defaultScheduler: ClipboardImageOperationScheduler = {
  setTimeout: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    timer.unref?.();
    return timer;
  },
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/** Activation-owned bounded FIFO for clipboard-image operations. */
export class ClipboardImageOperationQueue<
  TOrigin extends ClipboardImageMessageTarget = ClipboardImageMessageTarget,
  TTerminalAuthority = unknown,
> {
  private readonly entries: QueueEntry<TOrigin, TTerminalAuthority>[] = [];
  private readonly createHostLeaseId: () => ClipboardImageHostLeaseId;
  private readonly clock: () => number;
  private readonly scheduler: ClipboardImageOperationScheduler;
  private leaseSequence = 0;
  private disposed = false;

  constructor(private readonly options: ClipboardImageOperationQueueOptions<TTerminalAuthority>) {
    this.createHostLeaseId = options.createHostLeaseId ?? randomUUID;
    this.clock = options.clock ?? Date.now;
    this.scheduler = options.scheduler ?? defaultScheduler;
  }

  get size(): number {
    return this.entries.length;
  }

  snapshots(): readonly ClipboardImageOperationSnapshot[] {
    return this.entries.map((entry) => this.snapshot(entry));
  }

  cancelOrigin(origin: TOrigin): void {
    for (const entry of [...this.entries]) {
      if (entry.origin === origin) {
        this.revokeOrFinish(entry, "canceled");
      }
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    for (const entry of [...this.entries]) {
      this.revokeOrFinish(entry, "disposed");
    }
  }

  admit(admission: ClipboardImageOperationAdmission<TOrigin, TTerminalAuthority>): ClipboardImageAdmissionDecision {
    if (this.disposed || this.entries.length >= CLIPBOARD_IMAGE_OPERATION_CAPACITY) {
      this.deliverBusy(admission);
      return { status: "busy" };
    }

    const entry: QueueEntry<TOrigin, TTerminalAuthority> = {
      ...admission,
      hostLeaseId: this.mintFreshLeaseId(),
      token: Symbol("clipboard-image-operation"),
      state: "admission-accepted",
    };
    this.entries.push(entry);
    this.transition(entry, "admission-accepted");

    this.deliver(
      entry,
      "admission-accepted",
      {
        type: "clipboardImageAdmissionResult",
        status: "accepted",
        requestId: entry.requestId,
        hostLeaseId: entry.hostLeaseId,
        tabId: entry.terminalId,
        operationKind: entry.operationKind,
      },
      () => {
        this.transition(entry, "queued");
        this.grantHead();
      },
    );

    return { status: "accepted", hostLeaseId: entry.hostLeaseId };
  }

  prepare(
    reference: ClipboardImageOperationReference<TOrigin>,
    start: (signal: AbortSignal) => ClipboardImagePreparedResult | PromiseLike<ClipboardImagePreparedResult>,
  ): boolean {
    const entry = this.matchActive(reference, "granted");
    if (!entry) {
      return false;
    }
    if (!this.authorityIsCurrent(entry)) {
      this.finish(entry, "authority-rejected");
      return false;
    }

    const abortController = new AbortController();
    entry.prepareAbortController = abortController;
    this.transition(entry, "preparing");

    let preparation: ClipboardImagePreparedResult | PromiseLike<ClipboardImagePreparedResult>;
    try {
      preparation = start(abortController.signal);
    } catch (error) {
      this.finishIfCurrent(entry.token, "preparing", "preparation-failed", error);
      return true;
    }

    Promise.resolve(preparation).then(
      (result) => this.preparationFinished(entry.token, result),
      (error: unknown) => this.preparationRejected(entry.token, error),
    );
    return true;
  }

  settle(settlement: ClipboardImageOperationSettlement<TOrigin>): ClipboardImageSettlementResult {
    const entry = this.matchActive(
      settlement,
      "granted",
      "preparing",
      "revoked-preparing",
      "awaiting-settlement",
      "revocation-pending",
    );
    if (!entry) {
      return "ignored";
    }
    if (entry.state === "revocation-pending") {
      this.finish(entry, entry.revokedOutcome ?? "expired");
      return "dropped";
    }
    if (entry.state === "preparing" || entry.state === "revoked-preparing") {
      if (settlement.disposition !== "drop") {
        return "ignored";
      }
      if (entry.state === "preparing") {
        this.revokeOrFinish(entry, "dropped");
      }
      return "dropped";
    }
    if (!this.dispositionIsValid(entry, settlement.disposition)) {
      return "ignored";
    }

    if (settlement.disposition !== "commit" && !this.authorityIsCurrent(entry)) {
      this.transition(entry, "terminal");
      try {
        this.emitTerminal(entry, "authority-rejected");
        return "authority-rejected";
      } finally {
        this.release(entry);
      }
    }

    this.transition(entry, "terminal");
    try {
      if (settlement.disposition === "drop") {
        this.emitTerminal(entry, "dropped");
        return "dropped";
      }
      if (settlement.disposition === "complete") {
        this.emitTerminal(entry, "completed");
        return "completed";
      }

      try {
        if (!this.options.writeTerminalTrigger(entry.terminalAuthority, entry.trigger as string)) {
          this.emitTerminal(entry, "authority-rejected");
          return "authority-rejected";
        }
        this.emitTerminal(entry, "committed");
        return "committed";
      } catch (error) {
        this.emitTerminal(entry, "commit-failed", error);
        return "commit-failed";
      }
    } finally {
      this.release(entry);
    }
  }

  private mintFreshLeaseId(): ClipboardImageHostLeaseId {
    this.leaseSequence += 1;
    return `${this.createHostLeaseId()}:${this.leaseSequence}`;
  }

  private grantHead(): void {
    if (this.disposed) {
      return;
    }
    const entry = this.entries[0];
    if (!entry || entry.state !== "queued" || this.expireIfDue(entry)) {
      return;
    }
    if (!this.authorityIsCurrent(entry)) {
      this.finish(entry, "authority-rejected");
      return;
    }

    this.transition(entry, "granted");
    this.deliver(entry, "granted", {
      type: "clipboardImageGrant",
      requestId: entry.requestId,
      hostLeaseId: entry.hostLeaseId,
      tabId: entry.terminalId,
      operationKind: entry.operationKind,
    });
  }

  private preparationFinished(token: symbol, result: ClipboardImagePreparedResult): void {
    const entry = this.findByToken(token);
    if (!entry) {
      return;
    }
    if (entry.state === "preparing") {
      this.expireIfDue(entry);
    }
    if (entry.state === "revoked-preparing") {
      this.finish(entry, entry.revokedOutcome ?? "canceled");
      return;
    }
    if (entry.state !== "preparing") {
      return;
    }
    if (
      result.operationKind !== entry.operationKind ||
      (result.outcome === "hit" && "trigger" in result && result.trigger.length === 0)
    ) {
      this.finish(entry, "preparation-failed");
      return;
    }
    if (!this.authorityIsCurrent(entry)) {
      this.finish(entry, "authority-rejected");
      return;
    }

    entry.preparedOutcome = result.outcome;
    entry.trigger = "trigger" in result ? result.trigger : undefined;
    const message = this.resultMessage(entry, result);
    this.transition(entry, "awaiting-settlement");
    this.deliver(entry, "awaiting-settlement", message);
  }

  private preparationRejected(token: symbol, error: unknown): void {
    const entry = this.findByToken(token);
    if (!entry) {
      return;
    }
    if (entry.state === "revoked-preparing") {
      this.finish(entry, entry.revokedOutcome ?? "canceled", error);
      return;
    }
    if (entry.state === "preparing") {
      this.finish(entry, "preparation-failed", error);
    }
  }

  private resultMessage(
    entry: QueueEntry<TOrigin, TTerminalAuthority>,
    result: ClipboardImagePreparedResult,
  ): LeasedClipboardImageResultMessage {
    const identity = {
      type: "clipboardImageResult" as const,
      requestId: entry.requestId,
      hostLeaseId: entry.hostLeaseId,
      tabId: entry.terminalId,
    };
    switch (result.operationKind) {
      case "webview-captured":
        return result.outcome === "hit"
          ? { ...identity, operationKind: result.operationKind, outcome: result.outcome, trigger: result.trigger }
          : { ...identity, operationKind: result.operationKind, outcome: result.outcome };
      case "os-clipboard-preview":
        return result.outcome === "hit"
          ? {
              ...identity,
              operationKind: result.operationKind,
              outcome: result.outcome,
              mimeType: result.mimeType,
              data: result.data,
            }
          : { ...identity, operationKind: result.operationKind, outcome: result.outcome };
      case "os-clipboard-paste":
        return result.outcome === "hit"
          ? {
              ...identity,
              operationKind: result.operationKind,
              outcome: result.outcome,
              mimeType: result.mimeType,
              data: result.data,
              trigger: result.trigger,
            }
          : { ...identity, operationKind: result.operationKind, outcome: result.outcome };
    }
  }

  private dispositionIsValid(
    entry: QueueEntry<TOrigin, TTerminalAuthority>,
    disposition: ClipboardImageSettlementDisposition,
  ): boolean {
    if (entry.state === "granted") {
      return disposition === "drop" || (entry.operationKind === "os-clipboard-preview" && disposition === "complete");
    }
    if (disposition === "drop") {
      return true;
    }
    if (disposition === "complete") {
      return entry.operationKind === "os-clipboard-preview";
    }
    return (
      entry.operationKind !== "os-clipboard-preview" && entry.preparedOutcome === "hit" && entry.trigger !== undefined
    );
  }

  private matchActive(
    reference: ClipboardImageOperationReference<TOrigin>,
    ...states: ClipboardImageOperationState[]
  ): QueueEntry<TOrigin, TTerminalAuthority> | undefined {
    const entry = this.entries[0];
    if (!entry) {
      return undefined;
    }
    this.expireIfDue(entry);
    return states.includes(entry.state) &&
      entry.hostLeaseId === reference.hostLeaseId &&
      entry.requestId === reference.requestId &&
      entry.origin === reference.origin &&
      entry.viewId === reference.viewId &&
      entry.terminalId === reference.terminalId &&
      entry.operationKind === reference.operationKind
      ? entry
      : undefined;
  }

  private authorityIsCurrent(entry: QueueEntry<TOrigin, TTerminalAuthority>): boolean {
    try {
      return this.options.isTerminalAuthorityCurrent(entry.terminalAuthority);
    } catch {
      return false;
    }
  }

  private deliver(
    entry: QueueEntry<TOrigin, TTerminalAuthority>,
    deliveredState: ClipboardImageOperationState,
    message: ClipboardImageQueueMessage,
    onDelivered: () => void = () => {},
  ): void {
    let delivery: PromiseLike<boolean>;
    try {
      delivery = entry.origin.postMessage(message);
    } catch (error) {
      this.finishIfCurrent(entry.token, deliveredState, "delivery-failed", error);
      return;
    }

    let observed = false;
    const observe = (delivered: boolean, error?: unknown): void => {
      if (observed) {
        return;
      }
      observed = true;
      const current = this.findByToken(entry.token);
      if (!current || current.state !== deliveredState || this.expireIfDue(current)) {
        return;
      }
      if (!delivered) {
        this.finish(current, "delivery-failed", error);
        return;
      }
      onDelivered();
    };

    try {
      delivery.then(
        (delivered) => observe(delivered),
        (error: unknown) => observe(false, error),
      );
    } catch (error) {
      observe(false, error);
    }
  }

  private finishIfCurrent(
    token: symbol,
    state: ClipboardImageOperationState,
    outcome: ClipboardImageTerminalOutcome,
    error?: unknown,
  ): void {
    const entry = this.findByToken(token);
    if (entry?.state === state) {
      this.finish(entry, outcome, error);
    }
  }

  private finish(
    entry: QueueEntry<TOrigin, TTerminalAuthority>,
    outcome: ClipboardImageTerminalOutcome,
    error?: unknown,
  ): void {
    this.transition(entry, "terminal");
    try {
      this.emitTerminal(entry, outcome, error);
    } finally {
      this.release(entry);
    }
  }

  private release(entry: QueueEntry<TOrigin, TTerminalAuthority>): void {
    const index = this.entries.indexOf(entry);
    if (index < 0) {
      return;
    }
    this.clearDeadline(entry);
    this.entries.splice(index, 1);
    if (index === 0) {
      this.grantHead();
    }
  }

  private transition(entry: QueueEntry<TOrigin, TTerminalAuthority>, state: ClipboardImageOperationState): void {
    this.clearDeadline(entry);
    entry.state = state;
    if (state !== "terminal" && state !== "revoked-preparing" && state !== "revocation-pending") {
      entry.expiresAt = this.clock() + CLIPBOARD_IMAGE_OPERATION_TIMEOUT_MS;
      const token = entry.token;
      entry.timer = this.scheduler.setTimeout(() => {
        const current = this.findByToken(token);
        if (current?.state === state) {
          this.revokeOrFinish(current, "expired");
        }
      }, CLIPBOARD_IMAGE_OPERATION_TIMEOUT_MS);
    }
    this.emitState(entry);
  }

  private clearDeadline(entry: QueueEntry<TOrigin, TTerminalAuthority>): void {
    if (entry.timer !== undefined) {
      this.scheduler.clearTimeout(entry.timer);
      entry.timer = undefined;
    }
    entry.expiresAt = undefined;
  }

  private expireIfDue(entry: QueueEntry<TOrigin, TTerminalAuthority>): boolean {
    if (entry.expiresAt === undefined || this.clock() < entry.expiresAt) {
      return false;
    }
    this.revokeOrFinish(entry, "expired");
    return true;
  }

  private revokeOrFinish(
    entry: QueueEntry<TOrigin, TTerminalAuthority>,
    outcome: Extract<ClipboardImageTerminalOutcome, "expired" | "canceled" | "disposed" | "dropped">,
  ): void {
    if (entry.state === "terminal" || entry.state === "revoked-preparing") {
      return;
    }
    if (entry.state === "revocation-pending") {
      if (outcome !== "expired") {
        this.finish(entry, outcome);
      }
      return;
    }
    if (entry.state === "preparing") {
      entry.revokedOutcome = outcome;
      this.transition(entry, "revoked-preparing");
      if (outcome === "expired") {
        this.deliverRevocation(entry);
      }
      try {
        entry.prepareAbortController?.abort();
      } catch {
        // The preparation Promise remains the physical lease owner until it settles.
      }
      return;
    }
    if (outcome === "expired" && (entry.state === "granted" || entry.state === "awaiting-settlement")) {
      entry.revokedOutcome = outcome;
      this.transition(entry, "revocation-pending");
      this.deliverRevocation(entry);
      return;
    }
    if (outcome === "expired" && entry.state === "queued") {
      this.deliverRevocation(entry);
    }
    this.finish(entry, outcome);
  }

  private deliverRevocation(entry: QueueEntry<TOrigin, TTerminalAuthority>): void {
    try {
      const delivery = entry.origin.postMessage({
        type: "clipboardImageRevocation",
        requestId: entry.requestId,
        hostLeaseId: entry.hostLeaseId,
        tabId: entry.terminalId,
        operationKind: entry.operationKind,
      });
      try {
        delivery.then(undefined, () => {});
      } catch {
        // Origin cancellation is the only safe release after an undelivered revocation.
      }
    } catch {
      // Origin cancellation is the only safe release after an undelivered revocation.
    }
  }

  private deliverBusy(admission: ClipboardImageOperationAdmission<TOrigin, TTerminalAuthority>): void {
    try {
      const delivery = admission.origin.postMessage({
        type: "clipboardImageAdmissionResult",
        status: "busy",
        requestId: admission.requestId,
        tabId: admission.terminalId,
        operationKind: admission.operationKind,
      });
      try {
        delivery.then(undefined, () => {});
      } catch {
        // The webview's provisional admission deadline clears an undelivered busy result.
      }
    } catch {
      // The webview's provisional admission deadline clears an undelivered busy result.
    }
  }

  private emitState(entry: QueueEntry<TOrigin, TTerminalAuthority>): void {
    this.options.onStateChange?.(this.snapshot(entry));
  }

  private emitTerminal(
    entry: QueueEntry<TOrigin, TTerminalAuthority>,
    outcome: ClipboardImageTerminalOutcome,
    error?: unknown,
  ): void {
    this.options.onTerminal?.({ ...this.snapshot(entry), outcome, error });
  }

  private snapshot(entry: QueueEntry<TOrigin, TTerminalAuthority>): ClipboardImageOperationSnapshot {
    return {
      requestId: entry.requestId,
      hostLeaseId: entry.hostLeaseId,
      terminalId: entry.terminalId,
      operationKind: entry.operationKind,
      viewId: entry.viewId,
      state: entry.state,
    };
  }

  private findByToken(token: symbol): QueueEntry<TOrigin, TTerminalAuthority> | undefined {
    return this.entries.find((entry) => entry.token === token);
  }
}
