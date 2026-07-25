import fs from "fs";
import pc from "picocolors";
import { listTranscripts, getTranscript, removeTranscript, transcriptsDir } from "../lib/library";
import { render, FORMATS } from "../lib/transcript";
import { copyToClipboard } from "../lib/clipboard";
import { info, success, warn } from "../lib/ui";
import { OrbError } from "../lib/errors";

function renderRecord(idOrUrl: string, format: string): { title: string; output: string } {
  const rec = getTranscript(idOrUrl);
  if (!rec) throw new OrbError(`No saved transcription matching '${idOrUrl}'.`, "List them with: `orb transcripts list`");
  const fmt = format.toLowerCase();
  if (!(FORMATS as readonly string[]).includes(fmt)) {
    throw new OrbError(`Unknown --format '${fmt}'.`, `Choose one of: ${FORMATS.join(", ")}`);
  }
  const output = render(fmt, rec.turns, { title: rec.title, url: rec.url, uploader: rec.uploader ?? rec.channel });
  return { title: rec.title || rec.id, output };
}

function fmtDuration(sec?: number): string {
  if (!sec) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

export function transcriptsListCommand(): void {
  const records = listTranscripts();
  if (!records.length) {
    warn("No saved transcriptions yet. Run: `orb transcribe <url>`");
    return;
  }
  info(`${records.length} transcription(s) in ${transcriptsDir()}`);
  console.log();
  console.log(pc.dim(`  ${"ID".padEnd(13)} ${"DATE".padEnd(10)} ${"SPK".padEnd(3)} ${"LEN".padEnd(6)} TITLE`));
  for (const r of records) {
    const date = r.createdAt.slice(0, 10);
    const id = truncate(r.id, 12).padEnd(13);
    const spk = String(r.speakerCount).padEnd(3);
    const len = fmtDuration(r.durationSec).padEnd(6);
    console.log(`  ${pc.cyan(id)} ${date} ${spk} ${len} ${truncate(r.title || "(untitled)", 50)}`);
  }
  console.log();
  console.log(pc.dim("  Show one:  orb transcripts show <id>   ·   Remove:  orb transcripts rm <id>"));
}

export function transcriptsShowCommand(idOrUrl: string, opts: { format?: string; out?: string }): void {
  const format = (opts.format ?? "md").toLowerCase();
  const { output } = renderRecord(idOrUrl, format);
  if (opts.out) {
    fs.writeFileSync(opts.out, output);
    success(`Wrote ${format.toUpperCase()} → ${opts.out}`);
  } else {
    process.stdout.write(output);
  }
}

export async function transcriptsCopyCommand(idOrUrl: string, opts: { format?: string }): Promise<void> {
  const format = (opts.format ?? "md").toLowerCase();
  const { title, output } = renderRecord(idOrUrl, format);
  await copyToClipboard(output);
  success(`Copied ${format.toUpperCase()} transcript for "${title}" to clipboard (${output.length} chars).`);
}

export function transcriptsRmCommand(idOrUrl: string): void {
  if (removeTranscript(idOrUrl)) success(`Removed transcription '${idOrUrl}'.`);
  else warn(`No saved transcription matching '${idOrUrl}'.`);
}

export function transcriptsPathCommand(): void {
  console.log(transcriptsDir());
}
