import { CORS, json } from "@/lib/api";
import { listLaunches, serverClient } from "@/lib/check";

/// GET /api/launches: every token launched with Vowfi, newest first.
export async function GET(req: Request) {
  void req.url; // per request, never prerendered
  return json({ launches: (await listLaunches(serverClient())).filter(Boolean) });
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
