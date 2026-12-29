// src/webview/links/oscLinkHandler.test.ts — Unit tests for OSC 8 hyperlink handling.

import * as os from "node:os";
import type { IBufferRange } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import { openFileLink } from "../../providers/openFileLink";
import { expandTildeAndFileUri } from "../../providers/pathPreprocess";
import type { OpenFileMessage } from "../../types/messages";
import { createOscLinkHandler, parseOscFileUri } from "./oscLinkHandler";

const DUMMY_RANGE: IBufferRange = {
  start: { x: 1, y: 1 },
  end: { x: 10, y: 1 },
};

function makeMouseEvent(button = 0): MouseEvent {
  return {
    button,
    preventDefault: vi.fn(),
  } as unknown as MouseEvent;
}

describe("parseOscFileUri", () => {
  it("accepts canonical file:/// POSIX URIs", () => {
    expect(parseOscFileUri("file:///Users/alice/project/src/index.ts")).toEqual({
      path: "file:///Users/alice/project/src/index.ts",
    });
  });

  it("preserves percent-encoding and normalizes unencoded spaces / non-ASCII paths", () => {
    expect(parseOscFileUri("file:///Users/alice/My%20Project/notes.md")).toEqual({
      path: "file:///Users/alice/My%20Project/notes.md",
    });
    expect(parseOscFileUri("file:///Users/alice/My Project/notes.md#L7-L13")).toEqual({
      path: "file:///Users/alice/My%20Project/notes.md",
      line: 7,
    });
    expect(parseOscFileUri("file:///Users/alice/c%23/app.cs#L3")).toEqual({
      path: "file:///Users/alice/c%23/app.cs",
      line: 3,
    });
    expect(parseOscFileUri("file:///Users/alice/café.md#L2")).toEqual({
      path: "file:///Users/alice/caf%C3%A9.md",
      line: 2,
    });
  });

  it("preserves Windows drive-letter file:/// URIs", () => {
    expect(parseOscFileUri("file:///C:/Users/alice/app.ts")).toEqual({
      path: "file:///C:/Users/alice/app.ts",
    });
  });

  it("normalizes uppercase scheme and localhost authority to canonical file:///", () => {
    expect(parseOscFileUri("FILE://localhost/Users/alice/app.ts")).toEqual({
      path: "file:///Users/alice/app.ts",
    });
  });

  it("extracts #L<line>, #L<line>-L<end>, #L<line>C<col>, and #L<line>C<col>-L<end>C<endCol>", () => {
    expect(parseOscFileUri("file:///repo/a.ts#L42")).toEqual({
      path: "file:///repo/a.ts",
      line: 42,
    });
    expect(parseOscFileUri("file:///repo/a.ts#L10-L20")).toEqual({
      path: "file:///repo/a.ts",
      line: 10,
    });
    expect(parseOscFileUri("file:///repo/a.ts#L10C5")).toEqual({
      path: "file:///repo/a.ts",
      line: 10,
      col: 5,
    });
    expect(parseOscFileUri("file:///repo/a.ts#l10c5-l20c12")).toEqual({
      path: "file:///repo/a.ts",
      line: 10,
      col: 5,
    });
  });

  it("extracts numeric #<line> and #<line>:<col> fragments", () => {
    expect(parseOscFileUri("file:///repo/a.ts#15")).toEqual({
      path: "file:///repo/a.ts",
      line: 15,
    });
    expect(parseOscFileUri("file:///repo/a.ts#15:3")).toEqual({
      path: "file:///repo/a.ts",
      line: 15,
      col: 3,
    });
  });

  it("keeps the authority so the host can compare it with its own name", () => {
    expect(parseOscFileUri("file://my-mac/repo/a.ts#L3")).toEqual({ path: "file://my-mac/repo/a.ts", line: 3 });
  });

  it("rejects query strings, unrecognized fragments, and zero line/col numbers", () => {
    expect(parseOscFileUri("file:///repo/a.ts?foo=bar")).toBeUndefined();
    expect(parseOscFileUri("file:///repo/a.ts#heading")).toBeUndefined();
    expect(parseOscFileUri("file:///repo/a.ts#L0")).toBeUndefined();
    expect(parseOscFileUri("file:///repo/a.ts#L10C0")).toBeUndefined();
    expect(parseOscFileUri("file:///repo/a.ts#0:5")).toBeUndefined();
  });

  it("rejects empty or root-only paths and non-file URIs", () => {
    expect(parseOscFileUri("file:///")).toBeUndefined();
    expect(parseOscFileUri("file://garbage")).toBeUndefined();
    expect(parseOscFileUri("https://example.com")).toBeUndefined();
    expect(parseOscFileUri("")).toBeUndefined();
  });
});

describe("createOscLinkHandler", () => {
  it("enables allowNonHttpProtocols so xterm forwards file:// OSC 8 links", () => {
    const handler = createOscLinkHandler({ sessionId: "s-1", postMessage: vi.fn() });
    expect(handler.allowNonHttpProtocols).toBe(true);
  });

  it("routes http:// and https:// links to openLink", () => {
    const postMessage = vi.fn();
    const handler = createOscLinkHandler({ sessionId: "s-1", postMessage });

    const ev1 = makeMouseEvent(0);
    handler.activate(ev1, "https://example.com/docs?q=1#top", DUMMY_RANGE);
    expect(ev1.preventDefault).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenLastCalledWith({
      type: "openLink",
      url: "https://example.com/docs?q=1#top",
    });

    const ev2 = makeMouseEvent(0);
    handler.activate(ev2, "http://127.0.0.1:8080/report.html", DUMMY_RANGE);
    expect(postMessage).toHaveBeenLastCalledWith({
      type: "openLink",
      url: "http://127.0.0.1:8080/report.html",
    });
  });

  it("routes valid file:// links to openFile with sessionId and optional line/col", () => {
    const postMessage = vi.fn();
    const handler = createOscLinkHandler({ sessionId: "pane-7", postMessage });

    handler.activate(makeMouseEvent(0), "file:///Users/alice/app.ts", DUMMY_RANGE);
    expect(postMessage).toHaveBeenLastCalledWith({
      type: "openFile",
      path: "file:///Users/alice/app.ts",
      sessionId: "pane-7",
    });

    handler.activate(makeMouseEvent(0), "file:///Users/alice/app.ts#L25C9-L30C1", DUMMY_RANGE);
    expect(postMessage).toHaveBeenLastCalledWith({
      type: "openFile",
      path: "file:///Users/alice/app.ts",
      sessionId: "pane-7",
      line: 25,
      col: 9,
    });
  });

  it("ignores non-primary mouse buttons", () => {
    const postMessage = vi.fn();
    const handler = createOscLinkHandler({ sessionId: "s-1", postMessage });

    const rightClick = makeMouseEvent(2);
    handler.activate(rightClick, "https://example.com", DUMMY_RANGE);
    expect(rightClick.preventDefault).not.toHaveBeenCalled();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("silently ignores disallowed protocols and malformed file:// URIs", () => {
    const postMessage = vi.fn();
    const handler = createOscLinkHandler({ sessionId: "s-1", postMessage });

    const rejected = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "command:workbench.action.terminal.new",
      "vscode://file/etc/passwd",
      "mailto:user@example.com",
      "file:///etc/passwd?x=1",
      "",
    ];

    for (const uri of rejected) {
      handler.activate(makeMouseEvent(0), uri, DUMMY_RANGE);
    }

    expect(postMessage).not.toHaveBeenCalled();
  });
});

describe("createOscLinkHandler -> openFileLink end-to-end", () => {
  it("opens a workspace file with spaces and line/column range through host-side resolution", async () => {
    const messages: OpenFileMessage[] = [];
    const handler = createOscLinkHandler({
      sessionId: "pane-e2e",
      postMessage: (msg) => {
        if (msg.type === "openFile") {
          messages.push(msg);
        }
      },
    });

    handler.activate(makeMouseEvent(0), "file:///workspace/My Project/notes.md#L7C3-L13C10", DUMMY_RANGE);
    expect(messages).toHaveLength(1);
    expect(expandTildeAndFileUri(messages[0].path)).toEqual({
      path: "/workspace/My Project/notes.md",
      kind: "absolute-file-uri",
    });

    const openEditor = vi.fn(async () => ({}) as never);
    const showWarning = vi.fn(async () => undefined);
    const stat = vi.fn(async () => ({ type: 1, ctime: 0, mtime: 0, size: 128 }));

    await openFileLink(messages[0], {
      getInitialCwd: () => "/workspace/My Project",
      getCurrentCwd: () => "/workspace/My Project",
      workspaceFolders: [{ uri: { fsPath: "/workspace/My Project" } }],
      stat,
      findFiles: async () => [],
      showWarning: showWarning as never,
      openEditor: openEditor as never,
      showQuickPick: vi.fn(async () => undefined) as never,
    });

    expect(showWarning).not.toHaveBeenCalled();
    expect(openEditor).toHaveBeenCalledTimes(1);
    const [uri, options] = openEditor.mock.calls[0] as unknown as [
      { fsPath: string },
      { selection?: { start: { line: number; character: number } } },
    ];
    expect(uri.fsPath).toBe("/workspace/My Project/notes.md");
    expect(options?.selection?.start).toEqual({ line: 6, character: 2 });
  });

  it("opens links naming this machine, and never stats another host's (UNC defense)", async () => {
    const run = async (uri: string) => {
      const postMessage = vi.fn();
      createOscLinkHandler({ sessionId: "pane-e2e", postMessage }).activate(makeMouseEvent(0), uri, DUMMY_RANGE);
      const stat = vi.fn(async () => ({ type: 1, ctime: 0, mtime: 0, size: 1 }));
      const openEditor = vi.fn(async (_uri: { fsPath: string }) => undefined);
      await openFileLink(postMessage.mock.calls[0][0] as OpenFileMessage, {
        getInitialCwd: () => "/workspace",
        getCurrentCwd: () => "/workspace",
        workspaceFolders: [{ uri: { fsPath: "/workspace" } }],
        stat,
        findFiles: async () => [],
        showWarning: vi.fn(async () => undefined) as never,
        openEditor,
        showQuickPick: vi.fn(async () => undefined) as never,
      });
      return { stat, openEditor };
    };

    // `ls --hyperlink` and `fd` emit file://<hostname>/<path>.
    const local = await run(`file://${os.hostname()}/workspace/a.ts`);
    expect(local.openEditor.mock.calls[0][0].fsPath).toBe("/workspace/a.ts");

    const remote = await run("file://attacker.example.com/workspace/a.ts");
    expect(remote.stat).not.toHaveBeenCalled();
    expect(remote.openEditor).not.toHaveBeenCalled();
  });

  it("still enforces host-side NUL-byte rejection and out-of-workspace confirmation", async () => {
    const messages: OpenFileMessage[] = [];
    const handler = createOscLinkHandler({
      sessionId: "pane-e2e",
      postMessage: (msg) => {
        if (msg.type === "openFile") {
          messages.push(msg);
        }
      },
    });

    // NUL byte passes URL parsing in webview, then host-side expandTildeAndFileUri rejects it.
    handler.activate(makeMouseEvent(0), "file:///workspace/x%00.md", DUMMY_RANGE);
    expect(messages).toHaveLength(1);
    expect(expandTildeAndFileUri(messages[0].path).kind).toBe("passthrough-malformed");

    // Out-of-workspace file still prompts for confirmation on the host.
    messages.length = 0;
    handler.activate(makeMouseEvent(0), "file://localhost/etc/hosts#L1", DUMMY_RANGE);
    expect(messages).toHaveLength(1);

    const openEditor = vi.fn(async () => ({}) as never);
    const showWarning = vi.fn(async () => "Cancel");
    const stat = vi.fn(async () => ({ type: 1, ctime: 0, mtime: 0, size: 64 }));

    await openFileLink(messages[0], {
      getInitialCwd: () => "/workspace/project",
      getCurrentCwd: () => "/workspace/project",
      workspaceFolders: [{ uri: { fsPath: "/workspace/project" } }],
      stat,
      findFiles: async () => [],
      showWarning: showWarning as never,
      openEditor: openEditor as never,
      showQuickPick: vi.fn(async () => undefined) as never,
    });

    expect(showWarning).toHaveBeenCalledTimes(1);
    expect(openEditor).not.toHaveBeenCalled();
  });
});
