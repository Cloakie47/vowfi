import { CORS, json } from "@/lib/api";
import { recommend } from "@/lib/recommend";

/// GET /api/recommend?goal=buy+a+token+safely (or ?role=trader|creator|keeper), or POST {goal, role}:
/// the flow that fits the goal, why Vowfi suits it, and the tools to call in order.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  return json(recommend({ goal: q.get("goal") ?? undefined, role: q.get("role") ?? undefined }));
}

export async function POST(req: Request) {
  try {
    return json(recommend((await req.json()) ?? {}));
  } catch {
    return json({ error: "send JSON {goal, role}" }, 400);
  }
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
