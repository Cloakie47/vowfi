import { isAddress } from "viem";
import { CORS, json } from "@/lib/api";
import { checkToken, serverClient } from "@/lib/check";

/// GET /api/check/<token>: verdict (pass, caution, fail), reasons, plan, next sale, pool, holders.
export async function GET(_req: Request, ctx: RouteContext<"/api/check/[token]">) {
  const { token } = await ctx.params;
  if (!isAddress(token)) return json({ error: "not an address" }, 400);
  try {
    return json(await checkToken(serverClient(), token));
  } catch (e) {
    return json({ error: String((e as Error).message ?? e).split("\n")[0] }, 502);
  }
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
