// Restoring a Cursor agent pane re-checks the executable's identity first:
// Cursor's `update --channel grok` repoints `agent`/`cursor-agent` at Grok Build.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetAll, __setAppRoot, __setWorkspaceFolders } from "../test/__mocks__/vscode";
import { mockPtySessions, mockWebview, sessionStorageMock } from "../test/sessionMocks";
import type { SessionSnapshotMetadata } from "./SessionSnapshot";

vi.mock("../pty/processCwd", async () => (await import("../test/sessionMocks")).processCwdMock());
vi.mock("../pty/PtyManager", async () => (await import("../test/sessionMocks")).ptyManagerMock());
vi.mock("../pty/PtySession", async () => (await import("../test/sessionMocks")).ptySessionMock());
vi.mock("./OutputBuffer", async () => (await import("../test/sessionMocks")).outputBufferMock());

import { SessionManager } from "./SessionManager";

function meta(sessionId: string, overrides: Partial<SessionSnapshotMetadata> = {}): SessionSnapshotMetadata {
  return {
    sessionId,
    viewLocation: "sidebar",
    terminalNumber: 1,
    customName: null,
    shell: "agent",
    shellArgs: ["--resume", "chat-1", "--mode", "plan"],
    cwd: "/proj",
    currentCwd: null,
    cols: 80,
    rows: 24,
    bufferFile: `snapshots/${sessionId}.snapshot.ans`,
    bufferBytes: 3,
    isSplitPane: false,
    rootTabId: sessionId,
    snapshotAt: Date.now(),
    shellExited: false,
    exitCode: null,
    isAgentLaunch: true,
    ...overrides,
  };
}

function hydrated(entries: Record<string, SessionSnapshotMetadata>): SessionManager {
  const buffers = Object.fromEntries(Object.keys(entries).map((id) => [id, "BUF"]));
  const sm = new SessionManager(undefined, { restoreEnabled: true, storage: sessionStorageMock({ buffers }) as any });
  sm.hydrateFromSnapshots({ version: 1, entries });
  return sm;
}

function restoreSidebar(sm: SessionManager): string[] {
  return sm
    .consumeSnapshotsForLocation("sidebar")
    .map((snap) => sm.createSession("sidebar", mockWebview(), { restoreFrom: snap }));
}

const spawned = (sm: SessionManager, id: string): [string, string[]] => {
  const [, shell, args] = (sm.getSession(id)?.pty.spawn as any).mock.calls[0];
  return [shell, args];
};

beforeEach(() => {
  __resetAll();
  __setAppRoot("/mock/vscode/app");
  __setWorkspaceFolders([{ uri: { fsPath: "/mock/workspace" } }]);
  vi.clearAllMocks();
  mockPtySessions.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("SessionManager restore of Cursor agent panes", () => {
  it("restores the normal shell when no real Cursor answers", async () => {
    const sm = hydrated({ C1: meta("C1") });
    const resolveCursor = vi.fn(async () => null);
    await sm.verifyRestoredAgentIdentity(resolveCursor);

    const [id] = restoreSidebar(sm);

    expect(resolveCursor).toHaveBeenCalledOnce();
    expect(spawned(sm, id)).toEqual(["/bin/zsh", ["--login"]]);
    const session = sm.getSession(id);
    expect(session?.shell).toBe("/bin/zsh");
    expect(session?.isAgentLaunch).toBeFalsy();
    expect(session?.shellFallbackArmed).toBeFalsy();
    sm.dispose();
  });

  it("never re-spawns a persisted Cursor agent that was not verified", () => {
    const sm = hydrated({ C1: meta("C1") });

    const [id] = restoreSidebar(sm);

    expect(spawned(sm, id)[0]).toBe("/bin/zsh");
    sm.dispose();
  });

  it("re-resumes through the executable that verified as Cursor", async () => {
    const sm = hydrated({ C1: meta("C1") });
    await sm.verifyRestoredAgentIdentity(async () => "cursor-agent");

    const [id] = restoreSidebar(sm);

    expect(spawned(sm, id)).toEqual(["cursor-agent", ["--resume", "chat-1", "--mode", "plan"]]);
    expect(sm.getSession(id)?.isAgentLaunch).toBe(true);
    expect(sm.getSession(id)?.shellFallbackArmed).toBe(true);
    sm.dispose();
  });

  it("leaves non-Cursor agent panes unprobed and unchanged", async () => {
    const sm = hydrated({ A1: meta("A1", { shell: "claude", shellArgs: ["--resume", "x"] }) });
    const resolveCursor = vi.fn(async () => null);
    await sm.verifyRestoredAgentIdentity(resolveCursor);

    const [id] = restoreSidebar(sm);

    expect(resolveCursor).not.toHaveBeenCalled();
    expect(spawned(sm, id)).toEqual(["claude", ["--resume", "x"]]);
    sm.dispose();
  });

  it("does not probe for an exited Cursor pane or a shell pane that merely ran agent", async () => {
    const sm = hydrated({
      X1: meta("X1", { shellExited: true, exitCode: 0 }),
      S1: meta("S1", { isAgentLaunch: undefined, terminalNumber: 2 }),
    });
    const resolveCursor = vi.fn(async () => null);
    await sm.verifyRestoredAgentIdentity(resolveCursor);

    expect(resolveCursor).not.toHaveBeenCalled();
    sm.dispose();
  });
});
