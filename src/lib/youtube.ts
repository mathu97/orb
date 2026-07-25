import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { OrbError } from "./errors";
import { resolveYtDlp } from "./deps";

export interface VideoMeta {
  id: string;
  title: string;
  description: string;
  uploader?: string;
  channel?: string;
  duration?: number;
  webpageUrl?: string;
}

const YT_DLP_HINT = "Install it automatically with `orb deps install` (or `orb setup`).";

function notFound(cmd: string): OrbError {
  return new OrbError(
    `'${cmd}' is not installed or not on your PATH.`,
    cmd === "yt-dlp" ? YT_DLP_HINT : undefined,
  );
}

function run(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveYtDlp(), args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", (e: NodeJS.ErrnoException) =>
      e.code === "ENOENT" ? reject(notFound("yt-dlp")) : reject(e),
    );
    child.on("close", (code) => resolve({ stdout, stderr, code: code ?? 0 }));
  });
}

/** Throws a helpful OrbError if yt-dlp is missing. */
export async function ensureYtDlp(): Promise<string> {
  const { stdout, code } = await run(["--version"]);
  if (code !== 0) throw notFound("yt-dlp");
  return stdout.trim();
}

export async function fetchMetadata(url: string): Promise<VideoMeta> {
  const { stdout, stderr, code } = await run(["-J", "--no-playlist", url]);
  if (code !== 0) {
    throw new OrbError("Failed to fetch video metadata.", lastLine(stderr));
  }
  const j = JSON.parse(stdout) as Record<string, unknown>;
  return {
    id: String(j.id ?? ""),
    title: String(j.title ?? ""),
    description: String(j.description ?? ""),
    uploader: j.uploader as string | undefined,
    channel: j.channel as string | undefined,
    duration: j.duration as number | undefined,
    webpageUrl: j.webpage_url as string | undefined,
  };
}

/**
 * Download the best audio-only stream in its native container (no ffmpeg
 * re-encode required). Deepgram accepts webm/opus/m4a/mp3 directly. Returns the
 * path to the downloaded file (inside a fresh temp dir the caller may clean up).
 */
export async function downloadAudio(url: string, onProgress?: (pct: string) => void): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orb-"));
  const outTemplate = path.join(dir, "audio.%(ext)s");
  const args = ["-f", "bestaudio/best", "--no-playlist", "-o", outTemplate, "--newline", url];

  const child = spawn(resolveYtDlp(), args, { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d.toString()));
  if (onProgress) {
    child.stdout.on("data", (d) => {
      const m = d.toString().match(/\[download\]\s+([\d.]+)%/);
      if (m) onProgress(m[1]);
    });
  }

  const code: number = await new Promise((resolve, reject) => {
    child.on("error", (e: NodeJS.ErrnoException) =>
      e.code === "ENOENT" ? reject(notFound("yt-dlp")) : reject(e),
    );
    child.on("close", (c) => resolve(c ?? 0));
  });

  if (code !== 0) throw new OrbError("Audio download failed.", lastLine(stderr));

  const file = fs.readdirSync(dir).find((f) => f.startsWith("audio."));
  if (!file) throw new OrbError("Audio download produced no file.");
  return path.join(dir, file);
}

function lastLine(s: string): string | undefined {
  const lines = s.trim().split("\n").filter(Boolean);
  return lines.length ? lines[lines.length - 1] : undefined;
}
