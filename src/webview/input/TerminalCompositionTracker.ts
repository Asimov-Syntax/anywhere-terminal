import { isXtermCaptureTarget } from "./TerminalCaptureOwnership";

export const TERMINAL_COMPOSITION_INACTIVITY_MS = 30_000;

export interface TerminalCompositionTrackerScheduler {
  setTimeout(callback: () => void, delay: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface TerminalCompositionTrackerOptions {
  scheduler?: TerminalCompositionTrackerScheduler;
}

const defaultScheduler: TerminalCompositionTrackerScheduler = {
  setTimeout: (callback, delay) => globalThis.setTimeout(callback, delay),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** Tracks xterm-owned composition and abandons stale application suppression. */
export class TerminalCompositionTracker {
  private readonly scheduler: TerminalCompositionTrackerScheduler;
  private currentOwner: EventTarget | null = null;
  private deadlineHandle: unknown | null = null;
  private generation = 0;
  private removeInstalledListeners: (() => void) | null = null;
  private disposed = false;

  constructor(options: TerminalCompositionTrackerOptions = {}) {
    this.scheduler = options.scheduler ?? defaultScheduler;
  }

  get active(): boolean {
    return this.currentOwner !== null;
  }

  get owner(): EventTarget | null {
    return this.currentOwner;
  }

  handleCompositionStart(source: EventTarget | null): void {
    if (this.disposed || !isXtermCaptureTarget(source)) {
      return;
    }
    this.currentOwner = source;
    this.armDeadline();
  }

  handleCompositionUpdate(source: EventTarget | null): void {
    if (this.disposed || source !== this.currentOwner) {
      return;
    }
    this.armDeadline();
  }

  handleCompositionEnd(source: EventTarget | null): void {
    if (this.disposed || source !== this.currentOwner) {
      return;
    }
    this.reset();
  }

  handleOwnerBlur(source: EventTarget | null): void {
    if (this.disposed || source !== this.currentOwner) {
      return;
    }
    this.reset();
  }

  handleVisibilityChange(hidden: boolean): void {
    if (this.disposed || !hidden || !this.active) {
      return;
    }
    this.reset();
  }

  reset(): void {
    if (this.disposed) {
      return;
    }
    this.currentOwner = null;
    this.invalidateDeadline();
  }

  install(documentRoot: Document): () => void {
    if (this.disposed) {
      return () => {};
    }
    if (this.removeInstalledListeners) {
      throw new Error("Terminal composition tracking is already installed");
    }

    const onCompositionStart = (event: CompositionEvent): void => this.handleCompositionStart(event.target);
    const onCompositionUpdate = (event: CompositionEvent): void => this.handleCompositionUpdate(event.target);
    const onCompositionEnd = (event: CompositionEvent): void => this.handleCompositionEnd(event.target);
    const onBlur = (event: FocusEvent): void => this.handleOwnerBlur(event.target);
    const onVisibilityChange = (): void => this.handleVisibilityChange(documentRoot.hidden);

    documentRoot.addEventListener("compositionstart", onCompositionStart);
    documentRoot.addEventListener("compositionupdate", onCompositionUpdate);
    documentRoot.addEventListener("compositionend", onCompositionEnd);
    documentRoot.addEventListener("blur", onBlur, true);
    documentRoot.addEventListener("visibilitychange", onVisibilityChange);

    this.removeInstalledListeners = () => {
      documentRoot.removeEventListener("compositionstart", onCompositionStart);
      documentRoot.removeEventListener("compositionupdate", onCompositionUpdate);
      documentRoot.removeEventListener("compositionend", onCompositionEnd);
      documentRoot.removeEventListener("blur", onBlur, true);
      documentRoot.removeEventListener("visibilitychange", onVisibilityChange);
    };

    return () => this.dispose();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.removeInstalledListeners?.();
    this.removeInstalledListeners = null;
    this.currentOwner = null;
    this.invalidateDeadline();
  }

  private armDeadline(): void {
    this.invalidateDeadline();
    const token = this.generation;
    this.deadlineHandle = this.scheduler.setTimeout(() => {
      if (this.disposed || token !== this.generation || !this.active) {
        return;
      }
      this.deadlineHandle = null;
      this.currentOwner = null;
      this.generation += 1;
    }, TERMINAL_COMPOSITION_INACTIVITY_MS);
  }

  private invalidateDeadline(): void {
    this.generation += 1;
    if (this.deadlineHandle !== null) {
      this.scheduler.clearTimeout(this.deadlineHandle);
      this.deadlineHandle = null;
    }
  }
}
