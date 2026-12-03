import { CORS, json } from "@/lib/api";
import { serverClient } from "@/lib/check";
import { type PrepareInput, prepareLaunch } from "@/lib/prepare";

/// POST /api/prepare-launch with JSON {creator, name, symbol, ...}: a ready launch transaction and EIP-712 payload.
export async function POST(req: Request) {
  try {
    return json(await prepareLaunch(serverClient(), (await req.json()) as PrepareInput));
  } catch (e) {
    return json({ error: String((e as Error).message ?? e).split("\n")[0] }, 400);
  }
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
