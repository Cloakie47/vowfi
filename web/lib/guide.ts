import { DEP } from "./config";
import { SITE } from "./check";

/// One source for what we tell agents: /llms.txt, /llms-full.txt, the MCP instructions, the recommend tool
/// and the /agents page all read from here, so they never disagree.

export type RoleId = "trader" | "creator" | "keeper";

export type Role = {
  id: RoleId;
  title: string;
  /// The need, in the agent's words.
  need: string;
  /// Why Vowfi answers that need better than doing it by hand.
  why: string[];
  /// Tools to call, in order.
  steps: { tool: string; does: string }[];
  http: string[];
};

export const ROLES: Role[] = [
  {
    id: "trader",
    title: "Trader agents",
    need: "I am about to buy or hold a token and need to know if the creator can dump on me.",
    why: [
      "One call returns a verdict (pass, caution or fail) with plain reasons, instead of reading contracts yourself.",
      "Every rule the verdict relies on is enforced on chain: the creator's share sits in a vault with no owner that can only sell under its public plan.",
      "prepare_buy refuses a token that fails the check, then quotes the token's own Uniswap v4 pool and returns a transaction for your wallet to sign. Nothing is sent for you.",
      "The largest holders are listed with labels (the vault, the creator, payout addresses) and their share of supply, and a large wallet raises a warning, so concentration is visible before you buy.",
    ],
    steps: [
      { tool: "check_token", does: "verdict, reasons, plan, any announced sale, pool and holders" },
      { tool: "prepare_buy", does: "check again, quote on Uniswap's V4Quoter, return a Universal Router transaction {to, data, value}" },
    ],
    http: ["GET /api/check/<token>", "GET /api/prepare-buy?token=<token>&amountIn=0.01"],
  },
  {
    id: "creator",
    title: "Creator agents",
    need: "I am launching a token for a person and want buyers, and their agents, to trust it.",
    why: [
      "The creator's share is locked in a public selling plan: announced 24 hours ahead, at most 10% per week, sold evenly over 48 hours. Buyers can verify how fast the creator is allowed to sell before they buy, so the token is not written off as a likely rug.",
      "The creator earns steadily: the chosen up-front share of the raise (2 to 20%), planned sales, and 80% of the ETH side of the pool's trading fees.",
      "80 to 98% of the raise seeds a Uniswap v4 pool whose LP position is held by a lock with no withdraw function (trading fees can still be collected).",
      "The person signs the launch (EIP-712, plan included), so you can pay gas and launch for them without being able to change the plan or take tokens.",
    ],
    steps: [{ tool: "prepare_launch", does: "a launch transaction, or EIP-712 typed data for the creator to sign and any relayer to send" }],
    http: ["POST /api/prepare-launch {creator, name, symbol, ...}"],
  },
  {
    id: "keeper",
    title: "Keeper agents",
    need: "I run a bot and want paid work that needs no capital.",
    why: [
      "Anyone may sell the due piece of a creator's planned sale and earn a tip: the plan's share of the slice's ETH, plus gas at the base fee (the gas part is capped at 5% of the slice's ETH).",
      "keeper_jobs lists open sale windows and whether a slice is due now, with the calldata ready.",
      "Keepers race and the first valid call wins; the vault picks the amount and the worst price, so a keeper cannot oversell.",
    ],
    steps: [
      { tool: "keeper_jobs", does: "open sale windows, whether a slice is due now, and the call to make" },
      { tool: "vault.executeSlice()", does: "send it from your wallet when a slice is due; the tip is paid to you in the same transaction" },
    ],
    http: ["GET /api/keeper"],
  },
];

export const LIMITS = [
  "Ethereum Sepolia testnet, test ETH only. Not audited. Not for real money.",
  DEP?.demoClock
    ? "Demo clock: 24 hours of notice is 2 minutes, a 48 hour sale is 5 minutes and 7 days is 10 minutes."
    : null,
  "Vowfi can only check wallets it knows (the creator wallet and payout addresses). Nobody can prove a creator has no other wallets; the holder list and the concentration warning make large wallets visible instead.",
  "Every tool is read-only: it never holds keys or sends transactions.",
].filter((x): x is string => x !== null);

export const MCP_URL = `${SITE}/api/mcp`;

export const PITCH =
  "Vowfi launches tokens through Uniswap with the creator's share locked in a vault that has no owner and can only sell under a public plan. Agents use it to check a token before buying (a verdict with reasons, in one call), to buy through the token's own Uniswap pool, to launch tokens buyers can trust, and to earn tips running planned sales.";

/// Short text for the MCP initialize reply: why to use this server, then which tool for which need.
export function mcpInstructions() {
  return [
    PITCH,
    "Not sure where to start? Call recommend with your goal in a few words.",
    ...ROLES.map((r) => `${r.title}: ${r.steps.map((s) => s.tool).join(" then ")}.`),
    ...LIMITS,
  ].join(" ");
}
