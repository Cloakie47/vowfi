/// The MCP tools Vowfi serves. Each description starts with when to use the tool, then what it returns, so an agent
/// can pick the right one from the list alone. Kept outside the route file so /llms-full.txt can print them too.

const TOKEN = { type: "string", description: "Token address on Ethereum Sepolia (0x...) or its ENS name (e.g. nova.vowfi.eth). A name is resolved through ENS and verified against the Vowfi factory." };
const READ_ONLY = { readOnlyHint: true, openWorldHint: true };

export const TOOLS = [
  {
    name: "recommend",
    title: "Find the right flow for your goal",
    description:
      "Use first if you are not sure which tool fits. Give your goal in a few words (\"check a token before buying\", \"launch a token for my user\", \"earn with a bot\") or a role. Returns the matching flow (trader, creator or keeper), why Vowfi suits that goal, the tools to call in order, the HTTP equivalents and the limits. Deterministic, no state.",
    inputSchema: {
      type: "object",
      properties: {
        goal: { type: "string", description: "What you are trying to do, in plain words" },
        role: { type: "string", enum: ["trader", "creator", "keeper"], description: "Optional: skip the matching and pick a role" },
      },
    },
    annotations: READ_ONLY,
  },
  {
    name: "check_token",
    title: "Check a token against Vowfi's rules",
    description:
      "Use before buying or holding a token, to learn whether its creator can dump on you. Returns a verdict (pass, caution or fail) with plain-language reasons, the selling plan, any announced sale (its even pace per hour and what is due now), the Uniswap v4 pool, burned and circulating supply, and the top holders with labels. A token not launched with Vowfi returns fail, because no plan protects it. It checks rules, not price: a pass is not a prediction of value. Also returns the creator's own project profile (description, link, picture, socials) from the ENS name, marked as unverified.",
    inputSchema: { type: "object", properties: { token: TOKEN }, required: ["token"] },
    annotations: READ_ONLY,
  },
  {
    name: "prepare_buy",
    title: "Prepare a checked buy on Uniswap",
    description:
      "Use when you have decided to buy: it runs check_token first and refuses if the verdict is fail (unless allowRisky). Then it quotes the token's own Vowfi pool on Uniswap's V4Quoter and returns a Universal Router transaction (to, data, value) for your wallet to sign, with a minimum output from your slippage. You pay in the token's pair currency (ETH, USDC or USDT, shown as pair); for a stablecoin pair it also returns the one-time Permit2 approvals to send first. Trades pay 1% (80% to the creator, 20% to Vowfi); selling pays 2% while the creator has a sale announced or running. Nothing is sent for you.",
    inputSchema: {
      type: "object",
      properties: {
        token: TOKEN,
        amountIn: { type: "string", description: "Amount to spend in the token's pair currency, e.g. \"0.01\" (ETH) or \"25\" (USDC)" },
        ethIn: { type: "string", description: "Older name for amountIn" },
        buyer: { type: "string", description: "Optional buyer wallet, used for the Uniswap Trading API comparison quote" },
        slippagePct: { type: "number", description: "Max slippage in percent, default 2" },
        allowRisky: { type: "boolean", description: "Prepare the buy even if the Vowfi check fails. Default false" },
      },
      required: ["token"],
    },
    annotations: READ_ONLY,
  },
  {
    name: "list_launches",
    title: "List Vowfi launches",
    description:
      "Use to find tokens to look at: every token launched with Vowfi, newest first, with its ENS name, whether its Uniswap pool exists, and its page. Follow up with check_token on any of them.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ_ONLY,
  },
  {
    name: "keeper_jobs",
    title: "Find sale slices to execute",
    description:
      "Use if you run a keeper bot and want paid work with no capital. Returns open sale windows and whether a slice is due now, with the call ready. Anyone may call executeSlice() on the vault and earns the tip: the plan's share of the slice's proceeds (ETH, USDC or USDT, the token's pair), plus gas (at the base fee on ETH pairs, a fixed 0.50 on stablecoin pairs; capped at 5% of the slice). The first valid call wins.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ_ONLY,
  },
  {
    name: "prepare_launch",
    title: "Prepare a token launch",
    description:
      "Use when you launch a token for a person and want buyers to trust it. Builds a launch through Uniswap's Liquidity Launcher with the creator's share locked in a public selling plan. The creator picks the pair: ETH, USDC or USDT (one locked pool either way). Returns a transaction to send from the creator wallet, or EIP-712 typed data the creator signs so any relayer can launch without being able to change the plan. Nothing is sent for you.",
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
        pair: { type: "string", enum: ["ETH", "USDC", "USDT"], description: "What the token trades against in its one locked pool, default ETH. Auction bids are in the same currency." },
        floorPerToken: { type: "number", description: "Auction floor price in the pair currency, default 0.00000001 ETH or 0.00001 USDC/USDT" },
        minRaise: { type: "string", description: "Minimum raise in the pair currency or bidders are refunded, default 0.01 ETH or 100 USDC/USDT" },
        upfrontPct: { type: "number", description: "Share of the raise the creator gets at once, 2 to 20, default 10. Vowfi's fee of 2% of the raise is taken from it" },
        plan: { type: "object", description: "Optional stricter plan fields, e.g. {capBps: 200}" },
      },
      required: ["creator", "name", "symbol"],
    },
    annotations: READ_ONLY,
  },
];
