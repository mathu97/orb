# orb

Mathu's personal CLI toolbox. First tool: turn a **YouTube video into a clean,
speaker-attributed transcript** using [Deepgram](https://deepgram.com) for
transcription + speaker diarization and an LLM (via [LiteLLM](https://litellm.ai),
or your **Claude subscription over OAuth**) to fix ASR errors and infer who's
speaking from the video's title/description.

```
orb transcribe https://www.youtube.com/watch?v=…
```

## Features

- **Speaker diarization** — Deepgram labels each speaker; the transcript is grouped into turns.
- **LLM cleanup** — a second pass fixes mis-heard words, punctuation, and capitalization using the video context. Never invents content; falls back to the raw transcript if a chunk fails.
- **Speaker identification** — infers real names/roles from the video title, description, and channel (override with `--speakers "Alice,Bob"`).
- **Bring your own model** — any LiteLLM model via `--llm` (`openai/gpt-4o-mini`, `gemini/…`, `groq/…`, …). Default is `claude-opus-4-8`.
- **Reuse your Claude subscription** — `orb auth login anthropic --oauth` signs in with Claude (the same OAuth flow Claude Code uses) so the LLM step runs on your plan, not a metered API key.
- **Secure local credentials** — keys/tokens live in `~/.config/orb/credentials.json` (chmod `600`), never in the repo or env files. Env vars (`DEEPGRAM_API_KEY`, `ANTHROPIC_API_KEY`, …) are honored as a fallback.
- **Output formats** — `md` (default), `txt`, `srt`, `json`. Prints to stdout (pipe-friendly) or `--out file`.
- **Local library** — every transcription (metadata + turns) is saved to the orb folder; browse and re-export them anytime with `orb ls` / `orb transcripts show <id>` (no re-transcribing). `--no-save` opts out.
- **QoL** — spinners/progress on stderr, grouped colored `--help`, "did you mean?" suggestions, shell completion, and an `orb setup` onboarding flow.

## Install

Requires only **Node ≥ 18**. orb installs its one external dependency
(**[yt-dlp](https://github.com/yt-dlp/yt-dlp)**, for fetching audio + metadata)
for you — a self-contained standalone binary dropped into the orb folder, so you
don't need Homebrew, Python, or sudo. `ffmpeg` is **not** required (audio is sent
to Deepgram in its native container).

```bash
git clone https://github.com/mathu97/orb && cd orb
npm install                # installs node deps + builds
npm link                   # puts `orb` on your PATH
orb setup                  # installs yt-dlp + stores credentials
```

Manage the external binary directly if you like:

```bash
orb deps check             # show dependency status
orb deps install           # download/upgrade the self-contained yt-dlp
```

## Setup

```bash
orb setup
```

Walks you through the central orb folder, checks `yt-dlp`, and stores credentials:

- **Deepgram** (required): `orb auth login deepgram` — paste an API key from the Deepgram console.
- **Claude** (for LLM enhancement): `orb auth login anthropic --oauth` — opens your browser, you approve, paste the code back. orb refreshes the token automatically. Prefer a key? `orb auth login anthropic`.

Check anytime with `orb auth status`.

## Usage

```bash
# Markdown transcript to stdout
orb transcribe https://youtu.be/VIDEO

# Subtitles to a file
orb transcribe https://youtu.be/VIDEO -f srt -o talk.srt

# Raw diarized transcript, no LLM pass
orb transcribe https://youtu.be/VIDEO --no-enhance

# Name the speakers yourself, force English, use a cheaper model
orb transcribe https://youtu.be/VIDEO --speakers "Host,Guest" -l en --llm openai/gpt-4o-mini
```

### `orb transcribe <url>` options

| Flag | Description |
| --- | --- |
| `--dg-model <model>` | Deepgram model (default `nova-3`) |
| `--llm <model>` | LiteLLM model for enhancement (default `claude-opus-4-8`) |
| `-f, --format <fmt>` | `md` \| `txt` \| `srt` \| `json` |
| `-o, --out <file>` | write to a file instead of stdout |
| `-l, --language <code>` | force a language (default: auto-detect) |
| `--speakers <names>` | comma-separated names in diarization order |
| `--no-enhance` | skip the LLM cleanup / speaker-ID pass |
| `--no-diarize` | disable speaker diarization |
| `--keep-audio` | keep the downloaded audio file |

## Your transcript library

Every run is saved (metadata + speaker-attributed turns) under the orb folder, so
you can find and re-export past transcripts without re-transcribing.

```bash
orb ls                              # list all saved transcriptions (id, date, speakers, length, title)
orb transcripts show <id>           # print one as markdown (accepts id, url, or a title fragment)
orb transcripts show <id> -f srt -o talk.srt   # re-export in any format
orb transcripts copy <id>           # copy one to the system clipboard (-f for format)
orb transcripts rm <id>             # delete one
orb transcripts path                # where they live
```

Records are JSON at `~/.config/orb/transcripts/<video-id>.json`. Skip saving a run
with `orb transcribe <url> --no-save`.

## Configuration

Defaults live in the central orb folder (see `orb config path`). Override the
folder with `ORB_CONFIG_HOME`.

```bash
orb config set transcribe.format srt
orb config set transcribe.llm openai/gpt-4o-mini
orb config list
```

Precedence: command-line flag → config file → built-in default.

## Auth model

| Provider | Method | Command |
| --- | --- | --- |
| Deepgram | API key | `orb auth login deepgram` |
| Anthropic / Claude | API key | `orb auth login anthropic` |
| OpenAI / ChatGPT | **OAuth (subscription, experimental)** or API key | `orb auth login openai --oauth` / `orb auth login openai` |
| Gemini, Groq, Mistral, DeepSeek, xAI, OpenRouter, Cohere | API key (LiteLLM) | `orb auth login <provider>` |

`orb setup` asks you to pick **Claude** (Anthropic API key) or **OpenAI** (ChatGPT
subscription) for the cleanup step and saves it as your default.

**ChatGPT subscription reuse (experimental):** `orb auth login openai --oauth` signs
in with your ChatGPT plan using Codex's "Sign in with ChatGPT" flow; `--llm
chatgpt/gpt-5` then routes cleanup through the ChatGPT-backend Responses API. It's
undocumented/experimental and subject to OpenAI's terms.

> Claude subscription OAuth was removed — Anthropic's public-client authorize flow
> stopped accepting third-party requests ("Invalid request format"), so Claude is
> API-key only for now.

Credentials are stored at `~/.config/orb/credentials.json` (`600`). The
Anthropic path is also OAuth-extensible: the store keeps refresh tokens and
renews them automatically.

> The Claude OAuth path reuses your personal Claude plan for inference (the same
> credential Claude Code uses). Use it in accordance with Anthropic's terms.

## Shell completion

```bash
eval "$(orb completion zsh)"    # or bash; fish: orb completion fish | source
```

## How it works

```
yt-dlp (audio + metadata)
        │
        ▼
Deepgram nova-3  ──►  diarized utterances ──► grouped into speaker turns
        │
        ▼
LLM (Claude via OAuth, or any LiteLLM model)
   • infer speaker names from title/description
   • fix ASR errors turn-by-turn (chunked, non-destructive)
        │
        ▼
render → md | txt | srt | json  → stdout or --out
```

## License

MIT
