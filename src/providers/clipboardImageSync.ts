// Extension-host: mirror a pasted image into the OS clipboard so PTY children
// (Claude Code, Codex, Grok) can read it via arboard/xclip/wl-paste.

import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { getImagePastePtyTrigger, MAX_PASTE_IMAGE_BYTES } from "../shared/imagePasteTrigger";
import { readFileBytesBounded } from "./readBytesBounded";

const execFileAsync = promisify(execFile);

function fileExtensionForMime(mimeType: string): string {
  if (mimeType.includes("png")) {
    return "png";
  }
  if (mimeType.includes("jpeg") || mimeType.includes("jpg")) {
    return "jpg";
  }
  if (mimeType.includes("gif")) {
    return "gif";
  }
  if (mimeType.includes("webp")) {
    return "webp";
  }
  return "img";
}

export const CLIPBOARD_PROCESS_TIMEOUT_MS = 2_000;
const MAX_PASTE_IMAGE_BASE64_CHARS = 4 * Math.ceil(MAX_PASTE_IMAGE_BYTES / 3);

function writeClipboardWithProcess(
  command: "wl-copy" | "xclip",
  args: string[],
  data: Buffer,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(command, args, { stdio: ["pipe", "ignore", "ignore"] });
    } catch {
      resolve(false);
      return;
    }

    const stdin = proc.stdin!;
    let settled = false;
    let spawned = false;
    let terminating = false;
    const settle = (ok: boolean): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", terminate);
      resolve(ok);
    };
    const terminate = (): void => {
      if (settled || terminating) {
        return;
      }
      terminating = true;
      try {
        stdin.destroy();
      } catch {
        // Child close remains the settlement witness.
      }
      try {
        proc.kill();
      } catch {
        // Child close remains the settlement witness.
      }
    };
    const timeout = setTimeout(terminate, CLIPBOARD_PROCESS_TIMEOUT_MS);
    timeout.unref?.();

    proc.once("spawn", () => {
      spawned = true;
    });
    proc.once("error", () => {
      if (!spawned) {
        settle(false);
        return;
      }
      terminate();
    });
    proc.once("close", (code) => settle(!terminating && code === 0));
    stdin.once("error", terminate);
    signal?.addEventListener("abort", terminate, { once: true });
    if (signal?.aborted) {
      terminate();
    }
    stdin.end(data);
  });
}

function writeWlCopy(mimeType: string, data: Buffer, signal?: AbortSignal): Promise<boolean> {
  return writeClipboardWithProcess("wl-copy", ["--type", mimeType], data, signal);
}

/**
 * xclip forks into a clipboard-owner process by default. Give the launcher no
 * inherited output pipes and wait for child close, including after timeout.
 */
function writeXclip(mimeType: string, data: Buffer, signal?: AbortSignal): Promise<boolean> {
  return writeClipboardWithProcess("xclip", ["-selection", "clipboard", "-t", mimeType, "-i"], data, signal);
}

async function writeLinuxClipboard(mimeType: string, data: Buffer, signal?: AbortSignal): Promise<boolean> {
  if (process.env.WAYLAND_DISPLAY) {
    if (await writeWlCopy(mimeType, data, signal)) {
      return true;
    }
  }

  if (process.env.DISPLAY && !signal?.aborted) {
    if (await writeXclip(mimeType, data, signal)) {
      return true;
    }
  }

  return false;
}

async function writeDarwinClipboard(tmpPath: string, signal?: AbortSignal): Promise<boolean> {
  try {
    await execFileAsync("osascript", ["-e", `set the clipboard to (read (POSIX file "${tmpPath}") as «class PNGf»)`], {
      timeout: 2000,
      signal,
    });
    return true;
  } catch {
    return false;
  }
}

// Known limitation: `Clipboard::SetImage` places a Bitmap/DIB, which carries no
// alpha — a CLI reading it back via arboard loses PNG transparency. Acceptable
// for the current CLIs; switch to a `PNG` DataObject format if fidelity matters.
async function writeWindowsClipboard(tmpPath: string, signal?: AbortSignal): Promise<boolean> {
  const ps = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "Add-Type -AssemblyName System.Drawing",
    "$img = [System.Drawing.Image]::FromFile($env:AWT_CLIP_PATH)",
    "[System.Windows.Forms.Clipboard]::SetImage($img)",
    "$img.Dispose()",
  ].join("; ");
  try {
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
      env: { ...process.env, AWT_CLIP_PATH: tmpPath },
      timeout: 5000,
      signal,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Write image bytes to the OS clipboard. Returns false when the operation did
 * not establish clipboard ownership; callers must not retain a PTY trigger.
 */
export async function writeImageToOsClipboard(mimeType: string, data: Buffer, signal?: AbortSignal): Promise<boolean> {
  if (data.length === 0) {
    return false;
  }

  const normalizedMime = mimeType.trim() || "image/png";
  if (process.platform === "linux") {
    try {
      return await writeLinuxClipboard(normalizedMime, data, signal);
    } catch {
      return false;
    }
  }

  let dir: string | undefined;
  try {
    // Private per-write dir (mkdtemp is 0700) instead of a predictable name in the
    // shared tmpdir — closes the symlink-swap race on multi-user /tmp (CWE-377).
    // Inside the try so an fs failure (ENOSPC/EMFILE/EACCES) resolves to false
    // instead of escaping as an unhandled rejection.
    signal?.throwIfAborted();
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "awt-clipboard-"));
    signal?.throwIfAborted();
    const tmpPath = path.join(dir, `image.${fileExtensionForMime(normalizedMime)}`);
    switch (process.platform) {
      case "darwin":
        await fs.writeFile(tmpPath, data);
        return await writeDarwinClipboard(tmpPath, signal);
      case "win32":
        await fs.writeFile(tmpPath, data);
        return await writeWindowsClipboard(tmpPath, signal);
      default:
        return false;
    }
  } catch {
    return false;
  } finally {
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  heif: "image/heif",
};

function imageMimeFromPath(filePath: string): string | null {
  const ext = path.extname(filePath).slice(1).toLowerCase();
  return IMAGE_MIME_BY_EXT[ext] ?? null;
}

/**
 * POSIX path of a single image FILE on the clipboard (a Finder Cmd+C), or null.
 * Coercing such a file-URL to «class PNGf» yields the generic file ICON, not the
 * image — so we must read the file's real bytes instead.
 */
async function readDarwinClipboardFileUrl(signal?: AbortSignal): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("osascript", ["-e", "POSIX path of (the clipboard as «class furl»)"], {
      timeout: 2000,
      signal,
    });
    const filePath = stdout.trim();
    return filePath.length > 0 ? filePath : null;
  } catch {
    // No file-URL on the clipboard (bitmap image, text, or multiple files).
    return null;
  }
}

async function readDarwinClipboardPngf(signal?: AbortSignal): Promise<Buffer | null> {
  let dir: string | undefined;
  try {
    // mkdtemp inside the try: a rejection here must resolve to "no image", not
    // escape as an unhandled rejection on the host (callers use void .then).
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "awt-clipread-"));
    const tmpPath = path.join(dir, "clip.png");
    // `the clipboard as «class PNGf»` coerces any pasteboard bitmap (incl. TIFF
    // screenshots) to PNG, and throws when the clipboard holds no image — which
    // is exactly our "is there an image?" probe.
    await execFileAsync(
      "osascript",
      [
        "-e",
        `set f to open for access (POSIX file "${tmpPath}") with write permission`,
        "-e",
        "set eof f to 0",
        "-e",
        "write (the clipboard as «class PNGf») to f",
        "-e",
        "close access f",
      ],
      { timeout: 2000, signal },
    );
    signal?.throwIfAborted();
    const bytes = await readFileBytesBounded(tmpPath, MAX_PASTE_IMAGE_BYTES + 1);
    signal?.throwIfAborted();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PASTE_IMAGE_BYTES) {
      return null;
    }
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } catch {
    // No image on the clipboard, or osascript unavailable.
    return null;
  } finally {
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

async function readDarwinClipboardImage(signal?: AbortSignal): Promise<{ mimeType: string; buffer: Buffer } | null> {
  // Prefer a copied image FILE: the pasteboard holds a file-URL, and coercing it
  // to «class PNGf» would give the generic file icon rather than the content.
  const filePath = await readDarwinClipboardFileUrl(signal);
  if (filePath) {
    const mimeType = imageMimeFromPath(filePath);
    if (!mimeType) {
      // A non-image file — don't fall back to the generic icon.
      return null;
    }
    try {
      signal?.throwIfAborted();
      const stat = await fs.stat(filePath);
      signal?.throwIfAborted();
      if (!stat.isFile()) {
        return null;
      }
      const bytes = await readFileBytesBounded(filePath, MAX_PASTE_IMAGE_BYTES + 1);
      signal?.throwIfAborted();
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_PASTE_IMAGE_BYTES) {
        return null;
      }
      const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { mimeType, buffer };
    } catch {
      return null;
    }
  }
  // Bitmap clipboard content (screenshot-to-clipboard, copy-image-in-browser):
  // «class PNGf» coercion is the correct read here.
  const buffer = await readDarwinClipboardPngf(signal);
  return buffer ? { mimeType: "image/png", buffer } : null;
}

async function readWindowsClipboardImage(signal?: AbortSignal): Promise<Buffer | null> {
  let dir: string | undefined;
  try {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "awt-clipread-"));
    const tmpPath = path.join(dir, "clip.png");
    const ps = [
      "Add-Type -AssemblyName System.Windows.Forms",
      "Add-Type -AssemblyName System.Drawing",
      "if (-not [System.Windows.Forms.Clipboard]::ContainsImage()) { exit 1 }",
      "$img = [System.Windows.Forms.Clipboard]::GetImage()",
      "$img.Save($env:AWT_CLIP_PATH, [System.Drawing.Imaging.ImageFormat]::Png)",
      "$img.Dispose()",
    ].join("; ");
    await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
      env: { ...process.env, AWT_CLIP_PATH: tmpPath },
      timeout: 5000,
      signal,
    });
    signal?.throwIfAborted();
    const bytes = await readFileBytesBounded(tmpPath, MAX_PASTE_IMAGE_BYTES + 1);
    signal?.throwIfAborted();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_PASTE_IMAGE_BYTES) {
      return null;
    }
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  } catch {
    return null;
  } finally {
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

/**
 * Read the current OS clipboard image. Needed when the webview Clipboard API can't
 * see the image (macOS Ctrl+V TIFF/screenshot formats; Windows DIB/CF_BITMAP that
 * never surfaces as `image/*` in the webview paste event). Returns null when no
 * image is present or the platform isn't supported here (Linux: webview probe).
 */
export async function readImageFromOsClipboard(
  signal?: AbortSignal,
): Promise<{ mimeType: string; data: string } | null> {
  let buffer: Buffer | null = null;
  let mimeType = "image/png";

  if (process.platform === "darwin") {
    const result = await readDarwinClipboardImage(signal);
    if (!result) {
      return null;
    }
    buffer = result.buffer;
    mimeType = result.mimeType;
  } else if (process.platform === "win32") {
    buffer = await readWindowsClipboardImage(signal);
  } else {
    return null;
  }

  if (!buffer || buffer.length === 0 || buffer.length > MAX_PASTE_IMAGE_BYTES) {
    return null;
  }
  return { mimeType, data: buffer.toString("base64") };
}

/**
 * Host-read fallback when the webview paste event has no image/* and no text
 * (Windows DIB/CF_BITMAP). It reads the already-present OS clipboard image and
 * prepares the host-selected trigger for the originating webview to commit.
 *
 * Does NOT re-write the image to the OS clipboard — it is already there (we
 * just read it). Re-writing would spawn a second PowerShell on Windows for no
 * functional gain and made image paste noticeably slower.
 */
export async function handlePasteOsClipboardImage(
  tabId: string,
  context: PasteClipboardImageContext = {},
): Promise<PreparedOsClipboardImage | null> {
  if (!tabId) {
    return null;
  }
  const img = await readImageFromOsClipboard(context.signal);
  if (!img?.data) {
    return null;
  }
  const platform = context.platform ?? process.platform;
  return { ...img, trigger: getImagePastePtyTrigger(context.agentKind, platform) };
}

export interface PasteClipboardImagePayload {
  tabId: string;
  mimeType: string;
  data: string;
}

export interface PasteClipboardImageContext {
  /** Running CLI in this session, when it is a vault agent launch. */
  agentKind?: string;
  /** Platform of the extension host (where the CLI runs). Picks the PTY trigger. */
  platform?: NodeJS.Platform;
  /** Queue-owned cancellation for the active physical clipboard operation. */
  signal?: AbortSignal;
}

/** A successful webview-captured image preparation. */
export interface PreparedClipboardImage {
  trigger: string;
}

/** A successful Windows OS-clipboard image preparation. */
export interface PreparedOsClipboardImage {
  mimeType: string;
  data: string;
  trigger: string;
}

/**
 * Mirror a webview-captured image to the OS clipboard and prepare the PTY paste
 * trigger for the originating webview to commit. The trigger is resolved from
 * the CLI + host platform (Codex/OpenCode need Ctrl+V even on macOS; Claude uses
 * its OS-native signal) — never from the webview.
 */
export async function handlePasteClipboardImage(
  payload: PasteClipboardImagePayload,
  context: PasteClipboardImageContext = {},
): Promise<PreparedClipboardImage | null> {
  const { tabId, data } = payload;
  if (!tabId || !data || data.length > MAX_PASTE_IMAGE_BASE64_CHARS) {
    return null;
  }

  const trimmed = data.trim();
  if (!trimmed || trimmed.length > MAX_PASTE_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/]*={0,2}$/.test(trimmed)) {
    return null;
  }

  const buffer = Buffer.from(trimmed, "base64");
  if (buffer.length === 0 || buffer.length > MAX_PASTE_IMAGE_BYTES) {
    return null;
  }

  const mimeType = payload.mimeType?.trim() || "image/png";
  if (!(await writeImageToOsClipboard(mimeType, buffer, context.signal))) {
    return null;
  }

  const platform = context.platform ?? process.platform;
  return { trigger: getImagePastePtyTrigger(context.agentKind, platform) };
}
