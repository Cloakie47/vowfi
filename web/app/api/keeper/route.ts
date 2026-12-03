import { CORS, json } from "@/lib/api";
import { dueSlices, serverClient } from "@/lib/check";

/// GET /api/keeper: open sale windows and whether a slice can be sold now (call executeSlice() for the tip).
export async function GET(req: Request) {
  void req.url;
  return json(await dueSlices(serverClient()));
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
