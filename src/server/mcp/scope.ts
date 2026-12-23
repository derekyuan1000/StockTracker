/** The one permission a connected app can have: look, never change. */
export const MCP_SCOPE = "portfolio:read";

const PATHS = [
  "/mcp",
  "/oauth/login",
  "/oauth/consent",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
];

/** Addresses src/server.ts answers itself, before the app's router sees them. */
export const isMcpPath = (pathname: string) => PATHS.includes(pathname);
