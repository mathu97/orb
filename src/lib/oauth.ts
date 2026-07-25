import crypto from "crypto";
import { spawn } from "child_process";
import { OrbError } from "./errors";
import { getCredential, setOAuth, updateOAuth } from "./credentials";

/**
 * Claude subscription OAuth (the same flow Claude Code uses) — lets orb reuse a
 * personal Claude Pro/Max plan for LLM inference instead of a metered API key.
 * Public client; PKCE (S256) protects the exchange. Tokens are stored locally
 * and refreshed automatically.
 */
export const CLAUDE_OAUTH = {
  clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
  authorizeUrl: "https://claude.ai/oauth/authorize",
  tokenUrl: "https://platform.claude.com/v1/oauth/token",
  redirectUri: "https://platform.claude.com/oauth/code/callback",
  // Scopes for the Claude subscription (claude.ai) authorize flow. Pairing this
  // flow with the console-only `org:create_api_key` scope yields "Invalid
  // request format" on the authorize page.
  scopes: "user:profile user:inference user:sessions:claude_code user:mcp_servers",
  /** Beta header required when calling the Messages API with an OAuth token. */
  betaHeader: "oauth-2025-04-20",
} as const;

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export interface Pkce {
  verifier: string;
  challenge: string;
  state: string;
}

export function createPkce(): Pkce {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
  const state = base64url(crypto.randomBytes(16));
  return { verifier, challenge, state };
}

export function buildAuthorizeUrl(pkce: Pkce): string {
  // Build the query manually with encodeURIComponent so scope spaces become
  // %20 (URLSearchParams would emit "+", which some OAuth servers reject).
  const params: Record<string, string> = {
    code: "true",
    client_id: CLAUDE_OAUTH.clientId,
    response_type: "code",
    redirect_uri: CLAUDE_OAUTH.redirectUri,
    scope: CLAUDE_OAUTH.scopes,
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    state: pkce.state,
  };
  const query = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `${CLAUDE_OAUTH.authorizeUrl}?${query}`;
}

/** Best-effort browser open across platforms; failure is non-fatal. */
export function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    const child = spawn(cmd, [url], { stdio: "ignore", detached: true, shell: process.platform === "win32" });
    child.on("error", () => {});
    child.unref();
  } catch {
    /* ignore — the URL is also printed for manual opening */
  }
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

async function postToken(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(CLAUDE_OAUTH.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || json.error) {
    throw new OrbError(
      `Claude OAuth token request failed (${res.status}): ${json.error_description || json.error || "unknown error"}`,
    );
  }
  return json;
}

/**
 * Exchange the pasted authorization code. The callback page returns `code#state`;
 * we accept either the bare code or the full `code#state` string.
 */
export async function exchangeCode(rawCode: string, pkce: Pkce): Promise<void> {
  const [code, returnedState] = rawCode.trim().split("#");
  if (returnedState && returnedState !== pkce.state) {
    throw new OrbError("OAuth state mismatch — the pasted code doesn't match this session.");
  }
  const token = await postToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: CLAUDE_OAUTH.redirectUri,
    client_id: CLAUDE_OAUTH.clientId,
    code_verifier: pkce.verifier,
    state: pkce.state,
  });
  setOAuth("anthropic", {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined,
    scope: token.scope,
    tokenEndpoint: CLAUDE_OAUTH.tokenUrl,
    clientId: CLAUDE_OAUTH.clientId,
  });
}

/**
 * Return a valid Claude OAuth access token, refreshing it first if it is expired
 * (or within 60s of expiring). Returns undefined if there is no OAuth credential.
 */
export async function getValidClaudeToken(): Promise<string | undefined> {
  const cred = getCredential("anthropic");
  if (cred?.type !== "oauth") return undefined;

  const fresh = !cred.expiresAt || Date.now() < cred.expiresAt - 60_000;
  if (fresh) return cred.accessToken;

  if (!cred.refreshToken) return cred.accessToken; // can't refresh; try as-is
  const token = await postToken({
    grant_type: "refresh_token",
    refresh_token: cred.refreshToken,
    client_id: cred.clientId || CLAUDE_OAUTH.clientId,
  });
  updateOAuth("anthropic", {
    accessToken: token.access_token,
    refreshToken: token.refresh_token || cred.refreshToken,
    expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined,
    scope: token.scope || cred.scope,
  });
  return token.access_token;
}
