import { describe, expect, it, vi } from "vitest";
import type { ClipboardImageOperationKind, ClipboardImageSettlementDisposition } from "../types/messages";
import {
  type ClipboardImageMessageTarget,
  ClipboardImageOperationQueue,
  type ClipboardImageOperationReference,
  type ClipboardImagePreparedResult,
  type ClipboardImageQueueMessage,
  type ClipboardImageTerminalEvent,
} from "./ClipboardImageOperationQueue";

interface Authority {
  id: string;
  current: boolean;
}

interface TestOrigin extends ClipboardImageMessageTarget {
  readonly name: string;
  readonly messages: ClipboardImageQueueMessage[];
}

type DeliveryStage = "admission" | "grant" | "result";
type DeliveryFailure = "throw" | "false" | "reject" | "never";

const messageStage = (message: ClipboardImageQueueMessage): DeliveryStage => {
  switch (message.type) {
    case "clipboardImageAdmissionResult":
      return "admission";
    case "clipboardImageGrant":
      return "grant";
    case "clipboardImageResult":
      return "result";
  }
};

const flush = async (): Promise<void> => {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve();
  }
};

const makeOrigin = (
  name: string,
  deliver: (message: ClipboardImageQueueMessage) => PromiseLike<boolean> = () => Promise.resolve(true),
): TestOrigin => {
  const messages: ClipboardImageQueueMessage[] = [];
  return {
    name,
    messages,
    postMessage: vi.fn((message: ClipboardImageQueueMessage) => {
      messages.push(message);
      return deliver(message);
    }),
  };
};

const reference = (
  origin: TestOrigin,
  hostLeaseId: string,
  overrides: Partial<ClipboardImageOperationReference<TestOrigin>> = {},
): ClipboardImageOperationReference<TestOrigin> => ({
  requestId: "request-a",
  hostLeaseId,
  terminalId: "terminal-a",
  operationKind: "webview-captured",
  origin,
  viewId: "view-a",
  ...overrides,
});

const capturedHit = (trigger = "\x16"): ClipboardImagePreparedResult => ({
  operationKind: "webview-captured",
  outcome: "hit",
  trigger,
});

const makeHarness = (
  origin: TestOrigin,
  overrides: {
    writeTerminalTrigger?: (authority: Authority, trigger: string) => boolean;
    onTerminal?: (event: ClipboardImageTerminalEvent) => void;
    createHostLeaseId?: () => string;
  } = {},
) => {
  let leaseNumber = 0;
  const writeTerminalTrigger = vi.fn(overrides.writeTerminalTrigger ?? (() => true));
  const terminalEvents: ClipboardImageTerminalEvent[] = [];
  const queue = new ClipboardImageOperationQueue<TestOrigin, Authority>({
    createHostLeaseId: overrides.createHostLeaseId ?? (() => `host-lease-${++leaseNumber}`),
    isTerminalAuthorityCurrent: (authority) => authority.current,
    writeTerminalTrigger,
    onTerminal: (event) => {
      terminalEvents.push(event);
      overrides.onTerminal?.(event);
    },
  });
  const authority: Authority = { id: "authority-a", current: true };
  const admit = (
    requestId = "request-a",
    admissionOrigin = origin,
    operationKind: ClipboardImageOperationKind = "webview-captured",
    terminalAuthority = authority,
  ) =>
    queue.admit({
      requestId,
      terminalId: "terminal-a",
      operationKind,
      origin: admissionOrigin,
      viewId: "view-a",
      terminalAuthority,
    });
  return { queue, authority, admit, writeTerminalTrigger, terminalEvents };
};

const failureDelivery = (failure: DeliveryFailure): PromiseLike<boolean> => {
  switch (failure) {
    case "throw":
      throw new Error("synchronous delivery failure");
    case "false":
      return Promise.resolve(false);
    case "reject":
      return Promise.reject(new Error("rejected delivery"));
    case "never":
      return new Promise<boolean>(() => {});
  }
};

describe("ClipboardImageOperationQueue delivery ownership", () => {
  it.each([
    ["admission", "throw"],
    ["admission", "false"],
    ["admission", "reject"],
    ["admission", "never"],
    ["grant", "throw"],
    ["grant", "false"],
    ["grant", "reject"],
    ["grant", "never"],
    ["result", "throw"],
    ["result", "false"],
    ["result", "reject"],
    ["result", "never"],
  ] satisfies readonly (readonly [
    DeliveryStage,
    DeliveryFailure,
  ])[])("handles %s delivery %s without awaiting its Thenable", async (stage, failure) => {
    const origin = makeOrigin("origin-a", (message) => {
      if (message.requestId === "request-a" && messageStage(message) === stage) {
        return failureDelivery(failure);
      }
      return Promise.resolve(true);
    });
    const { queue, admit } = makeHarness(origin);
    const firstLease = admit();
    await flush();

    if (stage === "result" && failure !== "never") {
      const accepted = queue.prepare(reference(origin, firstLease), () => capturedHit());
      expect(accepted).toBe(true);
      await flush();
    } else if (stage === "result") {
      expect(queue.prepare(reference(origin, firstLease), () => capturedHit())).toBe(true);
      await flush();
    }

    if (failure === "never") {
      const expectedState = {
        admission: "admission-accepted",
        grant: "granted",
        result: "awaiting-settlement",
      } as const;
      expect(queue.snapshots()).toMatchObject([{ hostLeaseId: firstLease, state: expectedState[stage] }]);
      admit("request-b");
      await flush();
      expect(queue.snapshots()).toMatchObject([
        { requestId: "request-a", state: expectedState[stage] },
        { requestId: "request-b", state: "queued" },
      ]);
      expect(origin.messages.filter((message) => message.type === "clipboardImageGrant")).toHaveLength(
        stage === "admission" ? 0 : 1,
      );
      return;
    }

    expect(queue.size).toBe(0);
    admit("request-b");
    await flush();
    expect(queue.snapshots()).toMatchObject([{ requestId: "request-b", state: "granted" }]);
  });

  it("installs grant state before an early prepare and ignores the later grant callback", async () => {
    let resolveGrant!: (delivered: boolean) => void;
    const grantDelivery = new Promise<boolean>((resolve) => {
      resolveGrant = resolve;
    });
    let queue!: ClipboardImageOperationQueue<TestOrigin, Authority>;
    let origin!: TestOrigin;
    origin = makeOrigin("origin-a", (message) => {
      if (message.type === "clipboardImageGrant") {
        expect(queue.prepare(reference(origin, message.hostLeaseId), () => capturedHit("grant-trigger"))).toBe(true);
        return grantDelivery;
      }
      return Promise.resolve(true);
    });
    ({ queue } = makeHarness(origin));

    const hostLeaseId = queue.admit({
      requestId: "request-a",
      terminalId: "terminal-a",
      operationKind: "webview-captured",
      origin,
      viewId: "view-a",
      terminalAuthority: { id: "authority-a", current: true },
    });
    await flush();
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId, state: "awaiting-settlement" }]);

    resolveGrant(false);
    await flush();
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId, state: "awaiting-settlement" }]);
  });

  it("installs result state before early settlement and a late callback cannot alter replacement state", async () => {
    let rejectResult!: (reason: unknown) => void;
    const resultDelivery = new Promise<boolean>((_resolve, reject) => {
      rejectResult = reject;
    });
    const ordering: string[] = [];
    let queue!: ClipboardImageOperationQueue<TestOrigin, Authority>;
    let origin!: TestOrigin;
    origin = makeOrigin("origin-a", (message) => {
      if (message.type === "clipboardImageResult" && message.requestId === "request-a") {
        const settled = queue.settle({
          ...reference(origin, message.hostLeaseId),
          disposition: "commit",
        });
        expect(settled).toBe("committed");
        ordering.push("settled-a");
        return resultDelivery;
      }
      if (message.type === "clipboardImageGrant" && message.requestId === "request-a") {
        ordering.push("granted-a");
      }
      if (message.type === "clipboardImageGrant" && message.requestId === "request-b") {
        ordering.push("granted-b");
      }
      return Promise.resolve(true);
    });
    const harness = makeHarness(origin, {
      writeTerminalTrigger: (_authority, trigger) => {
        ordering.push(`write:${trigger}`);
        return true;
      },
    });
    queue = harness.queue;

    const firstLease = harness.admit();
    await flush();
    expect(queue.prepare(reference(origin, firstLease), () => capturedHit("first-trigger"))).toBe(true);
    await flush();
    const replacementLease = harness.admit("request-b");
    await flush();
    expect(ordering).toEqual(["granted-a", "write:first-trigger", "settled-a", "granted-b"]);
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: replacementLease, state: "granted" }]);

    rejectResult(new Error("late result rejection"));
    await flush();
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: replacementLease, state: "granted" }]);
  });
});

describe("ClipboardImageOperationQueue identity and FIFO", () => {
  it("mints a fresh host lease when a webview reuses its request id", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit } = makeHarness(origin);
    const firstLease = admit("same-request");
    await flush();
    expect(
      queue.settle({
        ...reference(origin, firstLease, { requestId: "same-request" }),
        disposition: "drop",
      }),
    ).toBe("dropped");

    const secondLease = admit("same-request");
    await flush();
    expect(secondLease).not.toBe(firstLease);
    expect(queue.snapshots()).toMatchObject([
      { hostLeaseId: secondLease, requestId: "same-request", state: "granted" },
    ]);

    expect(
      queue.prepare(reference(origin, firstLease, { requestId: "same-request" }), () => capturedHit("stale")),
    ).toBe(false);
    expect(
      queue.settle({
        ...reference(origin, firstLease, { requestId: "same-request" }),
        disposition: "drop",
      }),
    ).toBe("ignored");
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: secondLease, state: "granted" }]);
  });

  it("keeps host leases fresh without retaining every issued id", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit } = makeHarness(origin, { createHostLeaseId: () => "fixed-nonce" });
    const firstLease = admit("same-request");
    await flush();
    expect(
      queue.settle({
        ...reference(origin, firstLease, { requestId: "same-request" }),
        disposition: "drop",
      }),
    ).toBe("dropped");

    const secondLease = admit("same-request");
    await flush();
    expect(firstLease).toBe("fixed-nonce:1");
    expect(secondLease).toBe("fixed-nonce:2");
  });

  it("matches lease, request, origin, view, terminal, kind, and state before preparation", async () => {
    const origin = makeOrigin("origin-a");
    const otherOrigin = makeOrigin("origin-b");
    const { queue, admit } = makeHarness(origin);
    const hostLeaseId = admit();
    const start = vi.fn(() => capturedHit());

    expect(queue.prepare(reference(origin, hostLeaseId), start)).toBe(false);
    await flush();
    const wrongReferences: ClipboardImageOperationReference<TestOrigin>[] = [
      reference(origin, "wrong-lease"),
      reference(origin, hostLeaseId, { requestId: "wrong-request" }),
      reference(otherOrigin, hostLeaseId),
      reference(origin, hostLeaseId, { viewId: "wrong-view" }),
      reference(origin, hostLeaseId, { terminalId: "wrong-terminal" }),
      reference(origin, hostLeaseId, { operationKind: "os-clipboard-paste" }),
    ];
    for (const wrongReference of wrongReferences) {
      expect(queue.prepare(wrongReference, start)).toBe(false);
    }
    expect(start).not.toHaveBeenCalled();
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId, state: "granted" }]);

    expect(queue.prepare(reference(origin, hostLeaseId), start)).toBe(true);
    expect(queue.prepare(reference(origin, hostLeaseId), start)).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("keeps later work queued through preparation and result delivery, then grants it after the retained trigger write", async () => {
    const ordering: string[] = [];
    const origin = makeOrigin("origin-a", (message) => {
      if (message.type === "clipboardImageGrant") {
        ordering.push(`grant:${message.requestId}`);
      }
      return Promise.resolve(true);
    });
    const { queue, admit, writeTerminalTrigger } = makeHarness(origin, {
      writeTerminalTrigger: (_authority, trigger) => {
        ordering.push(`write:${trigger}`);
        return true;
      },
    });
    let resolvePreparation!: (result: ClipboardImagePreparedResult) => void;
    const preparation = new Promise<ClipboardImagePreparedResult>((resolve) => {
      resolvePreparation = resolve;
    });
    const firstLease = admit("request-a");
    const secondLease = admit("request-b");
    await flush();

    expect(queue.snapshots()).toMatchObject([
      { hostLeaseId: firstLease, state: "granted" },
      { hostLeaseId: secondLease, state: "queued" },
    ]);
    expect(queue.prepare(reference(origin, secondLease, { requestId: "request-b" }), () => capturedHit("wrong"))).toBe(
      false,
    );
    expect(queue.prepare(reference(origin, firstLease), () => preparation)).toBe(true);
    expect(queue.snapshots()).toMatchObject([
      { hostLeaseId: firstLease, state: "preparing" },
      { hostLeaseId: secondLease, state: "queued" },
    ]);

    resolvePreparation(capturedHit("first-trigger"));
    await flush();
    expect(queue.snapshots()).toMatchObject([
      { hostLeaseId: firstLease, state: "awaiting-settlement" },
      { hostLeaseId: secondLease, state: "queued" },
    ]);
    expect(
      queue.settle({
        ...reference(origin, firstLease),
        disposition: "commit",
      }),
    ).toBe("committed");
    expect(writeTerminalTrigger).toHaveBeenCalledWith(expect.objectContaining({ id: "authority-a" }), "first-trigger");
    expect(ordering).toEqual(["grant:request-a", "write:first-trigger", "grant:request-b"]);
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: secondLease, state: "granted" }]);
  });

  it("rejects every mismatched settlement without releasing the active entry", async () => {
    const origin = makeOrigin("origin-a");
    const otherOrigin = makeOrigin("origin-b");
    const { queue, admit, writeTerminalTrigger } = makeHarness(origin);
    const hostLeaseId = admit();
    await flush();
    expect(queue.prepare(reference(origin, hostLeaseId), () => capturedHit("owned-trigger"))).toBe(true);
    await flush();

    const wrongSettlements = [
      { ...reference(origin, "wrong-lease"), disposition: "commit" },
      { ...reference(origin, hostLeaseId, { requestId: "wrong-request" }), disposition: "commit" },
      { ...reference(otherOrigin, hostLeaseId), disposition: "commit" },
      { ...reference(origin, hostLeaseId, { viewId: "wrong-view" }), disposition: "commit" },
      { ...reference(origin, hostLeaseId, { terminalId: "wrong-terminal" }), disposition: "commit" },
      {
        ...reference(origin, hostLeaseId, { operationKind: "os-clipboard-paste" }),
        disposition: "commit",
      },
      { ...reference(origin, hostLeaseId), disposition: "complete" },
    ] as const;
    for (const settlement of wrongSettlements) {
      expect(queue.settle(settlement)).toBe("ignored");
    }
    expect(writeTerminalTrigger).not.toHaveBeenCalled();
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId, state: "awaiting-settlement" }]);
  });
});

describe("ClipboardImageOperationQueue settlement", () => {
  it.each([
    ["drop", "webview-captured", "dropped"],
    ["complete", "os-clipboard-preview", "completed"],
  ] satisfies readonly (readonly [
    ClipboardImageSettlementDisposition,
    ClipboardImageOperationKind,
    string,
  ])[])("%s retires a granted %s operation without terminal input", async (disposition, operationKind, expected) => {
    const origin = makeOrigin("origin-a");
    const { queue, admit, writeTerminalTrigger } = makeHarness(origin);
    const hostLeaseId = admit("request-a", origin, operationKind);
    await flush();
    expect(
      queue.settle({
        ...reference(origin, hostLeaseId, { operationKind }),
        disposition,
      }),
    ).toBe(expected);
    expect(writeTerminalTrigger).not.toHaveBeenCalled();
    expect(queue.size).toBe(0);
  });

  it("preview result completion writes nothing and releases FIFO", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit, writeTerminalTrigger } = makeHarness(origin);
    const previewLease = admit("preview", origin, "os-clipboard-preview");
    const nextLease = admit("next");
    await flush();
    expect(
      queue.prepare(
        reference(origin, previewLease, { requestId: "preview", operationKind: "os-clipboard-preview" }),
        () => ({
          operationKind: "os-clipboard-preview",
          outcome: "hit",
          mimeType: "image/png",
          data: "cG5n",
        }),
      ),
    ).toBe(true);
    await flush();
    expect(
      queue.settle({
        ...reference(origin, previewLease, { requestId: "preview", operationKind: "os-clipboard-preview" }),
        disposition: "complete",
      }),
    ).toBe("completed");
    expect(writeTerminalTrigger).not.toHaveBeenCalled();
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: nextLease, state: "granted" }]);
  });

  it("marks terminal before an authority-bound write and releases in finally when the PTY throws", async () => {
    const statesSeenByWrite: string[] = [];
    const origin = makeOrigin("origin-a");
    let queue!: ClipboardImageOperationQueue<TestOrigin, Authority>;
    const harness = makeHarness(origin, {
      writeTerminalTrigger: () => {
        statesSeenByWrite.push(queue.snapshots()[0]?.state ?? "released");
        throw new Error("PTY write failed");
      },
    });
    queue = harness.queue;
    const firstLease = harness.admit();
    const secondLease = harness.admit("request-b");
    await flush();
    expect(queue.prepare(reference(origin, firstLease), () => capturedHit("throwing-trigger"))).toBe(true);
    await flush();

    const settlement = { ...reference(origin, firstLease), disposition: "commit" as const };
    expect(queue.settle(settlement)).toBe("commit-failed");
    expect(statesSeenByWrite).toEqual(["terminal"]);
    expect(harness.terminalEvents).toMatchObject([
      { hostLeaseId: firstLease, state: "terminal", outcome: "commit-failed", error: expect.any(Error) },
    ]);
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: secondLease, state: "granted" }]);
    expect(queue.settle(settlement)).toBe("ignored");
    expect(harness.writeTerminalTrigger).toHaveBeenCalledTimes(1);
  });

  it("does not release or write on replay, wrong state, or invalid disposition", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit, writeTerminalTrigger } = makeHarness(origin);
    const previewLease = admit("preview", origin, "os-clipboard-preview");
    await flush();
    expect(
      queue.settle({
        ...reference(origin, previewLease, { requestId: "preview", operationKind: "os-clipboard-preview" }),
        disposition: "commit",
      }),
    ).toBe("ignored");
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: previewLease, state: "granted" }]);

    expect(
      queue.prepare(
        reference(origin, previewLease, { requestId: "preview", operationKind: "os-clipboard-preview" }),
        () => ({
          operationKind: "os-clipboard-preview",
          outcome: "miss",
        }),
      ),
    ).toBe(true);
    expect(
      queue.settle({
        ...reference(origin, previewLease, { requestId: "preview", operationKind: "os-clipboard-preview" }),
        disposition: "complete",
      }),
    ).toBe("ignored");
    await flush();
    const complete = {
      ...reference(origin, previewLease, { requestId: "preview", operationKind: "os-clipboard-preview" }),
      disposition: "complete" as const,
    };
    expect(queue.settle(complete)).toBe("completed");
    expect(queue.settle(complete)).toBe("ignored");
    expect(writeTerminalTrigger).not.toHaveBeenCalled();
  });

  it("retires an authority-rejected commit without exposing the retained trigger to its caller", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit, writeTerminalTrigger } = makeHarness(origin, {
      writeTerminalTrigger: () => false,
    });
    const hostLeaseId = admit();
    await flush();
    expect(queue.prepare(reference(origin, hostLeaseId), () => capturedHit("host-only-trigger"))).toBe(true);
    await flush();
    expect(queue.settle({ ...reference(origin, hostLeaseId), disposition: "commit" })).toBe("authority-rejected");
    expect(writeTerminalTrigger).toHaveBeenCalledWith(expect.anything(), "host-only-trigger");
    expect(queue.size).toBe(0);
  });
});

describe("ClipboardImageOperationQueue protocol messages", () => {
  it("delivers admission, grant, and result with one matching host identity", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit } = makeHarness(origin);
    const hostLeaseId = admit();
    await flush();
    expect(queue.prepare(reference(origin, hostLeaseId), () => capturedHit("retained-trigger"))).toBe(true);
    await flush();

    expect(origin.messages).toEqual([
      {
        type: "clipboardImageAdmissionResult",
        status: "accepted",
        requestId: "request-a",
        hostLeaseId,
        tabId: "terminal-a",
        operationKind: "webview-captured",
      },
      {
        type: "clipboardImageGrant",
        requestId: "request-a",
        hostLeaseId,
        tabId: "terminal-a",
        operationKind: "webview-captured",
      },
      {
        type: "clipboardImageResult",
        requestId: "request-a",
        hostLeaseId,
        tabId: "terminal-a",
        operationKind: "webview-captured",
        outcome: "hit",
        trigger: "retained-trigger",
      },
    ]);
  });

  it("drops an empty retained trigger and grants the successor", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit, terminalEvents, writeTerminalTrigger } = makeHarness(origin);
    const firstLease = admit();
    const secondLease = admit("request-b");
    await flush();

    expect(queue.prepare(reference(origin, firstLease), () => capturedHit(""))).toBe(true);
    await flush();

    expect(terminalEvents).toMatchObject([{ hostLeaseId: firstLease, outcome: "preparation-failed" }]);
    expect(writeTerminalTrigger).not.toHaveBeenCalled();
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: secondLease, state: "granted" }]);
  });

  it("drops a mismatched host preparation result and grants the successor", async () => {
    const origin = makeOrigin("origin-a");
    const { queue, admit, terminalEvents } = makeHarness(origin);
    const firstLease = admit();
    const secondLease = admit("request-b");
    await flush();
    expect(
      queue.prepare(reference(origin, firstLease), () => ({
        operationKind: "os-clipboard-paste",
        outcome: "miss",
      })),
    ).toBe(true);
    await flush();
    expect(terminalEvents).toMatchObject([{ hostLeaseId: firstLease, outcome: "preparation-failed" }]);
    expect(queue.snapshots()).toMatchObject([{ hostLeaseId: secondLease, state: "granted" }]);
  });
});
