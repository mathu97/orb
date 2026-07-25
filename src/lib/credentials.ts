import fs from "fs";
import { configDir, credentialsPath } from "./paths";
import { PROVIDERS } from "./providers";

export interface ApiKeyCredential {
  type: "api_key";
  apiKey: string;
  createdAt: string;
}

export interface OAuthCredential {
  type: "oauth";
  accessToken: string;
  refreshToken?: string;
  /** Absolute expiry, ms since epoch. */
  expiresAt?: number;
  scope?: string;
  /** Stored so token refresh is self-contained. */
  tokenEndpoint?: string;
  clientId?: string;
  /** ChatGPT account id (from the OpenAI id_token) for the Responses backend. */
  accountId?: string;
  createdAt: string;
}

export type Credential = ApiKeyCredential | OAuthCredential;

interface Store {
  version: number;
  providers: Record<string, Credential>;
}

function readStore(): Store {
  try {
    const s = JSON.parse(fs.readFileSync(credentialsPath(), "utf8")) as Store;
    if (!s.providers) s.providers = {};
    return s;
  } catch {
    return { version: 1, providers: {} };
  }
}

function writeStore(store: Store): void {
  fs.mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  const target = credentialsPath();
  const tmp = target + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, target);
  try {
    fs.chmodSync(target, 0o600);
  } catch {
    /* best effort on non-POSIX */
  }
}

export function getCredential(provider: string): Credential | undefined {
  return readStore().providers[provider];
}

export function setApiKey(provider: string, apiKey: string): void {
  const store = readStore();
  store.providers[provider] = { type: "api_key", apiKey, createdAt: new Date().toISOString() };
  writeStore(store);
}

export function setOAuth(provider: string, cred: Omit<OAuthCredential, "type" | "createdAt">): void {
  const store = readStore();
  store.providers[provider] = { type: "oauth", createdAt: new Date().toISOString(), ...cred };
  writeStore(store);
}

/** Update fields on an existing OAuth credential (used by token refresh). */
export function updateOAuth(provider: string, patch: Partial<OAuthCredential>): void {
  const store = readStore();
  const existing = store.providers[provider];
  if (!existing || existing.type !== "oauth") return;
  store.providers[provider] = { ...existing, ...patch };
  writeStore(store);
}

export function removeCredential(provider: string): boolean {
  const store = readStore();
  if (!store.providers[provider]) return false;
  delete store.providers[provider];
  writeStore(store);
  return true;
}

export function listCredentials(): Array<{ provider: string; cred: Credential }> {
  return Object.entries(readStore().providers).map(([provider, cred]) => ({ provider, cred }));
}

/** Resolve a usable secret for a provider: stored credential first, then env var. */
export function resolveKey(provider: string): { key: string; source: "store" | "env" } | undefined {
  const cred = getCredential(provider);
  if (cred?.type === "api_key") return { key: cred.apiKey, source: "store" };
  if (cred?.type === "oauth") return { key: cred.accessToken, source: "store" };
  const envVar = PROVIDERS[provider]?.envVar;
  if (envVar && process.env[envVar]) return { key: process.env[envVar] as string, source: "env" };
  return undefined;
}

/** Inject a provider's key into the env var LiteLLM reads. Returns false if none. */
export function applyProviderEnv(provider: string): boolean {
  const info = PROVIDERS[provider];
  if (!info) return false;
  const resolved = resolveKey(provider);
  if (!resolved) return false;
  process.env[info.envVar] = resolved.key;
  return true;
}
