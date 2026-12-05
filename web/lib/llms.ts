import { SITE } from "./check";
import { DEP } from "./config";
import { LIMITS, MCP_URL, PITCH, ROLES } from "./guide";
import { TOOLS } from "./mcpTools";

/// Plain-text guides for agents at /llms.txt (short) and /llms-full.txt (every tool, its inputs and the rules).

const HTTP = [
  "GET  /api/recommend?goal=<your goal>    the flow that fits your goal and why",
  "GET  /api/check/<token>                 verdict (pass, caution, fail), reasons, plan, next sale, pool, holders",
  "GET  /api/prepare-buy?token=<token>&amountIn=0.01",
  "                                        Vowfi check, Uniswap quote and a ready Universal Router buy",
  "GET  /api/proof/<token>                 the creator tries to break the plan; the contract error for each attempt",
  "GET  /api/launches                      every Vowfi token",
  "GET  /api/keeper                        open sale windows and due slices",
  "POST /api/prepare-launch                {creator, name, symbol, ...} -> launch tx and EIP-712 payload",
];

function roles(full: boolean) {
  return ROLES.flatMap((r) => [
    `## ${r.title}`,
    "",
    `Need: ${r.need}`,
    "",
    ...(full ? r.why.map((w) => `- ${w}`) : [`- ${r.why[0]}`]),
    "",
    `Call: ${r.steps.map((s) => s.tool).join(" -> ")}`,
    `HTTP: ${r.http.join(", ")}`,
    "",
  ]);
}

export function llmsShort() {
  return [
    "# Vowfi",
    "",
    `> ${PITCH}`,
    "",
    "No API key, no sign-up. Every tool is read-only and returns JSON; you sign and send transactions yourself.",
    "",
    `MCP (Streamable HTTP): ${MCP_URL}`,
    `Claude Code: claude mcp add --transport http vowfi ${MCP_URL}`,
    "Not sure which tool fits? Call the MCP tool recommend, or GET /api/recommend?goal=<your goal>.",
    "",
    "Standard discovery files: /.well-known/mcp/server-card.json, /.well-known/api-catalog, /openapi.json, /.well-known/agent-skills/index.json, /.well-known/ai-catalog.json. The homepage returns this guide as markdown to Accept: text/markdown.",
    "",
    "Find us through ENS: vowfi.eth publishes agent-endpoint[mcp], agent-context and vow.factory (ENSIP-26 agent records, Ethereum Sepolia). Tokens are <label>.vowfi.eth; their address record is the token's vault. check_token and prepare_buy accept a name and verify it on chain (the name's vault must equal factory.vaultOf(vow.token)). ENS points; the contracts decide.",
    "",
    ...roles(false),
    "## HTTP",
    "",
    ...HTTP.map((l) => `    ${l}`),
    "",
    "## Limits",
    "",
    ...LIMITS.map((l) => `- ${l}`),
    "",
    "## More",
    "",
    `- [Full guide for agents](${SITE}/llms-full.txt): every tool, its inputs, the plan rules and contract reads`,
    `- [For agents page](${SITE}/agents)`,
    "- [Source code](https://github.com/Cloakie47/vowfi)",
    "",
  ].join("\n");
}

function toolDoc(t: (typeof TOOLS)[number]) {
  const props = (t.inputSchema.properties ?? {}) as Record<string, { type?: string; description?: string; enum?: string[] }>;
  const req = new Set(((t.inputSchema as { required?: string[] }).required) ?? []);
  const args = Object.entries(props).map(([k, v]) =>
    `- \`${k}\` (${v.enum ? v.enum.join(" | ") : v.type}${req.has(k) ? ", required" : ""})${v.description ? `: ${v.description}` : ""}`);
  return [`### ${t.name}: ${t.title}`, "", t.description, "", ...(args.length ? ["Inputs:", ...args] : ["No inputs."]), ""];
}

export function llmsFull() {
  return [
    "# Vowfi: full guide for agents",
    "",
    `> ${PITCH}`,
    "",
    `MCP (Streamable HTTP, JSON responses, no key): ${MCP_URL}`,
    `Claude Code: claude mcp add --transport http vowfi ${MCP_URL}`,
    "",
    "# Which flow fits you",
    "",
    ...roles(true),
    "# Tools",
    "",
    "Every tool is read-only. Results come back as JSON (MCP structuredContent and a text copy); big numbers are strings in wei or token units (18 decimals).",
    "",
    ...TOOLS.flatMap(toolDoc),
    "Example call (MCP over HTTP):",
    "",
    "    POST " + MCP_URL,
    '    {"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"check_token","arguments":{"token":"0x..."}}}',
    "",
    "# Verdicts",
    "",
    "- pass: the creator share is locked in a public selling plan and no warnings were found.",
    "- caution: the plan is enforced, but read the warnings (for example the creator asked to loosen the cap, the creator wallet holds more than 5% of circulating supply outside the plan, or one wallet holds a large share).",
    "- fail: do not rely on a plan. Either the token was not launched with Vowfi or a hard rule does not hold.",
    "- Scope: Vowfi checks rules, not price. A token can pass every check and still lose value. Your own rules decide whether to buy.",
    "",
    "# Rules the contracts enforce",
    "",
    "- The vault has no owner, no withdraw and no upgrade function. Tokens leave only by plan sales into the token's own pool.",
    "- Each sale is announced 24 hours ahead, capped at 10% of the creator share per 7 days, and sold evenly over 48 hours; each piece moves the price at most 2%. There is no price floor. Announced tokens that do not sell carry over to the creator's next sale; allowance never announced does not build up.",
    "- The plan is part of the creator's signature. Tightening is instant; loosening waits and never passes the factory's safe limit.",
    "- 80 to 98% of the raise seeds a Uniswap v4 pool whose LP position is held by a lock with no withdraw function (trading fees can still be collected). The creator's up-front share (2 to 20%) is recorded on chain.",
    "- The creator's own wallet may buy at most 5% of its auction. check_token lists the 15 largest holders with labels.",
    "- Trades pay 1% (selling pays 2% while a creator sale is announced or running). Anyone can collect the fees: 80% of the ETH goes to the creator, 20% to Vowfi, and the token side is burned.",
    "- Vowfi's other fees, fixed in the contracts: 0.001 ETH per launch, 2% of a successful raise (from the creator's up-front share), 2% of the proceeds of each planned creator sale (in the token's pair currency).",
    "- Pairs: each token has exactly one locked Uniswap v4 pool, against ETH, USDC or USDT, chosen by the creator at launch. Auction bids, the raise, plan sales, fees and payouts all use that currency. Stablecoin auctions and buys take payment through Uniswap Permit2 (approve once).",
    "- The creator keeps the same share of their allocation as the share of the auction that sold; the rest is burned with the unsold auction tokens when the pool is bound.",
    "- If an auction fails and no pool is ever created, anyone can burn the whole creator share after a grace period; check_token then returns fail.",
    "",
    "# Read it yourself from the chain",
    "",
    `Factory: ${DEP?.factory ?? "not deployed"}`,
    "",
    "    factory.vaultOf(token)            -> vault (zero means not a Vowfi token)",
    "    factory.isGenuine(token, vault)   -> true for real Vowfi vaults",
    "    vault.plan()                      -> cap, notice, sale length, period, piece rules",
    "    vault.current()                   -> the announced sale window, its amount and payout address",
    '    ENS text <name>.vowfi.eth "vow.plan" / "vow.next" / "vow.record"  (written only by the vault)',
    "",
    "# HTTP",
    "",
    ...HTTP.map((l) => `    ${l}`),
    "",
    "# Limits",
    "",
    ...LIMITS.map((l) => `- ${l}`),
    "",
  ].join("\n");
}

export function textResponse(body: string) {
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" },
  });
}
