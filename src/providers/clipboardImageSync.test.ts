import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALT_V_PASTE, BRACKETED_EMPTY_PASTE, CTRL_V_PASTE, MAX_PASTE_IMAGE_BYTES } from "../shared/imagePasteTrigger";
import {
  CLIPBOARD_PROCESS_TIMEOUT_MS,
  handlePasteClipboardImage,
  handlePasteOsClipboardImage,
  readImageFromOsClipboard,
} from "./clipboardImageSync";

const mocks = vi.hoisted(() => ({
  execFile: vi.fn(),
  spawn: vi.fn(),
  readFileBytesBounded: vi.fn(),
  stat: vi.fn(),
  mkdtemp: vi.fn(),
  writeFile: vi.fn(),
  rm: vi.fn(),
}));

vi.mock("node:child_process", () => ({ execFile: mocks.execFile, spawn: mocks.spawn }));
vi.mock("./readBytesBounded", () => ({ readFileBytesBounded: mocks.readFileBytesBounded }));
vi.mock("node:fs/promises", () => ({
  mkdtemp: mocks.mkdtemp,
  writeFile: mocks.writeFile,
  stat: mocks.stat,
  rm: mocks.rm,
}));

// Default fs/exec behaviour so the OS-clipboard *write* path (exercised by the
// handlePasteClipboardImage tests) resolves without touching the real system.
beforeEach(() => {
  mocks.mkdtemp.mockResolvedValue("/tmp/awt-test");
  mocks.writeFile.mockResolvedValue(undefined);
  mocks.rm.mockResolvedValue(undefined);
  mocks.readFileBytesBounded.mockResolvedValue(new Uint8Array());
  mocks.stat.mockResolvedValue({ isFile: () => true });
  mocks.execFile.mockImplementation((...args: unknown[]) => {
    (args[args.length - 1] as (e: unknown, r: unknown) => void)(null, { stdout: "", stderr: "" });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");

describe("handlePasteClipboardImage", () => {
  const origPlatform = process.platform;
  const origDisplay = process.env.DISPLAY;
  const origWaylandDisplay = process.env.WAYLAND_DISPLAY;
  const setPlatform = (value: string): void => {
    Object.defineProperty(process, "platform", { value });
  };

  beforeEach(() => {
    setPlatform("darwin");
  });

  afterEach(() => {
    setPlatform(origPlatform);
    if (origDisplay === undefined) {
      delete process.env.DISPLAY;
    } else {
      process.env.DISPLAY = origDisplay;
    }
    if (origWaylandDisplay === undefined) {
      delete process.env.WAYLAND_DISPLAY;
    } else {
      process.env.WAYLAND_DISPLAY = origWaylandDisplay;
    }
  });

  it("prepares the CLI-specific PTY trigger after attempting OS clipboard sync", async () => {
    // Codex keys off a fixed Ctrl+V even on macOS.
    await expect(
      handlePasteClipboardImage(
        { tabId: "session-a", mimeType: "image/png", data: PNG_BASE64 },
        { agentKind: "codex", platform: "darwin" },
      ),
    ).resolves.toEqual({ trigger: CTRL_V_PASTE });
  });

  it("uses the OS-native trigger for Claude / unknown sessions", async () => {
    await expect(
      handlePasteClipboardImage(
        { tabId: "session-a", mimeType: "image/png", data: PNG_BASE64 },
        { agentKind: "claude", platform: "darwin" },
      ),
    ).resolves.toEqual({ trigger: BRACKETED_EMPTY_PASTE });
  });

  it("prepares Alt+V for Claude on Windows (Ctrl+V there is a plain paste)", async () => {
    await expect(
      handlePasteClipboardImage(
        { tabId: "session-a", mimeType: "image/png", data: PNG_BASE64 },
        { agentKind: "claude", platform: "win32" },
      ),
    ).resolves.toEqual({ trigger: ALT_V_PASTE });
  });

  it("returns no preparation when the OS clipboard write fails", async () => {
    mocks.mkdtemp.mockRejectedValue(new Error("ENOSPC"));

    await expect(
      handlePasteClipboardImage(
        { tabId: "session-a", mimeType: "image/png", data: PNG_BASE64 },
        { agentKind: "codex", platform: "darwin" },
      ),
    ).resolves.toBeNull();
  });

  it("uses xclip without waiting for its background clipboard owner on Linux X11", async () => {
    setPlatform("linux");
    process.env.DISPLAY = ":1";
    delete process.env.WAYLAND_DISPLAY;
    expect(process.platform).toBe("linux");
    expect(process.env.DISPLAY).toBe(":1");
    const proc = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() }),
      kill: vi.fn(),
    });
    mocks.spawn.mockReturnValue(proc);

    const paste = handlePasteClipboardImage(
      { tabId: "session-a", mimeType: "image/png", data: PNG_BASE64 },
      { platform: "linux" },
    );
    await vi.waitFor(() => expect(proc.listenerCount("close")).toBe(1));
    proc.emit("spawn");
    proc.emit("close", 0);

    await expect(paste).resolves.toEqual({ trigger: CTRL_V_PASTE });
    expect(mocks.mkdtemp).not.toHaveBeenCalled();
    expect(mocks.spawn).toHaveBeenCalledWith("xclip", ["-selection", "clipboard", "-t", "image/png", "-i"], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    expect(proc.stdin.end).toHaveBeenCalledWith(Buffer.from(PNG_BASE64, "base64"));
  });

  it("kills a timed-out Wayland writer but waits for child close before resolving", async () => {
    vi.useFakeTimers();
    setPlatform("linux");
    process.env.WAYLAND_DISPLAY = "wayland-0";
    delete process.env.DISPLAY;
    const proc = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() }),
      kill: vi.fn(),
    });
    mocks.spawn.mockReturnValue(proc);

    const paste = handlePasteClipboardImage(
      { tabId: "session-a", mimeType: "image/png", data: PNG_BASE64 },
      { platform: "linux" },
    );
    proc.emit("spawn");
    let resolved = false;
    void paste.then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(CLIPBOARD_PROCESS_TIMEOUT_MS);
    expect(proc.kill).toHaveBeenCalledTimes(1);
    expect(proc.stdin.destroy).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(false);

    proc.emit("close", null);
    await expect(paste).resolves.toBeNull();
  });

  it("aborts a Wayland writer but keeps the preparation pending until child close", async () => {
    setPlatform("linux");
    process.env.WAYLAND_DISPLAY = "wayland-0";
    delete process.env.DISPLAY;
    const controller = new AbortController();
    const proc = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() }),
      kill: vi.fn(),
    });
    mocks.spawn.mockReturnValue(proc);

    const paste = handlePasteClipboardImage(
      { tabId: "session-a", mimeType: "image/png", data: PNG_BASE64 },
      { platform: "linux", signal: controller.signal },
    );
    proc.emit("spawn");
    let resolved = false;
    void paste.then(() => {
      resolved = true;
    });
    controller.abort();
    await Promise.resolve();
    expect(proc.kill).toHaveBeenCalledTimes(1);
    expect(resolved).toBe(false);

    proc.emit("close", null);
    await expect(paste).resolves.toBeNull();
  });

  it("returns no preparation for malformed or empty image data", async () => {
    await expect(
      handlePasteClipboardImage(
        { tabId: "session-a", mimeType: "image/png", data: "%%%not-base64%%%" },
        { platform: "win32" },
      ),
    ).resolves.toBeNull();
    await expect(handlePasteClipboardImage({ tabId: "", mimeType: "image/png", data: "" })).resolves.toBeNull();
  });

  it("rejects encoded image data above the cap before base64 decode", async () => {
    const oversized = "A".repeat(4 * Math.ceil(MAX_PASTE_IMAGE_BYTES / 3) + 4);
    const bufferFrom = vi.spyOn(Buffer, "from");

    await expect(
      handlePasteClipboardImage({ tabId: "session-a", mimeType: "image/png", data: oversized }),
    ).resolves.toBeNull();
    expect(bufferFrom).not.toHaveBeenCalled();
    expect(mocks.writeFile).not.toHaveBeenCalled();
    bufferFrom.mockRestore();
  });

  it("returns no preparation when decoded image bytes exceed the 20 MiB cap", async () => {
    const oversized = Buffer.alloc(MAX_PASTE_IMAGE_BYTES + 1).toString("base64");

    await expect(
      handlePasteClipboardImage({ tabId: "session-a", mimeType: "image/png", data: oversized }),
    ).resolves.toBeNull();
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });
});

describe("readImageFromOsClipboard", () => {
  const origPlatform = process.platform;
  const FURL_QUERY = "POSIX path of (the clipboard as «class furl»)";
  const setPlatform = (value: string): void => {
    Object.defineProperty(process, "platform", { value });
  };

  afterEach(() => {
    setPlatform(origPlatform);
  });

  it("returns null on Linux (webview captures the blob from its paste event)", async () => {
    setPlatform("linux");
    expect(await readImageFromOsClipboard()).toBeNull();
  });

  it("reads a DIB/CF_BITMAP image from the Windows clipboard via PowerShell", async () => {
    setPlatform("win32");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(null, { stdout: "", stderr: "" });
    });
    mocks.readFileBytesBounded.mockResolvedValue(png);

    const result = await readImageFromOsClipboard();

    expect(result).toEqual({ mimeType: "image/png", data: png.toString("base64") });
    expect(mocks.readFileBytesBounded).toHaveBeenCalledWith("/tmp/awt-test/clip.png", MAX_PASTE_IMAGE_BYTES + 1);
    // execFile(cmd, args, opts, cb) — binary is the first positional arg.
    expect(mocks.execFile.mock.calls[0]?.[0]).toBe("powershell.exe");
    const argv = mocks.execFile.mock.calls[0]?.[1] as string[];
    expect(argv[0]).toBe("-NoProfile");
  });

  it("returns null on Windows when the clipboard holds no image", async () => {
    setPlatform("win32");
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(new Error("exit 1"), null);
    });

    expect(await readImageFromOsClipboard()).toBeNull();
  });

  it("keeps an aborted generated-PNG read pending until the bounded read settles", async () => {
    setPlatform("win32");
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(null, { stdout: "", stderr: "" });
    });
    let finishRead!: (value: Uint8Array) => void;
    mocks.readFileBytesBounded.mockReturnValue(
      new Promise<Uint8Array>((resolve) => {
        finishRead = resolve;
      }),
    );
    const abort = new AbortController();
    const read = readImageFromOsClipboard(abort.signal);
    await vi.waitFor(() => expect(mocks.readFileBytesBounded).toHaveBeenCalledOnce());
    let resolved = false;
    void read.then(() => {
      resolved = true;
    });

    abort.abort();
    await Promise.resolve();
    expect(resolved).toBe(false);

    finishRead(new Uint8Array([1]));
    await expect(read).resolves.toBeNull();
  });

  it("returns null when host-read clipboard bytes exceed the 20 MiB cap", async () => {
    setPlatform("win32");
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(null, { stdout: "", stderr: "" });
    });
    mocks.readFileBytesBounded.mockResolvedValue(Buffer.alloc(MAX_PASTE_IMAGE_BYTES + 1));

    await expect(readImageFromOsClipboard()).resolves.toBeNull();
  });

  it("reads the real file bytes when a copied image FILE is on the clipboard", async () => {
    // The regression: coercing a file-URL to «class PNGf» yields the generic file
    // icon, not the image. We must read the file the pasteboard points to instead.
    setPlatform("darwin");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const filePath = "/Users/me/Desktop/Screenshot at 12.19.53.png";
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1] as string[];
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      if (argv.includes(FURL_QUERY)) {
        cb(null, { stdout: `${filePath}\n`, stderr: "" });
      } else {
        cb(new Error("must not coerce to PNGf when a file-URL is present"), null);
      }
    });
    mocks.readFileBytesBounded.mockResolvedValue(png);

    const result = await readImageFromOsClipboard();

    expect(result).toEqual({ mimeType: "image/png", data: png.toString("base64") });
    expect(mocks.readFileBytesBounded).toHaveBeenCalledWith(filePath, MAX_PASTE_IMAGE_BYTES + 1);
  });

  it("keeps an aborted Finder read pending until the underlying operation settles", async () => {
    setPlatform("darwin");
    const filePath = "/Volumes/stalled/Screenshot.png";
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1] as string[];
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(argv.includes(FURL_QUERY) ? null : new Error("unexpected PNGf fallback"), {
        stdout: argv.includes(FURL_QUERY) ? `${filePath}\n` : "",
        stderr: "",
      });
    });
    let finishRead!: (value: Uint8Array) => void;
    mocks.readFileBytesBounded.mockReturnValue(
      new Promise<Uint8Array>((resolve) => {
        finishRead = resolve;
      }),
    );
    const abort = new AbortController();
    const read = readImageFromOsClipboard(abort.signal);
    await vi.waitFor(() => expect(mocks.readFileBytesBounded).toHaveBeenCalledOnce());
    let resolved = false;
    void read.then(() => {
      resolved = true;
    });

    abort.abort();
    await Promise.resolve();
    expect(resolved).toBe(false);

    finishRead(new Uint8Array([1]));
    await expect(read).resolves.toBeNull();
  });

  it("rejects image-suffixed non-files before bounded reading", async () => {
    setPlatform("darwin");
    const filePath = "/tmp/clipboard.png";
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1] as string[];
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(null, { stdout: argv.includes(FURL_QUERY) ? `${filePath}\n` : "", stderr: "" });
    });
    mocks.stat.mockResolvedValue({ isFile: () => false });

    await expect(readImageFromOsClipboard()).resolves.toBeNull();
    expect(mocks.readFileBytesBounded).not.toHaveBeenCalled();
  });

  it("returns null for a non-image file rather than falling back to its icon", async () => {
    setPlatform("darwin");
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1] as string[];
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      if (argv.includes(FURL_QUERY)) {
        cb(null, { stdout: "/Users/me/notes.txt\n", stderr: "" });
      } else {
        cb(new Error("must not coerce a non-image file"), null);
      }
    });

    expect(await readImageFromOsClipboard()).toBeNull();
    expect(mocks.readFileBytesBounded).not.toHaveBeenCalled();
  });

  it("falls back to «class PNGf» for bitmap clipboard content (no file-URL)", async () => {
    setPlatform("darwin");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    let coerced = false;
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1] as string[];
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      if (argv.includes(FURL_QUERY)) {
        cb(new Error("no file-URL on the clipboard"), null);
      } else {
        coerced = true;
        cb(null, { stdout: "", stderr: "" });
      }
    });
    mocks.readFileBytesBounded.mockResolvedValue(png);

    const result = await readImageFromOsClipboard();

    expect(coerced).toBe(true);
    expect(result).toEqual({ mimeType: "image/png", data: png.toString("base64") });
    expect(mocks.readFileBytesBounded).toHaveBeenCalledWith("/tmp/awt-test/clip.png", MAX_PASTE_IMAGE_BYTES + 1);
  });

  it("resolves to null (never rejects) when the temp dir can't be created", async () => {
    // Guards the mkdtemp-inside-try fix: providers call this as `void .then(...)`
    // with no `.catch`, so a rejection here would surface as an unhandled rejection.
    setPlatform("darwin");
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const argv = args[1] as string[];
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(argv.includes(FURL_QUERY) ? new Error("no file-URL") : null, { stdout: "", stderr: "" });
    });
    mocks.mkdtemp.mockRejectedValue(new Error("EACCES"));

    await expect(readImageFromOsClipboard()).resolves.toBeNull();
  });
});

describe("handlePasteOsClipboardImage", () => {
  const origPlatform = process.platform;
  const setPlatform = (value: string): void => {
    Object.defineProperty(process, "platform", { value });
  };

  afterEach(() => {
    setPlatform(origPlatform);
  });

  it("returns Windows clipboard bytes and the host-selected trigger without re-writing", async () => {
    setPlatform("win32");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(null, { stdout: "", stderr: "" });
    });
    mocks.readFileBytesBounded.mockResolvedValue(png);

    await expect(handlePasteOsClipboardImage("session-a", { agentKind: "claude", platform: "win32" })).resolves.toEqual(
      { mimeType: "image/png", data: png.toString("base64"), trigger: ALT_V_PASTE },
    );
    // Read path only: no second PowerShell SetImage (writeImageToOsClipboard).
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it("returns null when the OS clipboard holds no image", async () => {
    setPlatform("win32");
    mocks.execFile.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (e: unknown, r: unknown) => void;
      cb(new Error("no image"), null);
    });

    await expect(handlePasteOsClipboardImage("session-a")).resolves.toBeNull();
  });
});
