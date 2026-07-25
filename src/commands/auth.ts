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
import { buildAuthorizeUrl, createPkce, exchangeCode, openBrowser } from "../lib/oauth";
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
    await claudeOAuthLogin();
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
  const url = buildAuthorizeUrl(pkce);
  info("Opening your browser to authorize orb with your Claude account…");
  dim(url);
  openBrowser(url);
  info("After approving, copy the code shown on the page (it looks like `code#state`).");

  if (!process.stdin.isTTY) {
    throw new OrbError("Claude OAuth needs an interactive terminal to paste the code.");
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const code: string = await new Promise((resolve) => rl.question("Paste the code here: ", (a) => {
    rl.close();
    resolve(a.trim());
  }));
  if (!code) throw new OrbError("No code provided.");

  await exchangeCode(code, pkce);
  success("Authorized Claude via OAuth — orb will use your Claude subscription for LLM steps.");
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
    if (cred?.type === "oauth") state = pc.green(`✓ Claude OAuth${cred.expiresAt ? "" : ""}`);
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
