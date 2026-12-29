// src/webview/links/cellRange.test.ts — Link columns checked against a real xterm buffer.

import { Terminal as HeadlessTerminal } from "@xterm/headless";
import type { ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { describe, expect, it, vi } from "vitest";
import { FilePathLinkProvider } from "./FilePathLinkProvider";
import { ImagePlaceholderLinkProvider } from "./ImagePlaceholderLinkProvider";
import { SubagentLinkProvider } from "./SubagentLinkProvider";

async function terminalWith(text: string, cols = 80): Promise<Terminal> {
  const terminal = new HeadlessTerminal({ cols, rows: 5, allowProposedApi: true });
  await new Promise<void>((resolve) => terminal.write(text, resolve));
  return terminal as unknown as Terminal;
}

/** Read back the glyphs under each link's underline. */
function underlined(terminal: Terminal, provider: ILinkProvider, row = 1): string[] {
  let links: ILink[] | undefined;
  provider.provideLinks(row, (result) => {
    links = result;
  });
  const line = terminal.buffer.active.getLine(row - 1);
  return (links ?? []).map(({ range }) => line?.translateToString(false, range.start.x - 1, range.end.x) ?? "");
}

function filePaths(terminal: Terminal): ILinkProvider {
  return new FilePathLinkProvider({ terminal, sessionId: "s", postMessage: vi.fn(), platform: "posix" });
}

describe("link ranges on lines with wide characters", () => {
  it.each([
    ["中文前缀 src/app.ts:42:10 后缀", "src/app.ts:42:10"],
    ["音频/配音.wav", "音频/配音.wav"],
    ["👨‍👩‍👧 🎉 src/app.ts done", "src/app.ts"],
    ["e\u0301te\u0301 src/app.ts done", "src/app.ts"],
    ["已生成：out/voice.mp3。", "out/voice.mp3"],
  ])("underlines exactly the path in %s", async (text, expected) => {
    const terminal = await terminalWith(text);
    expect(underlined(terminal, filePaths(terminal))).toEqual([expected]);
  });

  it("covers both cells of a trailing wide character", async () => {
    const terminal = await terminalWith("out/配音");
    let links: ILink[] | undefined;
    filePaths(terminal).provideLinks(1, (result) => {
      links = result;
    });
    expect(links?.[0].range).toEqual({ start: { x: 1, y: 1 }, end: { x: 8, y: 1 } });
  });

  it("maps the continuation row of an indented wrap", async () => {
    const terminal = await terminalWith("Update(/repo/src/lin\r\n    ks音/app.ts)");
    expect(underlined(terminal, filePaths(terminal), 2)).toEqual(["ks音/app.ts"]);
  });

  it("aligns image placeholders and subagent headers", async () => {
    const image = await terminalWith("看图 [Image #1] 谢谢");
    const images = new ImagePlaceholderLinkProvider({
      terminal: image,
      store: { resolveRecent: vi.fn() } as never,
      hoverController: { attachImageHover: vi.fn() } as never,
    });
    expect(underlined(image, images)).toEqual(["[Image #1]"]);

    const header = await terminalWith("⏺ Explore(查找 音频 文件)");
    const subagents = new SubagentLinkProvider({ terminal: header, onActivate: vi.fn() });
    expect(underlined(header, subagents)).toEqual(["Explore(查找 音频 文件)"]);
  });
});
