import { CORS, json } from "@/lib/api";
import { serverClient } from "@/lib/check";
import { type BuyInput, prepareBuy } from "@/lib/buy";

/// POST /api/prepare-buy with JSON {token, ethIn, buyer?, slippagePct?, allowRisky?}
/// or GET /api/prepare-buy?token=0x...&ethIn=0.01 : safety check, Uniswap quote and a ready buy transaction.
async function run(i: BuyInput) {
  try {
    return json(JSON.parse(JSON.stringify(await prepareBuy(serverClient(), i), (_, v) => (typeof v === "bigint" ? v.toString() : v))));
  } catch (e) {
    return json({ error: String((e as Error).message ?? e).split("\n")[0] }, 400);
  }
}

export async function POST(req: Request) {
  return run((await req.json()) as BuyInput);
}

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return run({
    token: q.get("token") ?? "", ethIn: q.get("ethIn") ?? "", buyer: q.get("buyer") ?? undefined,
    slippagePct: q.get("slippagePct") ? Number(q.get("slippagePct")) : undefined, allowRisky: q.get("allowRisky") === "true",
  });
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
