// src/webview/links/oscLinkHandler.ts — xterm.js linkHandler for OSC 8 hyperlinks.
//
// Modern CLI tools (ripgrep, ls --hyperlink, git, AI coding CLIs, etc.) emit
// OSC 8 hyperlinks (`\x1b]8;;URL\x1b\\label\x1b]8;;\x1b\\`). Without a custom
// `linkHandler`, xterm.js's built-in OscLinkProvider takes precedence over
// WebLinksAddon and falls back to `window.confirm()` + `window.open()`, which
// are silently blocked inside VS Code webviews, and drops `file://` links
// altogether because `allowNonHttpProtocols` defaults to false.
//
// This handler strictly allowlists:
// - `http://` and `https://` → posts `openLink` to the extension host
// - `file://` (empty or `localhost` authority, optional `#L<line>[C<col>]` or
//   `#<line>[:<col>]` fragment) → posts `openFile` to the extension host so
//   `openFileLink` / `expandTildeAndFileUri` applies full path normalization,
//   UNC/NUL guards, and the out-of-workspace confirmation modal.
//
// All other protocols (`javascript:`, `data:`, `command:`, `vscode:`, etc.)
// are silently ignored.

import type { ILinkHandler } from "@xterm/xterm";
import type { OpenFileMessage, WebViewToExtensionMessage } from "../../types/messages";

/** Dependencies for `createOscLinkHandler`. */
export interface OscLinkHandlerDeps {
  /** Source terminal session id attached to `openFile` messages. */
  sessionId: string;
  /** Sends IPC messages from the webview to the extension host. */
  postMessage: (msg: WebViewToExtensionMessage) => void;
}

/** Parsed target extracted from a local `file://` OSC 8 hyperlink. */
export interface ParsedOscFileUri {
  /** Canonical `file:///...` URI (without fragment) for host-side resolution. */
  path: string;
  /** Optional 1-based line number extracted from a recognized hash fragment. */
  line?: number;
  /** Optional 1-based column number extracted from a recognized hash fragment. */
  col?: number;
}

const HTTP_SCHEME_RE = /^https?:\/\//i;
const FILE_SCHEME_RE = /^file:\/\//i;

/** Matches GitHub / VS Code line fragments: `#L10`, `#L10-L20`, `#L10C5`, `#L10C5-L20C8`. */
const LINE_COL_L_HASH_RE = /^#L(\d+)(?:C(\d+))?(?:-L\d+(?:C\d+)?)?$/i;

/** Matches numeric line fragments: `#10`, `#10:5`. */
const LINE_COL_NUM_HASH_RE = /^#(\d+)(?::(\d+))?$/;

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    return undefined;
  }
  return value;
}

/**
 * Validate and normalize a `file://` OSC 8 hyperlink URI into a canonical
 * `file:///...` path plus optional 1-based `line` / `col` coordinates.
 *
 * Returns `undefined` for malformed URIs, remote authorities (UNC defense),
 * query strings, or unrecognized fragments.
 */
export function parseOscFileUri(uri: string): ParsedOscFileUri | undefined {
  if (typeof uri !== "string" || !FILE_SCHEME_RE.test(uri)) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "file:") {
    return undefined;
  }

  // Reject any non-local host to prevent Windows UNC SMB egress before the
  // host-side out-of-workspace confirmation runs. `localhost` is normalized
  // to an empty authority (`file:///...`) so `expandTildeAndFileUri` accepts it.
  if (parsed.hostname !== "" && parsed.hostname.toLowerCase() !== "localhost") {
    return undefined;
  }

  if (parsed.search !== "") {
    return undefined;
  }

  if (parsed.pathname.length === 0 || parsed.pathname === "/") {
    return undefined;
  }

  let line: number | undefined;
  let col: number | undefined;
  if (parsed.hash !== "") {
    const match = LINE_COL_L_HASH_RE.exec(parsed.hash) ?? LINE_COL_NUM_HASH_RE.exec(parsed.hash);
    if (!match) {
      return undefined;
    }
    line = parsePositiveInt(match[1]);
    if (line === undefined) {
      return undefined;
    }
    if (match[2] !== undefined) {
      col = parsePositiveInt(match[2]);
      if (col === undefined) {
        return undefined;
      }
    }
  }

  // Build the canonical URI from WHATWG `parsed.pathname` so unencoded spaces
  // and non-ASCII characters emitted by some CLI tools are strictly
  // percent-encoded before reaching `vscode.Uri.parse(..., true)` on the host.
  const baseUri = `file://${parsed.pathname}`;
  if (!baseUri.startsWith("file:///")) {
    return undefined;
  }

  const result: ParsedOscFileUri = { path: baseUri };
  if (line !== undefined) {
    result.line = line;
  }
  if (col !== undefined) {
    result.col = col;
  }
  return result;
}

/**
 * Create an xterm.js `ILinkHandler` for OSC 8 hyperlinks that routes clicks
 * through the extension host instead of blocked webview globals.
 */
export function createOscLinkHandler(deps: OscLinkHandlerDeps): ILinkHandler {
  return {
    allowNonHttpProtocols: true,
    activate(event: MouseEvent, uri: string): void {
      if (event && event.button !== 0) {
        return;
      }
      event?.preventDefault?.();

      if (typeof uri !== "string" || uri.length === 0) {
        return;
      }

      if (HTTP_SCHEME_RE.test(uri)) {
        deps.postMessage({ type: "openLink", url: uri });
        return;
      }

      if (FILE_SCHEME_RE.test(uri)) {
        const parsed = parseOscFileUri(uri);
        if (!parsed) {
          return;
        }
        const msg: OpenFileMessage = {
          type: "openFile",
          path: parsed.path,
          sessionId: deps.sessionId,
        };
        if (parsed.line !== undefined) {
          msg.line = parsed.line;
        }
        if (parsed.col !== undefined) {
          msg.col = parsed.col;
        }
        deps.postMessage(msg);
      }
    },
  };
}
