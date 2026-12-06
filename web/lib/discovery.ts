import { createHash } from "node:crypto";
import { SITE } from "./check";
import { DEP } from "./config";
import { MCP_URL, PITCH } from "./guide";
import { TOOLS } from "./mcpTools";

/// Standard discovery files for agents and crawlers. All of them describe things that already exist
/// (the MCP server, the HTTP API, /llms.txt); none adds a new capability. Served through
/// next.config.ts rewrites from /.well-known/... and the root paths.

const HOST = new URL(SITE).host;

export const ROBOTS = [
  "# Vowfi: crawlers and AI agents are welcome. Testnet demo on Ethereum Sepolia.",
  "",
  "User-agent: *",
  "Allow: /",
  "Content-Signal: search=yes, ai-input=yes, ai-train=no",
  "",
  "# AI search crawlers (pages AI assistants use in answers)",
  "User-agent: OAI-SearchBot",
  "User-agent: Claude-SearchBot",
  "User-agent: PerplexityBot",
  "Allow: /",
  "Content-Signal: search=yes, ai-input=yes, ai-train=no",
  "",
  "# User-triggered fetchers",
  "User-agent: ChatGPT-User",
  "User-agent: Claude-User",
  "User-agent: Perplexity-User",
  "Allow: /",
  "Content-Signal: search=yes, ai-input=yes, ai-train=no",
  "",
  "# AI training crawlers",
  "User-agent: GPTBot",
  "User-agent: ClaudeBot",
  "User-agent: Google-Extended",
  "User-agent: Applebot-Extended",
  "User-agent: CCBot",
  "User-agent: Bytespider",
  "User-agent: Amazonbot",
  "Allow: /",
  "Content-Signal: search=yes, ai-input=yes, ai-train=no",
  "",
  `Sitemap: ${SITE}/sitemap.xml`,
  `Agentmap: ${SITE}/.well-known/ai-catalog.json`,
  "",
].join("\n");

export function sitemap(tokens: string[]) {
  const pages = ["/", "/app", "/launch", "/agents", "/llms.txt", "/llms-full.txt", ...tokens.map((t) => `/t/${t}`)];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...pages.map((p) => `  <url><loc>${SITE}${p}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
}

export const OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "Vowfi API",
    version: "1.0.0",
    description: `${PITCH} Read-only, no key. Ethereum Sepolia testnet. Vowfi checks rules, not price: a token can pass every check and still lose value.`,
  },
  servers: [{ url: SITE }],
  paths: {
    "/api/check/{token}": {
      get: {
        summary: "Check a token against Vowfi's rules",
        description: "Verdict pass, caution or fail with reason codes, the selling plan, next sale, pool and holders. Accepts a token address or a <label>.vowfi.eth name (verified against the factory).",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" }, example: "nova.vowfi.eth" }],
        responses: { "200": { description: "Check report (JSON)" } },
      },
    },
    "/api/proof/{token}": {
      get: {
        summary: "Five live enforcement tests",
        description: "The creator tries to break the plan in five ways; each attempt is simulated from the creator's address and the contract error is returned. Nothing is sent.",
        parameters: [{ name: "token", in: "path", required: true, schema: { type: "string" }, example: "nova.vowfi.eth" }],
        responses: { "200": { description: "Attempts and contract errors (JSON)" } },
      },
    },
    "/api/prepare-buy": {
      get: {
        summary: "Checked Uniswap buy",
        description: "Runs the Vowfi check, quotes the token's Uniswap v4 pool on V4Quoter and returns a Universal Router transaction for the buyer to sign.",
        parameters: [
          { name: "token", in: "query", required: true, schema: { type: "string" }, example: "nova.vowfi.eth" },
          { name: "amountIn", in: "query", required: true, description: "Amount to spend in the token's pair currency (ETH, USDC or USDT; see pair in the check report). ethIn is accepted as an older name.", schema: { type: "string" }, example: "0.001" },
          { name: "buyer", in: "query", required: false, schema: { type: "string" } },
        ],
        responses: { "200": { description: "Quote and transaction, or a refusal with reasons (JSON)" } },
      },
    },
    "/api/launches": { get: { summary: "Every Vowfi token", responses: { "200": { description: "Launches (JSON)" } } } },
    "/api/keeper": { get: { summary: "Open sale windows and pieces due now", responses: { "200": { description: "Keeper jobs (JSON)" } } } },
    "/api/recommend": {
      get: {
        summary: "Which flow fits your goal",
        parameters: [{ name: "goal", in: "query", required: false, schema: { type: "string" }, example: "check a token before buying" }],
        responses: { "200": { description: "Recommended flow (JSON)" } },
      },
    },
    "/api/prepare-launch": {
      post: {
        summary: "Prepare a launch transaction",
        description: "Returns a launch transaction and the EIP-712 payload the creator signs.",
        requestBody: { required: true, content: { "application/json": { schema: { type: "object" } } } },
        responses: { "200": { description: "Launch transaction (JSON)" } },
      },
    },
    "/api/health": { get: { summary: "Service status", responses: { "200": { description: "ok and the latest Sepolia block" } } } },
  },
};

export const API_CATALOG = {
  linkset: [
    {
      anchor: `${SITE}/api`,
      "service-desc": [{ href: `${SITE}/openapi.json`, type: "application/vnd.oai.openapi+json" }],
      "service-doc": [{ href: `${SITE}/llms-full.txt`, type: "text/plain" }, { href: `${SITE}/agents`, type: "text/html" }],
      status: [{ href: `${SITE}/api/health`, type: "application/json" }],
    },
    {
      anchor: MCP_URL,
      "service-desc": [{ href: `${SITE}/.well-known/mcp/server-card.json`, type: "application/json" }],
      "service-doc": [{ href: `${SITE}/llms.txt`, type: "text/plain" }],
    },
  ],
};

export function serverCard() {
  return {
    serverInfo: { name: "vowfi", title: "Vowfi", version: "1.0.0" },
    description: `${PITCH} Read-only, no key; you sign and send transactions yourself.`,
    protocolVersion: "2025-06-18",
    endpoint: MCP_URL,
    transport: { type: "streamable-http", endpoint: MCP_URL },
    capabilities: { tools: { listChanged: false } },
    authentication: { required: false },
    tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description })),
    documentation: `${SITE}/llms-full.txt`,
    ens: "vowfi.eth",
  };
}

export const SKILL_NAME = "vowfi-check-token";

export const SKILL_MD = `---
name: ${SKILL_NAME}
description: Check a Vowfi creator token on Ethereum Sepolia before buying it, verify the answer on chain, and optionally prepare a Uniswap buy.
---

# Check a Vowfi token before buying

Vowfi tokens keep the creator's share in a vault that can only sell under a public plan
(at most 10% per 7 days, 24 hours notice, sold evenly over 48 hours). Vowfi checks rules,
not price: a token can pass every check and still lose value.

## Steps

1. Find Vowfi: read the ENS text records of \`vowfi.eth\` on Ethereum Sepolia
   (\`agent-endpoint[mcp]\`, \`vow.factory\`), or use ${MCP_URL} directly.
2. Call the MCP tool \`check_token\` (or GET ${SITE}/api/check/<token>) with a token
   address or a name such as \`nova.vowfi.eth\`. You get a verdict (pass, caution, fail)
   and reason codes such as \`not_vowfi\`, \`launch_failed\`, \`concentration\`, \`sale_window\`.
3. Do not trust the answer alone: read \`vaultOf(token)\` on the factory from \`vow.factory\`.
   Zero means not a Vowfi token. For a name, the name's address record must equal that vault.
4. Apply your own rules. Refuse on \`fail\`; decide which warnings you accept.
5. To buy, call \`prepare_buy\` (or GET ${SITE}/api/prepare-buy?token=<token>&amountIn=0.001).
   It re-checks the token, quotes the Uniswap v4 pool on V4Quoter and returns a Universal
   Router transaction. A token trades against ETH, USDC or USDT (\`pair\` in the report); for a
   stablecoin pair, send the returned Permit2 \`approvals\` first. Simulate, then sign and send yourself.

Optional: GET ${SITE}/api/proof/<token> runs five live enforcement tests (the creator tries to
break the plan; each attempt is rejected by the contracts, with the error name).

Factory: ${DEP?.factory ?? "see vow.factory on vowfi.eth"}
Full guide: ${SITE}/llms-full.txt
`;

export const SKILL_DIGEST = `sha256:${createHash("sha256").update(SKILL_MD, "utf8").digest("hex")}`;

export const SKILLS_INDEX = {
  $schema: "https://schemas.agentskills.io/discovery/0.2.0/schema.json",
  skills: [
    {
      name: SKILL_NAME,
      type: "skill-md",
      description: "Check a Vowfi creator token before buying, verify it on chain, and prepare a Uniswap buy.",
      url: `${SITE}/.well-known/agent-skills/${SKILL_NAME}/SKILL.md`,
      digest: SKILL_DIGEST,
    },
  ],
};

export const AI_CATALOG = {
  specVersion: "1.0",
  host: { displayName: "Vowfi", identifier: `did:web:${HOST}`, documentation: `${SITE}/llms.txt` },
  entries: [
    {
      identifier: `urn:air:${HOST}:server:vowfi-mcp`,
      displayName: "Vowfi MCP server",
      description: "Check a creator token against Vowfi's rules, prepare a checked Uniswap buy, list launches and keeper jobs.",
      type: "application/mcp-server-card+json",
      url: `${SITE}/.well-known/mcp/server-card.json`,
      representativeQueries: [
        "is this token's creator allowed to dump on me",
        "check nova.vowfi.eth before buying",
        "prepare a Uniswap buy for a creator token on Sepolia",
        "which creator sales are due now",
      ],
    },
    {
      identifier: `urn:air:${HOST}:api:vowfi-http`,
      displayName: "Vowfi HTTP API",
      description: "The same checks over plain HTTP, plus five live enforcement tests per token.",
      type: "application/vnd.oai.openapi+json",
      url: `${SITE}/openapi.json`,
      representativeQueries: [
        "check a token address against the creator selling rules",
        "show contract errors when the creator tries to break the plan",
        "list every Vowfi launch",
      ],
    },
    {
      identifier: `urn:air:${HOST}:skill:${SKILL_NAME}`,
      displayName: "Check a Vowfi token before buying",
      type: "text/markdown",
      url: `${SITE}/.well-known/agent-skills/${SKILL_NAME}/SKILL.md`,
      representativeQueries: [
        "how should an agent verify a creator token before trading",
        "verify an ENS token name against its factory",
      ],
    },
  ],
};

export function jsonDoc(body: unknown, type = "application/json") {
  return new Response(JSON.stringify(body, null, 2), {
    headers: { "content-type": `${type}; charset=utf-8`, "access-control-allow-origin": "*", "cache-control": "public, max-age=300" },
  });
}
