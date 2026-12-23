import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { and, eq } from "drizzle-orm";
import { createLocalJWKSet, jwtVerify } from "jose";
import { auth } from "@/server/auth";
import { db } from "@/server/db/client";
import { oauthClient, oauthConsent } from "@/server/db/auth-schema";
import { getAuthEnv } from "@/server/env";
import { ON_SITE } from "./edits";
import { MCP_SCOPE, MCP_WRITE_SCOPE } from "./scope";
import { createMcpServer, type McpAccess } from "./tools";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...CORS, ...headers } });

const origin = () => new URL(getAuthEnv().baseURL).origin;
const redirect = (path: string) =>
  new Response(null, {
    status: 302,
    headers: { Location: `${origin()}${path}`, "Cache-Control": "no-store" },
  });

export async function handleMcpPath(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

  switch (url.pathname) {
    case "/mcp":
      return handleMcp(request);
    case "/.well-known/oauth-authorization-server":
      return oauthProviderAuthServerMetadata(auth, { headers: CORS })(request);
    case "/oauth/login":
      return redirect(`/login?next=${encodeURIComponent(resumeUrl(url.searchParams))}`);
    case "/oauth/consent":
      // Passed on as one value: the query is signed, and the page router would reorder it.
      return redirect(`/connect?request=${encodeURIComponent(url.search.slice(1))}`);
    default:
      return json({
        resource: `${origin()}/mcp`,
        authorization_servers: [origin()],
        scopes_supported: [MCP_SCOPE, MCP_WRITE_SCOPE, "offline_access"],
        bearer_methods_supported: ["header"],
        resource_name: "StockTracker",
      });
  }
}

/** Where to go after signing in: back to the start of the app's request. */
function resumeUrl(params: URLSearchParams) {
  const query = new URLSearchParams();
  for (const [key, value] of params) {
    if (key === "sig" || key === "exp" || key.startsWith("ba_")) continue;
    // They will have just signed in, so asking again would loop.
    if (key === "prompt") {
      const rest = value.split(" ").filter((p) => p !== "login" && p !== "create");
      if (rest.length) query.set("prompt", rest.join(" "));
    } else query.append(key, value);
  }
  return `/api/auth/oauth2/authorize?${query}`;
}

// ─── The MCP endpoint ────────────────────────────────────────────────────────

async function handleMcp(request: Request): Promise<Response> {
  const access = await accessFromToken(request.headers.get("authorization"));
  if (!access) {
    return json({ error: "invalid_token", error_description: "Sign in to connect." }, 401, {
      "WWW-Authenticate": `Bearer resource_metadata="${origin()}/.well-known/oauth-protected-resource/mcp", scope="${MCP_SCOPE} ${MCP_WRITE_SCOPE} offline_access"`,
    });
  }
  // Every request stands alone, so there is no stream to open or session to close.
  if (request.method !== "POST")
    return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });

  const server = createMcpServer(access);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    const headers = new Headers(response.headers);
    for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
    headers.set("Cache-Control", "no-store");
    return new Response(await response.text(), { status: response.status, headers });
  } finally {
    await server.close();
  }
}

/** Whose portfolio an access token opens and how far, or null if it isn't good any more. */
async function accessFromToken(header: string | null): Promise<McpAccess | null> {
  const token = header?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return null;
  let claims;
  try {
    const keys = await auth.api.getJwks();
    const verified = await jwtVerify(token, createLocalJWKSet(keys as never), {
      issuer: getAuthEnv().baseURL,
      audience: `${origin()}/mcp`,
    });
    claims = verified.payload;
  } catch {
    return null;
  }
  const clientId = claims.azp ?? claims.client_id;
  const scopes = String(claims.scope ?? "").split(" ");
  if (!claims.sub || typeof clientId !== "string" || !scopes.includes(MCP_SCOPE)) return null;

  // A token lasts an hour. Checking the approval too means Disconnect works straight away.
  const [approved] = await db
    .select({ scopes: oauthConsent.scopes, appName: oauthClient.name })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(
      and(
        eq(oauthConsent.userId, claims.sub),
        eq(oauthConsent.clientId, clientId),
        eq(oauthClient.disabled, false),
      ),
    )
    .limit(1);
  if (!approved) return null;
  const name = approved.appName?.trim().slice(0, 60);
  return {
    userId: claims.sub,
    // Apps choose their own name. Changes under "You" are the ones made on the site, and hidden.
    appName: !name || name === ON_SITE ? "Unnamed app" : name,
    // Both have to agree: the token, and what the person has approved since.
    canEdit: scopes.includes(MCP_WRITE_SCOPE) && approved.scopes.includes(MCP_WRITE_SCOPE),
  };
}
