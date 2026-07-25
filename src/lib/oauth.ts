import crypto from "crypto";
import http from "http";
import { spawn } from "child_process";
import { OrbError } from "./errors";
import { getCredential, setOAuth, updateOAuth } from "./credentials";

/**
 * Claude subscription OAuth (the same flow Claude Code uses) — lets orb reuse a
 * personal Claude Pro/Max plan for LLM inference instead of a metered API key.
 * Public client; PKCE (S256). Uses a loopback redirect (a local server captures
 * the callback), matching current maintained implementations. Tokens are stored
 * locally and refreshed automatically.
 */
export const CLAUDE_OAUTH = {
  clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
  authorizeUrl: "https://claude.ai/oauth/authorize",
  tokenUrl: "https://platform.claude.com/v1/oauth/token",
  scopes:
    "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload",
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

export function buildAuthorizeUrl(pkce: Pkce, redirectUri: string): string {
  // Built manually (not URLSearchParams): Anthropic's authorize endpoint expects
  // the scope with UNENCODED colons and "+"-joined spaces (URLSearchParams would
  // emit %3A / %20). client_id, challenge, and state are already URL-safe.
  const scope = CLAUDE_OAUTH.scopes.replace(/ /g, "+");
  return (
    `${CLAUDE_OAUTH.authorizeUrl}?code=true` +
    `&client_id=${CLAUDE_OAUTH.clientId}` +
    `&response_type=code` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${scope}` +
    `&code_challenge=${pkce.challenge}` +
    `&code_challenge_method=S256` +
    `&state=${pkce.state}`
  );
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

export interface LoopbackServer {
  redirectUri: string;
  waitForCode: Promise<{ code: string; state: string }>;
  close: () => void;
}

const DONE_HTML = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>orb</title><body style="font-family:system-ui;background:#111;color:#eee;display:flex;height:100vh;align-items:center;justify-content:center;margin:0"><div style="text-align:center"><h2>${msg}</h2><p style="color:#888">You can close this window and return to your terminal.</p></div></body>`;

/** Start a loopback HTTP server on an ephemeral port to catch the OAuth redirect. */
export function startLoopbackServer(): Promise<LoopbackServer> {
  return new Promise((resolve, reject) => {
    let settle: (v: { code: string; state: string }) => void = () => {};
    const waitForCode = new Promise<{ code: string; state: string }>((res) => (settle = res));

    const server = http.createServer((req, res) => {
      const u = new URL(req.url || "/", "http://localhost");
      if (!u.pathname.startsWith("/callback")) {
        res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
        res.end(DONE_HTML("Not found"));
        return;
      }
      const code = u.searchParams.get("code");
      const state = u.searchParams.get("state");
      const error = u.searchParams.get("error");
      if (error || !code || !state) {
        res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
        res.end(DONE_HTML(error ? `Authorization failed: ${error}` : "Missing code/state"));
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(DONE_HTML("orb is now authorized with Claude ✓"));
      settle({ code, state });
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        redirectUri: `http://localhost:${port}/callback`,
        waitForCode,
        close: () => {
          try {
            (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
            server.close();
          } catch {
            /* ignore */
          }
        },
      });
    });
  });
}

/** Parse a pasted authorization result: a full redirect URL, or `code#state`, or bare code. */
export function parseCodeInput(input: string): { code: string; state?: string } {
  const raw = input.trim();
  if (raw.includes("://")) {
    try {
      const u = new URL(raw);
      const code = u.searchParams.get("code");
      const state = u.searchParams.get("state") ?? undefined;
      if (code) return { code, state };
    } catch {
      /* fall through */
    }
  }
  const [code, state] = raw.split("#");
  if (!code) throw new OrbError("Could not read an authorization code from that input.");
  return { code, state };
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
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || json.error) {
    throw new OrbError(
      `Claude OAuth token request failed (${res.status}): ${json.error_description || json.error || "unknown error"}`,
    );
  }
  return json;
}

/** Exchange an authorization code for tokens and store them under "anthropic". */
export async function exchangeCode(opts: {
  code: string;
  state?: string;
  verifier: string;
  redirectUri: string;
  expectedState: string;
}): Promise<void> {
  if (opts.state && opts.state !== opts.expectedState) {
    throw new OrbError("OAuth state mismatch — the returned code doesn't match this session.");
  }
  const token = await postToken({
    grant_type: "authorization_code",
    client_id: CLAUDE_OAUTH.clientId,
    code: opts.code,
    state: opts.state ?? opts.expectedState,
    redirect_uri: opts.redirectUri,
    code_verifier: opts.verifier,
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
  if (!cred.refreshToken) return cred.accessToken;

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
