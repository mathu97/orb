import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { configDir } from "./paths";
import { OrbError } from "./errors";

/**
 * System dependencies orb needs at runtime. Node packages come with
 * `npm install`; this module handles external binaries — currently just yt-dlp,
 * which we install as a self-contained standalone binary (no Homebrew, Python,
 * or sudo required) into the central orb folder.
 */

export function binDir(): string {
  return path.join(configDir(), "bin");
}

function localYtDlpPath(): string {
  return path.join(binDir(), process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
}

/** Path orb should invoke for yt-dlp: the orb-managed binary if present, else PATH. */
export function resolveYtDlp(): string {
  const local = localYtDlpPath();
  return fs.existsSync(local) ? local : "yt-dlp";
}

/** Run a binary and return its exit code + output; rejects with ENOENT info. */
function run(bin: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 0, stdout, stderr }));
  });
}

/** Return the installed yt-dlp version, or null if it isn't runnable. */
export async function ytDlpVersion(): Promise<string | null> {
  try {
    const { code, stdout } = await run(resolveYtDlp(), ["--version"]);
    return code === 0 ? stdout.trim() : null;
  } catch {
    return null;
  }
}

/** GitHub release asset name for the current platform/arch. */
function ytDlpAsset(): string {
  const { platform, arch } = process;
  if (platform === "darwin") return "yt-dlp_macos"; // universal2, self-contained
  if (platform === "win32") return "yt-dlp.exe";
  if (platform === "linux") {
    if (arch === "arm64") return "yt-dlp_linux_aarch64";
    if (arch === "x64") return "yt-dlp_linux";
    if (arch === "arm") return "yt-dlp_linux_armv7l";
  }
  throw new OrbError(
    `No prebuilt yt-dlp binary for ${platform}/${arch}.`,
    "Install it manually: https://github.com/yt-dlp/yt-dlp#installation",
  );
}

/**
 * Download the standalone yt-dlp binary into the orb folder and mark it
 * executable. Returns the installed path. Idempotent — overwrites any existing
 * orb-managed copy (use for install and upgrade).
 */
export async function installYtDlp(onStatus?: (msg: string) => void): Promise<string> {
  const asset = ytDlpAsset();
  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  const dest = localYtDlpPath();

  onStatus?.(`Downloading yt-dlp (${asset})…`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new OrbError(`Failed to download yt-dlp (${res.status}).`, `URL: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());

  fs.mkdirSync(binDir(), { recursive: true, mode: 0o755 });
  const tmp = dest + ".tmp";
  fs.writeFileSync(tmp, buf);
  fs.chmodSync(tmp, 0o755);
  fs.renameSync(tmp, dest);

  onStatus?.("Verifying yt-dlp…");
  const { code, stdout, stderr } = await run(dest, ["--version"]);
  if (code !== 0) {
    throw new OrbError("yt-dlp downloaded but failed to run.", stderr.trim() || undefined);
  }
  return `${dest} (v${stdout.trim()})`;
}

export interface DepStatus {
  name: string;
  required: boolean;
  ok: boolean;
  detail: string;
  installable: boolean;
}

/** Report the status of every external dependency orb cares about. */
export async function checkDeps(): Promise<DepStatus[]> {
  const out: DepStatus[] = [];

  const ytv = await ytDlpVersion();
  const local = fs.existsSync(localYtDlpPath());
  out.push({
    name: "yt-dlp",
    required: true,
    ok: ytv !== null,
    detail: ytv ? `v${ytv}${local ? " (orb-managed)" : " (on PATH)"}` : "not found",
    installable: true,
  });

  // ffmpeg is optional — orb sends native audio to Deepgram and never re-encodes.
  let ffmpeg = false;
  try {
    ffmpeg = (await run("ffmpeg", ["-version"])).code === 0;
  } catch {
    ffmpeg = false;
  }
  out.push({
    name: "ffmpeg",
    required: false,
    ok: ffmpeg,
    detail: ffmpeg ? "found" : "not found (optional — not needed for transcription)",
    installable: false,
  });

  return out;
}
