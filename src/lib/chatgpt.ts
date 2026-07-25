import http from "http";
import { OrbError } from "./errors";
import { getCredential, setOAuth, updateOAuth } from "./credentials";
import { Pkce } from "./oauth";

/**
 * OpenAI "Sign in with ChatGPT" OAuth — the same flow the Codex CLI uses, so
 * orb can reuse a ChatGPT Plus/Pro/Business/Enterprise subscription for LLM
 * inference. Constants mirror the current opencode/codex implementations.
 *
 * EXPERIMENTAL: this uses undocumented ChatGPT-backend endpoints (the Responses
 * API at chatgpt.com/backend-api/codex). It can change or break, and is subject
 * to OpenAI's terms — use with your own subscription.
 */
export const OPENAI_OAUTH = {
  clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
  authorizeUrl: "https://auth.openai.com/oauth/authorize",
  tokenUrl: "https://auth.openai.com/oauth/token",
  callbackPort: 1455, // must match the client's registered loopback redirect
  callbackPath: "/auth/callback",
  scopes: "openid profile email offline_access",
  backendUrl: "https://chatgpt.com/backend-api/codex",
} as const;

export function buildOpenAIAuthorizeUrl(pkce: Pkce, redirectUri: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: OPENAI_OAUTH.clientId,
    redirect_uri: redirectUri,
    scope: OPENAI_OAUTH.scopes,
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
    id_token_add_organizations: "true",
    codex_cli_simplified_flow: "true",
    state: pkce.state,
    originator: "orb",
  });
  return `${OPENAI_OAUTH.authorizeUrl}?${params.toString()}`;
}

const DONE_HTML = (msg: string) =>
  `<!doctype html><meta charset="utf-8"><title>orb</title><body style="font-family:system-ui;background:#111;color:#eee;display:flex;height:100vh;align-items:center;justify-content:center;margin:0"><div style="text-align:center"><h2>${msg}</h2><p style="color:#888">You can close this window and return to your terminal.</p></div></body>`;

export interface OpenAILoopback {
  redirectUri: string;
  waitForCode: Promise<{ code: string; state: string }>;
  close: () => void;
}

/** Loopback server on the fixed callback port OpenAI's client is registered for. */
export function startOpenAILoopback(): Promise<OpenAILoopback> {
  return new Promise((resolve, reject) => {
    let settle: (v: { code: string; state: string }) => void = () => {};
    const waitForCode = new Promise<{ code: string; state: string }>((res) => (settle = res));

    const server = http.createServer((req, res) => {
      const u = new URL(req.url || "/", `http://localhost:${OPENAI_OAUTH.callbackPort}`);
      if (u.pathname !== OPENAI_OAUTH.callbackPath) {
        res.writeHead(404).end("Not found");
        return;
      }
      const code = u.searchParams.get("code");
      const state = u.searchParams.get("state");
      const error = u.searchParams.get("error_description") || u.searchParams.get("error");
      if (error || !code || !state) {
        res.writeHead(400, { "content-type": "text/html; charset=utf-8" });
        res.end(DONE_HTML(error ? `Authorization failed: ${error}` : "Missing code/state"));
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(DONE_HTML("orb is now signed in with ChatGPT ✓"));
      settle({ code, state });
    });

    server.on("error", (e: NodeJS.ErrnoException) =>
      reject(
        e.code === "EADDRINUSE"
          ? new OrbError(
              `Port ${OPENAI_OAUTH.callbackPort} is in use — can't complete ChatGPT login.`,
              "Close whatever is using it (e.g. Codex CLI mid-login) and retry.",
            )
          : e,
      ),
    );
    server.listen(OPENAI_OAUTH.callbackPort, "127.0.0.1", () => {
      resolve({
        redirectUri: `http://localhost:${OPENAI_OAUTH.callbackPort}${OPENAI_OAUTH.callbackPath}`,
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

interface OpenAITokens {
  id_token?: string;
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

async function postForm(body: Record<string, string>): Promise<OpenAITokens> {
  const res = await fetch(OPENAI_OAUTH.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as OpenAITokens;
  if (!res.ok || json.error) {
    throw new OrbError(
      `ChatGPT token request failed (${res.status}): ${json.error_description || json.error || "unknown error"}`,
    );
  }
  return json;
}

/** Decode the chatgpt_account_id claim from a JWT (id_token or access_token). */
function accountIdFromJwt(token?: string): string | undefined {
  if (!token) return undefined;
  const part = token.split(".")[1];
  if (!part) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString()) as {
      chatgpt_account_id?: string;
      organizations?: Array<{ id: string }>;
      "https://api.openai.com/auth"?: { chatgpt_account_id?: string };
    };
    return (
      claims.chatgpt_account_id ??
      claims["https://api.openai.com/auth"]?.chatgpt_account_id ??
      claims.organizations?.[0]?.id
    );
  } catch {
    return undefined;
  }
}

export async function exchangeOpenAICode(code: string, redirectUri: string, pkce: Pkce): Promise<void> {
  const tokens = await postForm({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: OPENAI_OAUTH.clientId,
    code_verifier: pkce.verifier,
  });
  setOAuth("openai", {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
    accountId: accountIdFromJwt(tokens.id_token) ?? accountIdFromJwt(tokens.access_token),
    tokenEndpoint: OPENAI_OAUTH.tokenUrl,
    clientId: OPENAI_OAUTH.clientId,
  });
}

/** Valid OpenAI OAuth token + account id, refreshing if needed. Undefined if not signed in. */
export async function getValidOpenAIAuth(): Promise<{ token: string; accountId?: string } | undefined> {
  const cred = getCredential("openai");
  if (cred?.type !== "oauth") return undefined;

  if (cred.expiresAt && Date.now() >= cred.expiresAt - 60_000 && cred.refreshToken) {
    const tokens = await postForm({
      grant_type: "refresh_token",
      refresh_token: cred.refreshToken,
      client_id: cred.clientId || OPENAI_OAUTH.clientId,
    });
    updateOAuth("openai", {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token || cred.refreshToken,
      expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
      accountId: accountIdFromJwt(tokens.id_token) ?? cred.accountId,
    });
    return { token: tokens.access_token, accountId: accountIdFromJwt(tokens.id_token) ?? cred.accountId };
  }
  return { token: cred.accessToken, accountId: cred.accountId };
}

/** True if orb has a ChatGPT (OpenAI OAuth) credential. */
export function hasChatgptAuth(): boolean {
  return getCredential("openai")?.type === "oauth";
}

/**
 * Call a model through the ChatGPT-backend Responses API using a subscription
 * OAuth token. Streams the response and returns the concatenated text.
 * `model` is the bare id (e.g. "gpt-5", "gpt-5-codex").
 */
export async function chatgptResponses(model: string, system: string, user: string): Promise<string> {
  const auth = await getValidOpenAIAuth();
  if (!auth) throw new OrbError("Not signed in with ChatGPT.", "Run: `orb auth login openai --oauth`.");

  const res = await fetch(`${OPENAI_OAUTH.backendUrl}/responses`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
      authorization: `Bearer ${auth.token}`,
      ...(auth.accountId ? { "chatgpt-account-id": auth.accountId } : {}),
      "openai-beta": "responses=experimental",
      originator: "codex_cli_rs",
    },
    body: JSON.stringify({
      model,
      instructions: system,
      input: [{ type: "message", role: "user", content: [{ type: "input_text", text: user }] }],
      stream: true,
      store: false,
    }),
  });

  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => "");
    const hint =
      res.status === 401 || res.status === 403
        ? "Re-authenticate: `orb auth login openai --oauth`."
        : res.status === 400
          ? "The ChatGPT backend rejected the request (model may be unsupported — try --llm chatgpt/gpt-5)."
          : undefined;
    throw new OrbError(`ChatGPT Responses request failed (${res.status}): ${body.slice(0, 300)}`, hint);
  }

  // Parse the SSE stream, accumulating output_text deltas.
  let text = "";
  const decoder = new TextDecoder();
  let buf = "";
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const chunks = buf.split("\n\n");
    buf = chunks.pop() ?? "";
    for (const chunk of chunks) {
      for (const line of chunk.split("\n")) {
        const m = line.match(/^data:\s?(.*)$/);
        if (!m || m[1] === "[DONE]") continue;
        try {
          const evt = JSON.parse(m[1]) as {
            type?: string;
            delta?: string;
            response?: { output_text?: string };
          };
          if (evt.type === "response.output_text.delta" && typeof evt.delta === "string") {
            text += evt.delta;
          } else if (evt.type === "response.completed" && !text && evt.response?.output_text) {
            text = evt.response.output_text;
          }
        } catch {
          /* ignore keepalives / non-JSON */
        }
      }
    }
  }

  if (!text) throw new OrbError("ChatGPT returned no text.");
  return text;
}
