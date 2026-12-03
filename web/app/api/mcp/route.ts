import { isAddress } from "viem";
import { CORS, json } from "@/lib/api";
import { checkToken, dueSlices, listLaunches, serverClient } from "@/lib/check";
import { type PrepareInput, prepareLaunch } from "@/lib/prepare";
import { type BuyInput, prepareBuy } from "@/lib/buy";

/// A stateless MCP server over Streamable HTTP (JSON responses). Connect any MCP client to
/// https://vowfi-five.vercel.app/api/mcp . Read-only: it never holds keys or sends transactions.

const PROTOCOL = "2025-06-18";

const TOOLS = [
  {
    name: "check_token",
    title: "Check a token's safety",
    description:
      "Before buying or holding a token, check whether its creator share is locked in a Vowfi selling plan. Returns a verdict (pass, caution, fail), plain-language reasons, the plan, any announced sale (with how much can sell before the price floor), the Uniswap v4 pool, burned and circulating supply, and the top holders with labels.",
    inputSchema: {
      type: "object",
      properties: { token: { type: "string", description: "Token address on Ethereum Sepolia (0x...)" } },
      required: ["token"],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "list_launches",
    title: "List Vowfi launches",
    description: "Every token launched with Vowfi, newest first, with its ENS name and whether its Uniswap pool exists.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "keeper_jobs",
    title: "Find sale slices to execute",
    description:
      "For keeper agents: open sale windows and whether a slice is due now. Anyone may call executeSlice() on the vault (calldata included) and earns the tip: the plan's share of the ETH plus gas at the base fee, capped at 5%.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "prepare_launch",
    title: "Prepare a token launch",
    description:
      "For creator agents: builds a launch through Uniswap's Liquidity Launcher with a selling plan. Returns a transaction to send from the creator wallet, or EIP-712 typed data the creator signs so a relayer can launch without being able to change the plan. Nothing is sent.",
    inputSchema: {
      type: "object",
      properties: {
        creator: { type: "string", description: "Creator wallet address" },
        name: { type: "string" },
        symbol: { type: "string" },
        label: { type: "string", description: "Optional ENS label: 'luna' gives luna.vowfi.eth" },
        description: { type: "string" },
        website: { type: "string" },
        image: { type: "string" },
        totalSupply: { type: "string", description: "Whole tokens, default 100000000" },
        creatorPct: { type: "number", description: "Creator share of supply, 1 to 20, default 10" },
        auctionBlocks: { type: "number", description: "Auction length in blocks, must divide 10,000,000; default 100" },
        floorEthPerToken: { type: "number", description: "Auction floor price, default 0.00000001" },
        minRaiseEth: { type: "string", description: "Minimum raise or bidders are refunded, default 0.01" },
        upfrontPct: { type: "number", description: "Share of the raise the creator gets at once, 0 to 20, default 10" },
        plan: { type: "object", description: "Optional stricter plan fields, e.g. {capBps: 200}" },
      },
      required: ["creator", "name", "symbol"],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "prepare_buy",
    title: "Prepare a safe buy on Uniswap",
    description:
      "For buyer agents: runs check_token first and refuses if the verdict is fail (unless allowRisky). Then quotes the token's Vowfi pool on Uniswap's V4Quoter and returns a Universal Router transaction (to, data, value) for the buyer wallet to sign, with a minimum output from the slippage. Buys pay 0.3%; selling pays 1% while the creator has a sale announced or running. Nothing is sent.",
    inputSchema: {
      type: "object",
      properties: {
        token: { type: "string", description: "Token address on Ethereum Sepolia (0x...)" },
        ethIn: { type: "string", description: "ETH to spend, e.g. \"0.01\"" },
        buyer: { type: "string", description: "Optional buyer wallet, used for the Uniswap Trading API comparison quote" },
        slippagePct: { type: "number", description: "Max slippage in percent, default 2" },
        allowRisky: { type: "boolean", description: "Prepare the buy even if the safety check fails. Default false" },
      },
      required: ["token", "ethIn"],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

async function callTool(name: string, args: Record<string, unknown>) {
  const c = serverClient();
  switch (name) {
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
        instructions:
          "Vowfi launches tokens through Uniswap with the creator's share locked in an ownerless vault that can only sell under a public plan. Use check_token before buying any token, or prepare_buy to check and get a ready Uniswap buy in one step; use keeper_jobs to earn tips by executing due sale slices; use prepare_launch to launch for a creator. Ethereum Sepolia testnet with a demo clock (48 hours is 2 minutes).",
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
