// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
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

function compositionSources(): {
  root: HTMLElement;
  ownerA: HTMLTextAreaElement;
  ownerB: HTMLTextAreaElement;
  external: HTMLInputElement;
} {
  const root = document.createElement("div");
  root.className = "xterm";
  const ownerA = document.createElement("textarea");
  const ownerB = document.createElement("textarea");
  root.append(ownerA, ownerB);
  const external = document.createElement("input");
  document.body.append(root, external);
  return { root, ownerA, ownerB, external };
}

function trackerHarness(): {
  tracker: TerminalCompositionTracker;
  scheduler: RetainedScheduler;
  ownerA: HTMLTextAreaElement;
  ownerB: HTMLTextAreaElement;
  external: HTMLInputElement;
} {
  const scheduler = new RetainedScheduler();
  const tracker = new TerminalCompositionTracker({ scheduler });
  const { ownerA, ownerB, external } = compositionSources();
  disposals.push(() => tracker.dispose());
  return { tracker, scheduler, ownerA, ownerB, external };
}

afterEach(() => {
  for (const dispose of disposals.splice(0)) {
    dispose();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("TerminalCompositionTracker ownership", () => {
  it("accepts xterm starts and correlates lifecycle by exact initiating element", () => {
    const { tracker, scheduler, ownerA, ownerB, external } = trackerHarness();

    tracker.handleCompositionStart(external);
    expect(tracker.active).toBe(false);
    expect(scheduler.scheduled).toHaveLength(0);

    tracker.handleCompositionStart(ownerA);
    const ownerADeadline = scheduler.latest();
    expect(tracker.active).toBe(true);
    expect(tracker.owner).toBe(ownerA);
    expect(ownerADeadline.delay).toBe(30_000);

    tracker.handleCompositionUpdate(ownerB);
    tracker.handleCompositionEnd(ownerB);
    tracker.handleOwnerBlur(ownerB);
    expect(tracker.owner).toBe(ownerA);
    expect(scheduler.scheduled).toHaveLength(1);

    tracker.handleCompositionStart(ownerB);
    expect(ownerADeadline.cleared).toBe(true);
    expect(tracker.owner).toBe(ownerB);
    expect(scheduler.scheduled).toHaveLength(2);

    tracker.handleCompositionEnd(ownerB);
    expect(tracker.active).toBe(false);
    tracker.handleCompositionEnd(ownerB);
    expect(tracker.active).toBe(false);
    expect(scheduler.scheduled).toHaveLength(2);
  });

  it("refreshes matching updates and ignores visible document transitions", () => {
    const { tracker, scheduler, ownerA } = trackerHarness();

    tracker.handleCompositionStart(ownerA);
    const startDeadline = scheduler.latest();
    tracker.handleCompositionUpdate(ownerA);
    const updateDeadline = scheduler.latest();

    expect(startDeadline.cleared).toBe(true);
    expect(updateDeadline.delay).toBe(TERMINAL_COMPOSITION_INACTIVITY_MS);
    expect(tracker.owner).toBe(ownerA);

    tracker.handleVisibilityChange(false);
    expect(tracker.owner).toBe(ownerA);
    expect(updateDeadline.cleared).toBe(false);

    tracker.handleVisibilityChange(true);
    expect(tracker.active).toBe(false);
    expect(updateDeadline.cleared).toBe(true);
  });
});

describe("TerminalCompositionTracker application generations", () => {
  it.each([
    [
      "same-owner start",
      (tracker: TerminalCompositionTracker, ownerA: Element) => tracker.handleCompositionStart(ownerA),
    ],
    [
      "matching update",
      (tracker: TerminalCompositionTracker, ownerA: Element) => tracker.handleCompositionUpdate(ownerA),
    ],
  ])("rejects a callback retired by %s", (_name, retire) => {
    const { tracker, scheduler, ownerA } = trackerHarness();
    tracker.handleCompositionStart(ownerA);
    const retired = scheduler.latest();

    retire(tracker, ownerA);
    const successorDeadline = scheduler.latest();
    retired.callback();

    expect(tracker.owner).toBe(ownerA);
    expect(successorDeadline.cleared).toBe(false);
  });

  it("rejects a callback retired by owner replacement", () => {
    const { tracker, scheduler, ownerA, ownerB } = trackerHarness();
    tracker.handleCompositionStart(ownerA);
    const retired = scheduler.latest();

    tracker.handleCompositionStart(ownerB);
    retired.callback();

    expect(tracker.owner).toBe(ownerB);
    expect(scheduler.latest().cleared).toBe(false);
  });

  it.each([
    ["composition end", (tracker: TerminalCompositionTracker, ownerA: Element) => tracker.handleCompositionEnd(ownerA)],
    ["owner blur", (tracker: TerminalCompositionTracker, ownerA: Element) => tracker.handleOwnerBlur(ownerA)],
    ["hidden document", (tracker: TerminalCompositionTracker) => tracker.handleVisibilityChange(true)],
  ])("protects a successor after %s recovery", (_name, recover) => {
    const { tracker, scheduler, ownerA, ownerB } = trackerHarness();
    tracker.handleCompositionStart(ownerA);
    const retired = scheduler.latest();

    recover(tracker, ownerA);
    tracker.handleCompositionStart(ownerB);
    retired.callback();

    expect(tracker.owner).toBe(ownerB);
    expect(scheduler.latest().cleared).toBe(false);
  });

  it("protects a successor after inactivity recovery", () => {
    const { tracker, scheduler, ownerA, ownerB } = trackerHarness();
    tracker.handleCompositionStart(ownerA);
    const recovered = scheduler.latest();

    recovered.callback();
    expect(tracker.active).toBe(false);
    tracker.handleCompositionStart(ownerB);
    recovered.callback();

    expect(tracker.owner).toBe(ownerB);
    expect(scheduler.latest().cleared).toBe(false);
  });

  it("invalidates retained work and becomes terminally inert on disposal", () => {
    const { tracker, scheduler, ownerA, ownerB } = trackerHarness();
    tracker.handleCompositionStart(ownerA);
    const retired = scheduler.latest();

    tracker.dispose();
    retired.callback();
    tracker.handleCompositionStart(ownerB);
    tracker.handleCompositionUpdate(ownerB);
    tracker.handleCompositionEnd(ownerB);
    tracker.handleOwnerBlur(ownerB);
    tracker.handleVisibilityChange(true);

    expect(retired.cleared).toBe(true);
    expect(tracker.active).toBe(false);
    expect(tracker.owner).toBeNull();
    expect(scheduler.scheduled).toHaveLength(1);
  });
});

describe("TerminalCompositionTracker production lifecycle installer", () => {
  it("removes every installed listener with the same callback and capture identity", () => {
    const { tracker } = trackerHarness();
    const addListener = vi.spyOn(document, "addEventListener");
    const removeListener = vi.spyOn(document, "removeEventListener");
    const lifecycleTypes = ["compositionstart", "compositionupdate", "compositionend", "blur", "visibilitychange"];

    const dispose = tracker.install(document);
    const registrations = addListener.mock.calls.filter(([type]) => lifecycleTypes.includes(type));
    expect(registrations.map(([type]) => type)).toEqual(lifecycleTypes);

    dispose();
    const removals = removeListener.mock.calls.filter(([type]) => lifecycleTypes.includes(type));
    expect(removals).toHaveLength(lifecycleTypes.length);
    for (const registration of registrations) {
      const removal = removals.find(([type]) => type === registration[0]);
      expect(removal?.[1]).toBe(registration[1]);
      expect(removal?.[2]).toBe(registration[2]);
    }
  });

  it("installs matching composition, capture blur, visibility, and disposal behavior", () => {
    const { tracker, scheduler, ownerA, ownerB, external } = trackerHarness();
    const dispose = tracker.install(document);
    disposals.push(dispose);

    external.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    expect(tracker.active).toBe(false);

    ownerA.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    expect(tracker.owner).toBe(ownerA);
    const startDeadline = scheduler.latest();

    ownerA.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true }));
    expect(startDeadline.cleared).toBe(true);
    expect(tracker.owner).toBe(ownerA);

    ownerB.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    ownerB.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
    expect(tracker.owner).toBe(ownerA);

    ownerA.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
    expect(tracker.active).toBe(false);

    ownerA.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(tracker.owner).toBe(ownerA);

    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(tracker.active).toBe(false);

    ownerA.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    const disposedDeadline = scheduler.latest();
    dispose();
    ownerB.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    disposedDeadline.callback();

    expect(disposedDeadline.cleared).toBe(true);
    expect(tracker.active).toBe(false);
    expect(tracker.owner).toBeNull();
  });
});
