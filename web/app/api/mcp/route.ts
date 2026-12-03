import { isAddress } from "viem";
import { CORS, json } from "@/lib/api";
import { checkToken, dueSlices, listLaunches, serverClient } from "@/lib/check";
import { type PrepareInput, prepareLaunch } from "@/lib/prepare";
import { type BuyInput, prepareBuy } from "@/lib/buy";
import { mcpInstructions } from "@/lib/guide";
import { TOOLS } from "@/lib/mcpTools";
import { type RecommendInput, recommend } from "@/lib/recommend";

/// A stateless MCP server over Streamable HTTP (JSON responses). Connect any MCP client to
/// https://vowfi-five.vercel.app/api/mcp . Read-only: it never holds keys or sends transactions.

const PROTOCOL = "2025-06-18";

async function callTool(name: string, args: Record<string, unknown>) {
  const c = serverClient();
  switch (name) {
    case "recommend":
      return recommend(args as RecommendInput);
    case "check_token": {
      const t = String(args.token ?? "");
      if (!isAddress(t)) throw new Error("token must be an address");
      return checkToken(c, t);
    }
    case "list_launches":
      return { launches: (await listLaunches(c)).filter(Boolean) };
    case "keeper_jobs":
      return dueSlices(c);
    case "prepare_buy":
      return prepareBuy(c, args as unknown as BuyInput);
    case "prepare_launch":
      return prepareLaunch(c, args as unknown as PrepareInput);
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

async function handle(m: Rpc) {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id ?? null, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id ?? null, error: { code, message } });
  switch (m.method) {
    case "initialize":
      return ok({
        protocolVersion: (m.params?.protocolVersion as string) || PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "vowfi", title: "Vowfi", version: "1.0.0" },
        instructions: mcpInstructions(),
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      try {
        const out = JSON.parse(JSON.stringify(await callTool(name, (m.params?.arguments as Record<string, unknown>) ?? {}),
          (_, v) => (typeof v === "bigint" ? v.toString() : v)));
        return ok({ content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (e) {
        return ok({ content: [{ type: "text", text: String((e as Error).message ?? e).split("\n")[0] }], isError: true });
      }
    }
    default:
      return err(-32601, `method not found: ${m.method}`);
  }
}

export async function POST(req: Request) {
  let body: Rpc | Rpc[];
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400);
  }
  const msgs = Array.isArray(body) ? body : [body];
  const replies = [];
  for (const m of msgs) {
    if (m.id === undefined || m.method?.startsWith("notifications/")) continue; // notifications get no reply
    replies.push(await handle(m));
  }
  if (replies.length === 0) return new Response(null, { status: 202, headers: CORS });
  return json(Array.isArray(body) ? replies : replies[0]);
}

/// No server-to-client stream: this server only answers requests.
export function GET() {
  return new Response("Vowfi MCP server. POST JSON-RPC here (Streamable HTTP).", { status: 405, headers: { allow: "POST", ...CORS } });
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
