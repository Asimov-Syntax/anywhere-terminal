import { beforeEach, describe, expect, it, vi } from "vitest";

const assembly = vi.hoisted(() => ({
  queues: [] as unknown[],
  viewQueues: [] as unknown[],
  createQueues: [] as unknown[],
  reopenQueues: [] as unknown[],
  serializerQueues: [] as unknown[],
  disposalNotifier: undefined as ((event: unknown) => void) | undefined,
  createEditor: undefined as (() => unknown) | undefined,
}));

vi.mock("./providers/ClipboardImageOperationQueue", async (importOriginal) => {
  const real = await importOriginal<typeof import("./providers/ClipboardImageOperationQueue")>();
  class RecordingQueue extends real.ClipboardImageOperationQueue {
    constructor(options: ConstructorParameters<typeof real.ClipboardImageOperationQueue>[0]) {
      super(options);
      assembly.queues.push(this);
    }
  }
  return { ...real, ClipboardImageOperationQueue: RecordingQueue };
});

vi.mock("./providers/TerminalViewProvider", async (importOriginal) => {
  const real = await importOriginal<typeof import("./providers/TerminalViewProvider")>();
  const RecordingProvider = new Proxy(real.TerminalViewProvider, {
    construct(target, args) {
      assembly.viewQueues.push(args.at(-1));
      return Reflect.construct(target, args, target);
    },
  });
  return { ...real, TerminalViewProvider: RecordingProvider };
});

vi.mock("./providers/TerminalEditorProvider", async (importOriginal) => {
  const real = await importOriginal<typeof import("./providers/TerminalEditorProvider")>();
  const RecordingProvider = new Proxy(real.TerminalEditorProvider, {
    get(target, property, receiver) {
      if (property === "createPanel") {
        return (...args: unknown[]) => {
          assembly.createQueues.push(args.at(-1));
          return Reflect.apply(target.createPanel, target, args);
        };
      }
      if (property === "reopen") {
        return (...args: unknown[]) => {
          assembly.reopenQueues.push(args.at(-1));
          return Reflect.apply(target.reopen, target, args);
        };
      }
      if (property === "setDisposalNotifier") {
        return (notifier: ((event: unknown) => void) | null) => {
          assembly.disposalNotifier = notifier ?? undefined;
          return Reflect.apply(target.setDisposalNotifier, target, [notifier]);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  return { ...real, TerminalEditorProvider: RecordingProvider };
});

vi.mock("./providers/TerminalPanelSerializer", async (importOriginal) => {
  const real = await importOriginal<typeof import("./providers/TerminalPanelSerializer")>();
  const RecordingSerializer = new Proxy(real.TerminalPanelSerializer, {
    construct(target, args) {
      assembly.serializerQueues.push(args[8]);
      return Reflect.construct(target, args, target);
    },
  });
  return { ...real, TerminalPanelSerializer: RecordingSerializer };
});

beforeEach(() => {
  assembly.queues = [];
  assembly.viewQueues = [];
  assembly.createQueues = [];
  assembly.reopenQueues = [];
  assembly.serializerQueues = [];
  assembly.disposalNotifier = undefined;
  assembly.createEditor = undefined;
  vi.resetModules();
});

async function activateExtension(): Promise<{ subscriptions: unknown[] }> {
  const { activate } = await import("./extension");
  const vscode = await import("./test/__mocks__/vscode");
  vscode.__resetAll();
  (vscode.extensions as { onDidChange?: unknown }).onDidChange = () => ({ dispose: () => {} });
  const window = vscode.window as Record<string, unknown>;
  window.state ??= { focused: true, active: true };
  window.onDidChangeWindowState ??= () => ({ dispose: () => {} });
  window.tabGroups ??= { all: [], onDidChangeTabs: () => ({ dispose: () => {} }) };
  vi.spyOn(vscode.commands, "registerCommand").mockImplementation((id, callback) => {
    if (id === "anywhereTerminal.newTerminalInEditor") {
      assembly.createEditor = callback as () => unknown;
    }
    return { dispose: () => {} };
  });
  const context = {
    extensionUri: { fsPath: "/mock/extension" },
    subscriptions: [] as unknown[],
    globalState: { get: () => undefined, update: async () => {}, keys: () => [] },
    workspaceState: { get: () => undefined, update: async () => {}, keys: () => [] },
    globalStorageUri: { fsPath: "/mock/storage" },
    storageUri: { fsPath: "/mock/workspace-storage" },
    extensionPath: "/mock/extension",
    logUri: { fsPath: "/mock/log" },
    secrets: { get: async () => undefined, store: async () => {}, delete: async () => {} },
    environmentVariableCollection: { replace: () => {}, append: () => {}, prepend: () => {}, clear: () => {} },
  };
  await activate(context as never);
  return context;
}

describe("extension clipboard-image queue assembly", () => {
  it("threads one activation-owned queue through every provider construction route", async () => {
    const context = await activateExtension();
    const vscode = await import("./test/__mocks__/vscode");
    const queue = assembly.queues[0];

    expect(assembly.queues).toHaveLength(1);
    expect(assembly.viewQueues).toEqual([queue, queue]);
    expect(assembly.serializerQueues).toEqual([queue]);
    expect(context.subscriptions).toContain(queue);

    assembly.createEditor?.();
    expect(assembly.createQueues).toEqual([queue]);

    (vscode.window as { showWarningMessage: unknown }).showWarningMessage = vi.fn(async () => "Reopen Tab");
    assembly.disposalNotifier?.({
      viewId: "editor-panel-a",
      panelId: "panel-a",
      running: [{ name: "Agent" }],
      graceMs: 30_000,
    });
    await vi.waitFor(() => expect(assembly.reopenQueues).toEqual([queue]));
  });
});
