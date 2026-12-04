import { CORS, json } from "@/lib/api";
import { checkInput, serverClient } from "@/lib/check";

/// GET /api/check/<token address or name.vowfi.eth>: verdict (pass, caution, fail), reasons, plan, next sale, pool, holders.
export async function GET(_req: Request, ctx: RouteContext<"/api/check/[token]">) {
  const { token } = await ctx.params;
  try {
    return json(await checkInput(serverClient(), decodeURIComponent(token)));
  } catch (e) {
    return json({ error: String((e as Error).message ?? e).split("\n")[0] }, 502);
  }
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
