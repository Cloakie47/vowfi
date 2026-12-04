import { json } from "@/lib/api";
import { serverClient } from "@/lib/check";

/// GET /api/health: service status and the latest Ethereum Sepolia block the API can read.
export async function GET(req: Request) {
  void req.url; // per request, never prerendered
  try {
    const block = await serverClient().getBlockNumber();
    return json({ ok: true, chain: "ethereum-sepolia", block: block.toString() });
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message ?? e).split("\n")[0] }, 503);
  }
}
