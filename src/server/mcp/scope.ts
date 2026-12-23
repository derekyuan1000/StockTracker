/** Look at the portfolio. Every connected app has this. */
export const MCP_SCOPE = "portfolio:read";
/** Record and correct trades, cash and notes. Only if the person chose it when connecting. */
export const MCP_WRITE_SCOPE = "portfolio:write";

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
