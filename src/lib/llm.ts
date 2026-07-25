import { OrbError } from "./errors";
import { Turn } from "./transcript";
import { PROVIDERS, providerFromModel } from "./providers";
import { applyProviderEnv, getCredential, resolveKey } from "./credentials";
import { CLAUDE_OAUTH, getValidClaudeToken } from "./oauth";
import { chatgptResponses, hasChatgptAuth } from "./chatgpt";

export interface LlmMeta {
  title?: string;
  description?: string;
  uploader?: string;
  channel?: string;
}

/** Does an LLM call for this model have credentials available? */
export function hasLlmAuth(model: string): boolean {
  const provider = providerFromModel(model);
  if (provider === "anthropic") {
    const cred = getCredential("anthropic");
    return Boolean(cred) || Boolean(process.env.ANTHROPIC_API_KEY);
  }
  if (provider === "chatgpt") return hasChatgptAuth();
  if (provider === "openai") return Boolean(resolveKey("openai")) || hasChatgptAuth();
  return Boolean(resolveKey(provider));
}

interface Msg {
  role: "system" | "user";
  content: string;
}

/**
 * Call Anthropic's Messages API directly. Supports both subscription OAuth
 * (Authorization: Bearer + oauth beta header, prefixed with the Claude Code
 * identity system block that OAuth tokens require) and plain API keys.
 */
async function anthropicComplete(model: string, system: string, user: string): Promise<string> {
  const bareModel = model.includes("/") ? model.split("/").slice(1).join("/") : model;
  const oauthToken = await getValidClaudeToken();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "anthropic-version": "2023-06-01",
  };

  let systemBlocks: Array<{ type: "text"; text: string }>;
  if (oauthToken) {
    headers.authorization = `Bearer ${oauthToken}`;
    headers["anthropic-beta"] = CLAUDE_OAUTH.betaHeader;
    // Subscription OAuth tokens require the Claude Code identity as the first system block.
    systemBlocks = [
      { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
      { type: "text", text: system },
    ];
  } else {
    const key = resolveKey("anthropic");
    if (!key) throw new OrbError("No Anthropic credentials found.", "Run `orb auth login anthropic --oauth` or set an API key.");
    headers["x-api-key"] = key.key;
    systemBlocks = [{ type: "text", text: system }];
  }

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: bareModel,
      max_tokens: 8192,
      system: systemBlocks,
      messages: [{ role: "user", content: user }],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    const hint = res.status === 401 || res.status === 403
      ? "Re-authenticate: `orb auth login anthropic --oauth`."
      : undefined;
    throw new OrbError(`Anthropic request failed (${res.status}): ${truncate(body, 300)}`, hint);
  }

  const json = (await res.json()) as {
    content?: Array<{ type: string; text?: string }>;
    stop_reason?: string;
  };
  if (json.stop_reason === "refusal") throw new OrbError("Anthropic declined this request (refusal).");
  const text = (json.content ?? [])
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
  if (!text) throw new OrbError("Anthropic returned no text content.");
  return text;
}

/** Call any non-Anthropic provider through LiteLLM. */
async function litellmComplete(model: string, system: string, user: string): Promise<string> {
  const provider = providerFromModel(model);
  applyProviderEnv(provider);
  let completion: (args: unknown) => Promise<unknown>;
  try {
    const mod = (await import("litellm")) as unknown as {
      completion?: typeof completion;
      default?: { completion?: typeof completion };
    };
    completion = (mod.completion ?? mod.default?.completion) as typeof completion;
    if (!completion) throw new Error("completion export not found");
  } catch (e) {
    throw new OrbError(`Failed to load litellm: ${(e as Error).message}`, "Reinstall deps: `npm install`.");
  }
  try {
    const resp = (await completion({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    })) as { choices?: Array<{ message?: { content?: string } }> };
    const content = resp?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content) throw new OrbError("LLM returned no content.");
    return content;
  } catch (e) {
    if (e instanceof OrbError) throw e;
    const label = PROVIDERS[provider]?.label ?? provider;
    throw new OrbError(`LLM request failed (${model}): ${(e as Error).message}`, `Check your ${label} key: \`orb auth status\`.`);
  }
}

async function chatgptComplete(model: string, system: string, user: string): Promise<string> {
  // Strip a provider prefix; default to gpt-5 (the ChatGPT backend only serves
  // the gpt-5 family, not chat-completions models like gpt-4o-mini).
  const bare = model.includes("/") ? model.split("/").slice(1).join("/") : model;
  const target = bare === "openai" || !bare ? "gpt-5" : bare;
  return chatgptResponses(target, system, user);
}

async function complete(model: string, system: string, user: string): Promise<string> {
  const provider = providerFromModel(model);
  if (provider === "anthropic") return anthropicComplete(model, system, user);
  if (provider === "chatgpt") return chatgptComplete(model, system, user);
  // Prefer a real OpenAI API key; fall back to a ChatGPT subscription if that's
  // all we have.
  if (provider === "openai" && !resolveKey("openai") && hasChatgptAuth()) {
    return chatgptComplete(model, system, user);
  }
  return litellmComplete(model, system, user);
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function extractJson<T>(raw: string): T {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : raw;
  const start = body.search(/[[{]/);
  if (start === -1) throw new OrbError("Could not find JSON in LLM response.");
  return JSON.parse(body.slice(start)) as T;
}

/**
 * Infer human speaker names/roles from the video's title, description and a few
 * sample lines per diarized speaker. Non-fatal: returns {} on any failure.
 */
export async function inferSpeakerNames(
  model: string,
  meta: LlmMeta,
  turns: Turn[],
): Promise<Record<string, string>> {
  const speakers = Array.from(new Set(turns.map((t) => t.speaker)));
  if (speakers.length === 0) return {};

  const samples = new Map<string, string[]>();
  for (const t of turns) {
    const arr = samples.get(t.speaker) ?? [];
    if (arr.length < 4) arr.push(t.text.slice(0, 200));
    samples.set(t.speaker, arr);
  }

  const system =
    "You identify who is speaking in a transcript. Using the video's title, description, and channel, map each anonymous diarization label to a real name or a concise role (e.g. \"Jane Doe\", \"Host\", \"Interviewer\"). Only use a real name when the evidence clearly supports it; otherwise use a role or keep the original label. Respond ONLY with a JSON object mapping each label to a string.";
  const user = [
    `Title: ${meta.title ?? ""}`,
    `Channel/uploader: ${meta.channel ?? meta.uploader ?? ""}`,
    `Description:\n${(meta.description ?? "").slice(0, 2000)}`,
    "",
    "Speaker samples:",
    ...speakers.map((s) => `${s}:\n- ${(samples.get(s) ?? []).join("\n- ")}`),
    "",
    `Return JSON mapping exactly these labels: ${JSON.stringify(speakers)}`,
  ].join("\n");

  try {
    const map = extractJson<Record<string, unknown>>(await complete(model, system, user));
    const clean: Record<string, string> = {};
    for (const s of speakers) {
      const v = map[s];
      if (typeof v === "string" && v.trim()) clean[s] = v.trim();
    }
    return clean;
  } catch {
    return {};
  }
}

/**
 * Clean up ASR errors turn-by-turn in chunks, preserving turn count and meaning.
 * If a chunk fails or the model returns a malformed/mismatched array, that
 * chunk's original text is kept — enhancement is best-effort, never destructive.
 */
export async function cleanTurns(
  model: string,
  meta: LlmMeta,
  turns: Turn[],
  onProgress?: (done: number, total: number) => void,
): Promise<Turn[]> {
  const CHUNK = 40;
  const out: Turn[] = [];

  for (let i = 0; i < turns.length; i += CHUNK) {
    const chunk = turns.slice(i, i + CHUNK);
    onProgress?.(Math.min(i + CHUNK, turns.length), turns.length);

    const system =
      "You clean up an automatic speech-to-text transcript. Fix obvious transcription errors, punctuation, capitalization, and clearly misheard words using context. Where a phrase is garbled, infer the most likely intended words. Do NOT invent new content, summarize, translate, add commentary, or change meaning. Preserve each turn one-to-one. Respond ONLY with a JSON array of strings: the cleaned text for each input turn, same order and same length.";
    const user = [
      `Context — title: ${meta.title ?? ""}; channel: ${meta.channel ?? meta.uploader ?? ""}.`,
      "",
      "Turns (JSON array of strings):",
      JSON.stringify(chunk.map((t) => t.text)),
    ].join("\n");

    let cleaned: string[] | null = null;
    try {
      const arr = extractJson<unknown>(await complete(model, system, user));
      if (Array.isArray(arr) && arr.length === chunk.length && arr.every((x) => typeof x === "string")) {
        cleaned = arr as string[];
      }
    } catch {
      cleaned = null;
    }

    chunk.forEach((t, idx) => out.push({ ...t, text: cleaned ? cleaned[idx] : t.text }));
  }

  return out;
}
