import fs from "fs";
import readline from "readline";
import pc from "picocolors";
import { configDir } from "../lib/paths";
import { ensureYtDlp } from "../lib/youtube";
import { getCredential } from "../lib/credentials";
import { loginCommand, statusCommand } from "./auth";
import { info, success, warn, dim } from "../lib/ui";

function ask(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (a) => {
      rl.close();
      resolve(a.trim());
    });
  });
}

async function yesNo(question: string, def = true): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const a = (await ask(`${question} ${def ? "[Y/n] " : "[y/N] "}`)).toLowerCase();
  if (!a) return def;
  return a.startsWith("y");
}

export async function setupCommand(): Promise<void> {
  info(pc.bold("orb setup"));
  const dir = configDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  success(`Central orb folder: ${dir}`);
  dim("  Override anytime by exporting ORB_CONFIG_HOME=/path/to/folder");
  console.log();

  // 1. yt-dlp
  try {
    const v = await ensureYtDlp();
    success(`yt-dlp found (${v})`);
  } catch {
    warn("yt-dlp is not installed — required to fetch YouTube audio.");
    dim("  Install: `brew install yt-dlp` (macOS) or `pipx install yt-dlp`.");
  }
  console.log();

  // 2. Deepgram (required for transcription)
  if (getCredential("deepgram")) {
    success("Deepgram credentials already set.");
  } else if (await yesNo("Add a Deepgram API key now?")) {
    await loginCommand("deepgram", {});
  } else {
    dim("  Later: `orb auth login deepgram`");
  }
  console.log();

  // 3. Claude for LLM enhancement (OAuth reuses your subscription)
  if (getCredential("anthropic")) {
    success("Claude credentials already set.");
  } else if (await yesNo("Sign in to Claude with OAuth (reuse your subscription for LLM cleanup)?")) {
    await loginCommand("anthropic", { oauth: true });
  } else {
    dim("  Later: `orb auth login anthropic --oauth`  (or `orb auth login anthropic` for an API key)");
  }
  console.log();

  info("Current status:");
  statusCommand();
  console.log();
  success("Setup complete. Try:  orb transcribe <youtube-url>");
}
