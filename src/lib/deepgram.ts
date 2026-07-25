import fs from "fs";
import { createClient } from "@deepgram/sdk";
import { OrbError } from "./errors";

export interface Utterance {
  speaker: number;
  text: string;
  start: number;
  end: number;
}

export interface DiarizedTranscript {
  utterances: Utterance[];
  speakerCount: number;
  detectedLanguage?: string;
  durationSec?: number;
}

export interface DeepgramOptions {
  apiKey: string;
  model: string;
  language?: string;
  diarize: boolean;
}

export async function transcribe(audioPath: string, opts: DeepgramOptions): Promise<DiarizedTranscript> {
  const deepgram = createClient(opts.apiKey);
  const buffer = fs.readFileSync(audioPath);

  const { result, error } = await deepgram.listen.prerecorded.transcribeFile(buffer, {
    model: opts.model,
    smart_format: true,
    punctuate: true,
    diarize: opts.diarize,
    utterances: opts.diarize,
    ...(opts.language ? { language: opts.language } : { detect_language: true }),
  });

  if (error) {
    const msg = (error as { message?: string }).message ?? String(error);
    throw new OrbError(`Deepgram transcription failed: ${msg}`, "Check your key with `orb auth status`.");
  }

  const res = result as unknown as {
    results?: {
      utterances?: Array<{ speaker?: number; transcript: string; start: number; end: number }>;
      channels?: Array<{ alternatives?: Array<{ transcript?: string }>; detected_language?: string }>;
    };
    metadata?: { duration?: number };
  };

  const durationSec = res?.metadata?.duration;
  const detectedLanguage = res?.results?.channels?.[0]?.detected_language;

  if (opts.diarize && res?.results?.utterances?.length) {
    const utterances: Utterance[] = res.results.utterances.map((u) => ({
      speaker: u.speaker ?? 0,
      text: u.transcript,
      start: u.start,
      end: u.end,
    }));
    return {
      utterances,
      speakerCount: new Set(utterances.map((u) => u.speaker)).size,
      detectedLanguage,
      durationSec,
    };
  }

  // No diarization (or none returned): single block.
  const text = res?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "";
  return {
    utterances: text ? [{ speaker: 0, text, start: 0, end: durationSec ?? 0 }] : [],
    speakerCount: text ? 1 : 0,
    detectedLanguage,
    durationSec,
  };
}
