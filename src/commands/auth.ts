import readline from "readline";
import pc from "picocolors";
import { PROVIDERS } from "../lib/providers";
import {
  getCredential,
  listCredentials,
  removeCredential,
  resolveKey,
  setApiKey,
} from "../lib/credentials";
import {
  buildAuthorizeUrl,
  createPkce,
  exchangeCode,
  openBrowser,
  parseCodeInput,
  startLoopbackServer,
} from "../lib/oauth";
import { buildOpenAIAuthorizeUrl, exchangeOpenAICode, startOpenAILoopback } from "../lib/chatgpt";
import { success, info, warn, dim } from "../lib/ui";
import { OrbError } from "../lib/errors";
import { credentialsPath } from "../lib/paths";

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
  });
}

/** Prompt for a secret without echoing keystrokes. */
function promptHidden(query: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const rlAny = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WritableStream };
    let muted = false;
    rlAny._writeToOutput = (s: string) => {
      if (!muted) rlAny.output.write(s);
    };
    rl.question(query, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer.trim());
    });
    muted = true; // mute after the query has been written
  });
}

function normalizeProvider(input: string): string {
  const p = input.toLowerCase();
  if (p === "claude") return "anthropic";
  return p;
}

export async function loginCommand(
  providerArg: string,
  opts: { oauth?: boolean; stdin?: boolean },
): Promise<void> {
  const provider = normalizeProvider(providerArg);
  const info_ = PROVIDERS[provider];
  if (!info_) {
    throw new OrbError(`Unknown provider '${providerArg}'.`, `Known: ${Object.keys(PROVIDERS).join(", ")}`);
  }

  if (opts.oauth) {
    if (!info_.oauth) {
      throw new OrbError(`OAuth is not available for '${provider}'.`, `Use an API key instead: \`orb auth login ${provider}\`.`);
    }
    if (provider === "openai") await chatgptOAuthLogin();
    else await claudeOAuthLogin();
    return;
  }

  let key: string;
  if (opts.stdin || !process.stdin.isTTY) {
    key = (await readStdin()).trim();
  } else {
    key = await promptHidden(`Enter ${info_.label} API key: `);
  }
  if (!key) throw new OrbError("No API key provided.");
  setApiKey(provider, key);
  success(`Saved ${info_.label} credentials → ${credentialsPath()}`);
}

async function claudeOAuthLogin(): Promise<void> {
  const pkce = createPkce();
  const server = await startLoopbackServer();
  const url = buildAuthorizeUrl(pkce, server.redirectUri);

  info("Opening your browser to authorize orb with your Claude account…");
  dim(url);
  openBrowser(url);
  info("Waiting for you to approve in the browser…");

  try {
    // Resolve via the local callback, or a pasted redirect URL / code (for a
    // browser on another machine). Whichever happens first wins.
    const manual = process.stdin.isTTY ? promptLine("…or paste the redirect URL / code here: ") : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new OrbError("Timed out waiting for authorization (5 min).")), 300_000);
      timer.unref?.();
    });
    let winner: { code: string; state?: string };
    try {
      winner = await Promise.race<{ code: string; state?: string }>([
        server.waitForCode,
        manual
          ? manual.promise.then((v) => (v ? parseCodeInput(v) : new Promise<never>(() => {})))
          : new Promise<never>(() => {}),
        timeout,
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      manual?.cancel();
    }

    await exchangeCode({
      code: winner.code,
      state: winner.state,
      verifier: pkce.verifier,
      redirectUri: server.redirectUri,
      expectedState: pkce.state,
    });
    success("Authorized Claude via OAuth — orb will use your Claude subscription for LLM steps.");
  } finally {
    server.close();
  }
}

async function chatgptOAuthLogin(): Promise<void> {
  const pkce = createPkce();
  const server = await startOpenAILoopback();
  const url = buildOpenAIAuthorizeUrl(pkce, server.redirectUri);

  info("Opening your browser to sign in with ChatGPT…");
  dim(url);
  openBrowser(url);
  info("Waiting for you to approve in the browser…");

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new OrbError("Timed out waiting for authorization (5 min).")), 300_000);
      timer.unref?.();
    });
    let winner: { code: string; state: string };
    try {
      winner = await Promise.race<{ code: string; state: string }>([server.waitForCode, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (winner.state !== pkce.state) throw new OrbError("OAuth state mismatch.");
    await exchangeOpenAICode(winner.code, server.redirectUri, pkce);
    success("Signed in with ChatGPT — orb can use your subscription via --llm chatgpt/gpt-5 (experimental).");
  } finally {
    server.close();
  }
}

/** A cancellable single-line prompt. Resolves null if cancelled. */
function promptLine(query: string): { promise: Promise<string | null>; cancel: () => void } {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let done: (v: string | null) => void = () => {};
  const promise = new Promise<string | null>((resolve) => {
    done = resolve;
    rl.question(query, (a) => resolve(a.trim() || null));
  });
  return {
    promise,
    cancel: () => {
      try {
        rl.close();
      } catch {
        /* ignore */
      }
      done(null);
    },
  };
}

export function logoutCommand(providerArg: string): void {
  const provider = normalizeProvider(providerArg);
  if (!PROVIDERS[provider]) throw new OrbError(`Unknown provider '${providerArg}'.`);
  if (removeCredential(provider)) success(`Removed ${PROVIDERS[provider].label} credentials.`);
  else warn(`No stored credentials for ${PROVIDERS[provider].label}.`);
}

export function statusCommand(): void {
  info(`Credential store: ${credentialsPath()}`);
  console.log();
  for (const p of Object.values(PROVIDERS)) {
    const cred = getCredential(p.id);
    const resolved = resolveKey(p.id);
    let state: string;
    if (cred?.type === "oauth") state = pc.green("✓ OAuth (subscription)");
    else if (cred?.type === "api_key") state = pc.green("✓ API key (stored)");
    else if (resolved) state = pc.yellow(`• env (${p.envVar})`);
    else state = pc.dim("— not set");
    const oauthTag = p.oauth ? pc.dim("  [supports --oauth]") : "";
    console.log(`  ${p.label.padEnd(20)} ${state}${oauthTag}`);
  }
}

export function listCommand(): void {
  const creds = listCredentials();
  if (!creds.length) {
    warn("No stored credentials. Run `orb setup` or `orb auth login <provider>`.");
    return;
  }
  for (const { provider, cred } of creds) {
    const label = PROVIDERS[provider]?.label ?? provider;
    console.log(`  ${label.padEnd(20)} ${cred.type}  ${pc.dim(cred.createdAt)}`);
  }
}
