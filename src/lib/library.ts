import fs from "fs";
import path from "path";
import { configDir } from "./paths";
import { Turn } from "./transcript";

/** A saved transcription: metadata + the final (enhanced, named) turns. */
export interface TranscriptRecord {
  id: string; // YouTube video id (or a fallback slug)
  url?: string;
  title: string;
  uploader?: string;
  channel?: string;
  durationSec?: number;
  speakerCount: number;
  detectedLanguage?: string;
  dgModel: string;
  llm?: string;
  enhanced: boolean;
  createdAt: string;
  turns: Turn[];
}

export function transcriptsDir(): string {
  return path.join(configDir(), "transcripts");
}

function recordPath(id: string): string {
  return path.join(transcriptsDir(), `${sanitize(id)}.json`);
}

function sanitize(id: string): string {
  return id.replace(/[^\w.-]/g, "_").slice(0, 120);
}

/** Extract a YouTube video id from a URL, or return the input unchanged. */
export function resolveId(idOrUrl: string): string {
  const m = idOrUrl.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/);
  return m ? m[1] : idOrUrl.trim();
}

export function saveTranscript(rec: TranscriptRecord): string {
  fs.mkdirSync(transcriptsDir(), { recursive: true, mode: 0o700 });
  const p = recordPath(rec.id);
  fs.writeFileSync(p, JSON.stringify(rec, null, 2) + "\n");
  return p;
}

export function listTranscripts(): TranscriptRecord[] {
  let files: string[];
  try {
    files = fs.readdirSync(transcriptsDir()).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const records: TranscriptRecord[] = [];
  for (const f of files) {
    try {
      records.push(JSON.parse(fs.readFileSync(path.join(transcriptsDir(), f), "utf8")) as TranscriptRecord);
    } catch {
      /* skip corrupt records */
    }
  }
  return records.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function getTranscript(idOrUrl: string): TranscriptRecord | undefined {
  const id = resolveId(idOrUrl);
  try {
    return JSON.parse(fs.readFileSync(recordPath(id), "utf8")) as TranscriptRecord;
  } catch {
    // Fall back to a fuzzy match on id prefix, url, or title.
    const needle = idOrUrl.toLowerCase();
    return listTranscripts().find(
      (r) =>
        r.id === id ||
        r.url === idOrUrl ||
        r.id.startsWith(id) ||
        r.title.toLowerCase().includes(needle),
    );
  }
}

export function removeTranscript(idOrUrl: string): boolean {
  const rec = getTranscript(idOrUrl);
  if (!rec) return false;
  try {
    fs.rmSync(recordPath(rec.id), { force: true });
    return true;
  } catch {
    return false;
  }
}
