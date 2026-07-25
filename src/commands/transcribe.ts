import fs from "fs";
import path from "path";
import pc from "picocolors";
import { fetchMetadata, downloadAudio } from "../lib/youtube";
import { transcribe } from "../lib/deepgram";
import { groupTurns, mergeAdjacent, render, Turn, FORMATS } from "../lib/transcript";
import { inferSpeakerNames, cleanTurns, hasLlmAuth } from "../lib/llm";
import { resolveKey } from "../lib/credentials";
import { providerFromModel } from "../lib/providers";
import { loadConfig } from "../lib/config";
import { saveTranscript } from "../lib/library";
import { Spinner, success, info, warn } from "../lib/ui";
import { OrbError } from "../lib/errors";

export interface TranscribeCliOpts {
  dgModel?: string;
  llm?: string;
  format?: string;
  language?: string;
  out?: string;
  speakers?: string;
  enhance?: boolean;
  diarize?: boolean;
  keepAudio?: boolean;
  save?: boolean;
}

export async function transcribeCommand(url: string, cli: TranscribeCliOpts): Promise<void> {
  const cfg = loadConfig().transcribe ?? {};
  const dgModel = cli.dgModel ?? cfg.dgModel ?? "nova-3";
  const llm = cli.llm ?? cfg.llm ?? "claude-opus-4-8";
  const format = (cli.format ?? cfg.format ?? "md").toLowerCase();
  const language = cli.language ?? cfg.language;
  const enhance = cli.enhance ?? cfg.enhance ?? true;
  const diarize = cli.diarize ?? cfg.diarize ?? true;

  if (!(FORMATS as readonly string[]).includes(format)) {
    throw new OrbError(`Unknown --format '${format}'.`, `Choose one of: ${FORMATS.join(", ")}`);
  }

  const dgKey = resolveKey("deepgram");
  if (!dgKey) throw new OrbError("No Deepgram credentials found.", "Run: `orb auth login deepgram` (or `orb setup`).");

  // 1. Metadata
  let meta;
  {
    const sp = new Spinner("Fetching video metadata…").start();
    try {
      meta = await fetchMetadata(url);
      sp.stop(pc.green("✓"), `Video: ${pc.bold(meta.title || meta.id)}`);
    } catch (e) {
      sp.fail("Failed to fetch metadata");
      throw e;
    }
  }

  // 2. Audio
  let audioPath: string;
  {
    const sp = new Spinner("Downloading audio…").start();
    try {
      audioPath = await downloadAudio(url, (pct) => sp.update(`Downloading audio… ${pct}%`));
      sp.stop(pc.green("✓"), "Audio downloaded");
    } catch (e) {
      sp.fail("Audio download failed");
      throw e;
    }
  }

  try {
    // 3. Transcription
    let dz;
    {
      const sp = new Spinner(`Transcribing with Deepgram (${dgModel})…`).start();
      try {
        dz = await transcribe(audioPath, { apiKey: dgKey.key, model: dgModel, language, diarize });
        const lang = dz.detectedLanguage ? `, ${dz.detectedLanguage}` : "";
        sp.stop(pc.green("✓"), `Transcribed — ${dz.speakerCount} speaker(s), ${dz.utterances.length} segments${lang}`);
      } catch (e) {
        sp.fail("Transcription failed");
        throw e;
      }
    }
    if (!dz.utterances.length) throw new OrbError("Transcription returned no speech.");

    let turns: Turn[] = groupTurns(dz.utterances);

    // Manual speaker overrides: --speakers "Alice,Bob" → Speaker 0=Alice, 1=Bob
    let nameMap: Record<string, string> = {};
    if (cli.speakers) {
      cli.speakers.split(",").forEach((n, i) => {
        const name = n.trim();
        if (name) nameMap[`Speaker ${i}`] = name;
      });
    }

    // 4. LLM enhancement (speaker inference + cleanup)
    if (enhance) {
      if (!hasLlmAuth(llm)) {
        const provider = providerFromModel(llm);
        const authCmd = provider === "anthropic" ? "orb auth login anthropic --oauth" : `orb auth login ${provider}`;
        warn(`No credentials for '${provider}' (needed by --llm ${llm}); skipping enhancement. Run: ${authCmd}`);
      } else {
        if (!cli.speakers && diarize && dz.speakerCount > 1) {
          const sp = new Spinner(`Identifying speakers (${llm})…`).start();
          const inferred = await inferSpeakerNames(llm, meta, turns);
          nameMap = { ...inferred, ...nameMap };
          const named = Object.values(nameMap);
          sp.stop(pc.green("✓"), named.length ? `Speakers: ${named.join(", ")}` : "Kept default speaker labels");
        }
        const sp = new Spinner(`Enhancing transcript (${llm})…`).start();
        try {
          turns = await cleanTurns(llm, meta, turns, (done, total) =>
            sp.update(`Enhancing transcript… ${done}/${total} segments`),
          );
          sp.stop(pc.green("✓"), "Transcript enhanced");
        } catch (e) {
          sp.fail("Enhancement failed — using raw transcript");
          if (e instanceof OrbError) warn(e.message);
        }
      }
    }

    // Apply names and merge adjacent same-speaker turns.
    if (Object.keys(nameMap).length) {
      turns = turns.map((t) => ({ ...t, speaker: nameMap[t.speaker] ?? t.speaker }));
    }
    turns = mergeAdjacent(turns);

    // 5. Save to the local library (unless --no-save)
    if (cli.save !== false) {
      try {
        const id = meta.id || `t-${Date.now()}`;
        saveTranscript({
          id,
          url: meta.webpageUrl,
          title: meta.title,
          uploader: meta.uploader,
          channel: meta.channel,
          durationSec: dz.durationSec,
          speakerCount: dz.speakerCount,
          detectedLanguage: dz.detectedLanguage,
          dgModel,
          llm: enhance ? llm : undefined,
          enhanced: enhance && hasLlmAuth(llm),
          createdAt: new Date().toISOString(),
          turns,
        });
        info(`Saved to library (id: ${pc.cyan(id)}) — view later with \`orb transcripts show ${id}\``);
      } catch (e) {
        warn(`Could not save to library: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // 6. Output
    const output = render(format, turns, {
      title: meta.title,
      url: meta.webpageUrl,
      uploader: meta.uploader ?? meta.channel,
    });
    if (cli.out) {
      fs.writeFileSync(cli.out, output);
      success(`Wrote ${format.toUpperCase()} transcript → ${cli.out}`);
    } else {
      process.stdout.write(output);
    }
  } finally {
    if (cli.keepAudio) {
      info(`Audio kept at ${audioPath}`);
    } else {
      try {
        fs.rmSync(path.dirname(audioPath), { recursive: true, force: true });
      } catch {
        /* best effort */
      }
    }
  }
}
