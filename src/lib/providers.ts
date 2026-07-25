export interface ProviderInfo {
  id: string;
  label: string;
  /** Env var LiteLLM (or our Deepgram client) reads for this provider's key. */
  envVar: string;
  /** Whether Claude-subscription OAuth is offered in addition to API keys. */
  oauth?: boolean;
}

/**
 * Known providers. Deepgram is used by our transcription client; the rest are
 * LLM providers routed through LiteLLM (except Anthropic, which we call directly
 * so we can support subscription OAuth).
 */
export const PROVIDERS: Record<string, ProviderInfo> = {
  deepgram: { id: "deepgram", label: "Deepgram", envVar: "DEEPGRAM_API_KEY" },
  // Claude subscription OAuth is disabled: Anthropic's public-client authorize
  // flow stopped accepting third-party requests ("Invalid request format").
  // Claude is API-key only for now.
  anthropic: { id: "anthropic", label: "Anthropic / Claude", envVar: "ANTHROPIC_API_KEY" },
  openai: { id: "openai", label: "OpenAI / ChatGPT", envVar: "OPENAI_API_KEY", oauth: true },
  gemini: { id: "gemini", label: "Google Gemini", envVar: "GEMINI_API_KEY" },
  groq: { id: "groq", label: "Groq", envVar: "GROQ_API_KEY" },
  mistral: { id: "mistral", label: "Mistral", envVar: "MISTRAL_API_KEY" },
  deepseek: { id: "deepseek", label: "DeepSeek", envVar: "DEEPSEEK_API_KEY" },
  xai: { id: "xai", label: "xAI (Grok)", envVar: "XAI_API_KEY" },
  openrouter: { id: "openrouter", label: "OpenRouter", envVar: "OPENROUTER_API_KEY" },
  cohere: { id: "cohere", label: "Cohere", envVar: "COHERE_API_KEY" },
};

/** Map a LiteLLM-style model string to its provider id. */
export function providerFromModel(model: string): string {
  if (model.includes("/")) return model.split("/")[0].toLowerCase();
  if (model.startsWith("claude")) return "anthropic";
  if (/^(gpt|o1|o3|o4|chatgpt)/.test(model)) return "openai";
  if (model.startsWith("gemini")) return "gemini";
  return "openai"; // LiteLLM's default assumption for bare model names
}
