import pc from "picocolors";
import { checkDeps, installYtDlp } from "../lib/deps";
import { Spinner, success, info, warn } from "../lib/ui";

export async function depsCheckCommand(): Promise<void> {
  const statuses = await checkDeps();
  info("Dependency status:");
  for (const d of statuses) {
    const mark = d.ok ? pc.green("✓") : d.required ? pc.red("✗") : pc.yellow("•");
    const tag = d.required ? "" : pc.dim(" (optional)");
    console.log(`  ${mark} ${d.name.padEnd(8)} ${d.detail}${tag}`);
  }
  const missingRequired = statuses.filter((d) => d.required && !d.ok);
  if (missingRequired.length) {
    warn(`Missing required: ${missingRequired.map((d) => d.name).join(", ")}. Run \`orb deps install\`.`);
    process.exitCode = 1;
  }
}

export async function depsInstallCommand(): Promise<void> {
  const statuses = await checkDeps();
  const ytdlp = statuses.find((d) => d.name === "yt-dlp");
  if (ytdlp?.ok) {
    success(`yt-dlp already installed — ${ytdlp.detail}`);
  } else {
    const sp = new Spinner("Installing yt-dlp…").start();
    try {
      const where = await installYtDlp((msg) => sp.update(msg));
      sp.stop(pc.green("✓"), `Installed yt-dlp → ${where}`);
    } catch (e) {
      sp.fail("yt-dlp install failed");
      throw e;
    }
  }
  const ffmpeg = statuses.find((d) => d.name === "ffmpeg");
  if (ffmpeg && !ffmpeg.ok) {
    info("ffmpeg is optional and not required for transcription — skipping.");
  }
  success("Dependencies ready.");
}
