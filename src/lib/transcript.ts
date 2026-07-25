import { Utterance } from "./deepgram";

export interface Turn {
  speaker: string;
  text: string;
  start: number;
  end: number;
}

export interface TranscriptMeta {
  title?: string;
  url?: string;
  uploader?: string;
}

/** Collapse consecutive utterances by the same diarized speaker into turns. */
export function groupTurns(utterances: Utterance[]): Turn[] {
  const turns: Turn[] = [];
  for (const u of utterances) {
    const label = `Speaker ${u.speaker}`;
    const last = turns[turns.length - 1];
    if (last && last.speaker === label) {
      last.text += " " + u.text;
      last.end = u.end;
    } else {
      turns.push({ speaker: label, text: u.text, start: u.start, end: u.end });
    }
  }
  return turns;
}

/** Merge adjacent turns that now share a speaker (e.g. after name mapping). */
export function mergeAdjacent(turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  for (const t of turns) {
    const last = out[out.length - 1];
    if (last && last.speaker === t.speaker) {
      last.text += " " + t.text;
      last.end = t.end;
    } else {
      out.push({ ...t });
    }
  }
  return out;
}

function srtTime(sec: number): string {
  const clamp = Math.max(0, sec);
  const h = Math.floor(clamp / 3600);
  const m = Math.floor((clamp % 3600) / 60);
  const s = Math.floor(clamp % 60);
  const ms = Math.round((clamp - Math.floor(clamp)) * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(ms, 3)}`;
}

export function toMarkdown(turns: Turn[], meta?: TranscriptMeta): string {
  const lines: string[] = [];
  if (meta?.title) lines.push(`# ${meta.title}`, "");
  if (meta?.url) lines.push(`_Source: ${meta.url}_`, "");
  for (const t of turns) lines.push(`**${t.speaker}:** ${t.text}`, "");
  return lines.join("\n").trim() + "\n";
}

export function toText(turns: Turn[]): string {
  return turns.map((t) => `${t.speaker}: ${t.text}`).join("\n\n") + "\n";
}

export function toSrt(turns: Turn[]): string {
  return (
    turns
      .map((t, i) => `${i + 1}\n${srtTime(t.start)} --> ${srtTime(t.end)}\n${t.speaker}: ${t.text}`)
      .join("\n\n") + "\n"
  );
}

export function toJson(turns: Turn[], meta?: TranscriptMeta): string {
  return JSON.stringify({ meta, turns }, null, 2) + "\n";
}

export const FORMATS = ["md", "txt", "srt", "json"] as const;
export type Format = (typeof FORMATS)[number];

export function render(format: string, turns: Turn[], meta?: TranscriptMeta): string {
  switch (format) {
    case "txt":
      return toText(turns);
    case "srt":
      return toSrt(turns);
    case "json":
      return toJson(turns, meta);
    case "md":
    default:
      return toMarkdown(turns, meta);
  }
}
