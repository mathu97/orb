import fs from "fs";
import readline from "readline";
import pc from "picocolors";
import { configDir } from "../lib/paths";
import { checkDeps, installYtDlp } from "../lib/deps";
import { getCredential } from "../lib/credentials";
import { setConfigValue } from "../lib/config";
import { loginCommand, statusCommand } from "./auth";
import { Spinner, info, success, warn, dim } from "../lib/ui";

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

  // 1. System dependencies (yt-dlp required; ffmpeg optional)
  const deps = await checkDeps();
  const ytdlp = deps.find((d) => d.name === "yt-dlp");
  if (ytdlp?.ok) {
    success(`yt-dlp ready — ${ytdlp.detail}`);
  } else if (await yesNo("yt-dlp is required to fetch YouTube audio. Install it now?")) {
    const sp = new Spinner("Installing yt-dlp…").start();
    try {
      const where = await installYtDlp((msg) => sp.update(msg));
      sp.stop(pc.green("✓"), `Installed yt-dlp → ${where}`);
    } catch (e) {
      sp.fail("yt-dlp install failed");
      warn(e instanceof Error ? e.message : String(e));
      dim("  Try manually: `orb deps install` or https://github.com/yt-dlp/yt-dlp#installation");
    }
  } else {
    dim("  Later: `orb deps install`");
  }
  const ffmpeg = deps.find((d) => d.name === "ffmpeg");
  if (ffmpeg && !ffmpeg.ok) dim("  ffmpeg not found — optional, not needed for transcription.");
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

  // 3. LLM provider for transcript cleanup — pick Claude or OpenAI/ChatGPT.
  info("Choose the LLM for transcript cleanup + speaker identification:");
  console.log(`  ${pc.bold("1")}) Claude   ${pc.dim("— Anthropic API key")}`);
  console.log(`  ${pc.bold("2")}) OpenAI   ${pc.dim("— sign in with your ChatGPT subscription (OAuth)")}`);

  if (!process.stdin.isTTY) {
    dim("  Non-interactive — defaulting to Claude. Add a key later: `orb auth login anthropic`.");
    setConfigValue("transcribe.llm", "claude-opus-4-8");
  } else {
    const choice = (await ask("Pick 1 or 2 [1]: ")).trim() || "1";
    if (choice === "2") {
      if (getCredential("openai")) success("ChatGPT credentials already set.");
      else await loginCommand("openai", { oauth: true });
      setConfigValue("transcribe.llm", "chatgpt/gpt-5");
      success("Default LLM → chatgpt/gpt-5 (your ChatGPT subscription)");
    } else {
      if (getCredential("anthropic")) success("Claude credentials already set.");
      else await loginCommand("anthropic", {});
      setConfigValue("transcribe.llm", "claude-opus-4-8");
      success("Default LLM → claude-opus-4-8 (Anthropic API key)");
    }
  }
  console.log();

  info("Current status:");
  statusCommand();
  console.log();
  success("Setup complete. Try:  orb transcribe <youtube-url>");
}
