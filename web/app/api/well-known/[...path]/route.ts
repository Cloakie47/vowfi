import { AI_CATALOG, API_CATALOG, SKILLS_INDEX, SKILL_MD, SKILL_NAME, jsonDoc, serverCard } from "@/lib/discovery";

/// Serves the /.well-known discovery files (next.config.ts rewrites /.well-known/* here).
export async function GET(_req: Request, ctx: RouteContext<"/api/well-known/[...path]">) {
  const path = (await ctx.params).path.join("/");
  switch (path) {
    case "api-catalog":
      return jsonDoc(API_CATALOG, "application/linkset+json");
    case "mcp/server-card.json":
    case "mcp.json":
      return jsonDoc(serverCard());
    case "mcp/server-cards.json":
      return jsonDoc([serverCard()]);
    case "agent-skills/index.json":
      return jsonDoc(SKILLS_INDEX);
    case `agent-skills/${SKILL_NAME}/SKILL.md`:
      return new Response(SKILL_MD, {
        headers: { "content-type": "text/markdown; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=300" },
      });
    case "ai-catalog.json":
      return jsonDoc(AI_CATALOG);
    default:
      return new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } });
  }
}
