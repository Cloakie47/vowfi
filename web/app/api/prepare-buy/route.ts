import { CORS, json } from "@/lib/api";
import { serverClient } from "@/lib/check";
import { type BuyInput, prepareBuy } from "@/lib/buy";

/// POST /api/prepare-buy with JSON {token, amountIn (or ethIn), buyer?, slippagePct?, allowRisky?}; amountIn is in the token pair currency
/// or GET /api/prepare-buy?token=0x...&amountIn=0.01 : Vowfi check, Uniswap quote and a ready buy transaction.
async function run(i: BuyInput) {
  try {
    const r = await prepareBuy(serverClient(), i);
    if ("approvalCalls" in r) delete (r as { approvalCalls?: unknown }).approvalCalls; // the UI uses these; the API gives to/data in approvals
    return json(JSON.parse(JSON.stringify(r, (_, v) => (typeof v === "bigint" ? v.toString() : v))));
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
    token: q.get("token") ?? "", amountIn: q.get("amountIn") ?? undefined, ethIn: q.get("ethIn") ?? undefined, buyer: q.get("buyer") ?? undefined,
    slippagePct: q.get("slippagePct") ? Number(q.get("slippagePct")) : undefined, allowRisky: q.get("allowRisky") === "true",
  });
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
