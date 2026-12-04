import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Kept inline: proxy code should not import shared app modules.
const HOME_LINKS = [
  `</.well-known/api-catalog>; rel="api-catalog"`,
  `</openapi.json>; rel="service-desc"; type="application/vnd.oai.openapi+json"`,
  `</llms.txt>; rel="service-doc"; type="text/plain"`,
  `</.well-known/mcp/server-card.json>; rel="describedby"; type="application/json"`,
  `</.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/json"`,
].join(", ");

/// Homepage only: agents that ask for markdown get the agent guide as text/markdown; everyone else gets
/// the normal page, with Link headers pointing to the API catalog, OpenAPI, /llms.txt and the MCP card.
export function proxy(request: NextRequest) {
  const accept = request.headers.get("accept") ?? "";
  if (/\btext\/markdown\b/i.test(accept)) {
    return NextResponse.rewrite(new URL("/api/agent-markdown", request.url));
  }
  const res = NextResponse.next();
  res.headers.set("Link", HOME_LINKS);
  res.headers.set("Vary", "Accept");
  return res;
}

export const config = {
  matcher: "/",
};
