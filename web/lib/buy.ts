import {
  type Address, type Hex, type PublicClient, encodeAbiParameters, encodeFunctionData, encodePacked, formatEther,
  formatUnits, isAddress, parseAbi, zeroAddress,
} from "viem";
import { DEP } from "./config";
import { checkInput, resolveTokenInput } from "./check";
import { vowVaultAbi, vowFactoryAbi } from "./abis";
import { quoteFor, parseQuote } from "./pairs";
import { permit2Steps } from "./permit2";

/// Uniswap v4 on Ethereum Sepolia (developers.uniswap.org, v4 deployments).
const quoterAbi = parseAbi([
  "function quoteExactInputSingle(((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)",
]);
export const routerAbi = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);

// Universal Router command and v4 router actions.
const V4_SWAP = 0x10;
const SWAP_EXACT_IN_SINGLE = 0x06;
const SETTLE_ALL = 0x0c;
const TAKE_ALL = 0x0f;

const POOL_KEY = {
  type: "tuple",
  components: [
    { name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" },
    { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" },
  ],
} as const;

/// amountIn is in the token's pair currency (ETH, USDC or USDT); ethIn is its older name.
export type BuyInput = { token: string; amountIn?: string; ethIn?: string; buyer?: string; slippagePct?: number; allowRisky?: boolean };

/// Builds a buy for a buyer agent: runs the Vowfi check first, quotes the exact Vowfi pool on
/// Uniswap's V4Quoter, and returns a Universal Router transaction for the buyer to sign. Nothing is sent.
/// With UNISWAP_API_KEY set on the server, a Uniswap Trading API quote is added for comparison.
export async function prepareBuy(c: PublicClient, i: BuyInput) {
  if (!DEP) throw new Error("no deployment configured");
  const resolved = await resolveTokenInput(c, String(i.token ?? ""));
  if ("error" in resolved) {
    return { ok: false as const, refused: resolved.error.text, safety: { verdict: "fail" as const, summary: resolved.error.text, reasons: [resolved.error] } };
  }
  if (i.buyer && !isAddress(i.buyer)) throw new Error("buyer must be an address");
  const token = resolved.token;
  const raw = String(i.amountIn ?? i.ethIn ?? "0");
  const slippagePct = Math.min(Math.max(i.slippagePct ?? 2, 0.1), 50);

  const check = await checkInput(c, resolved.ens ? resolved.ens.name : token);
  const safety = { verdict: check.verdict, summary: check.summary, reasons: check.reasons };
  if (check.verdict === "fail" && !i.allowRisky) {
    return { ok: false as const, refused: "The Vowfi check failed, so no buy was prepared. Pass allowRisky: true to override.", safety };
  }

  const vault = await c.readContract({ address: DEP.factory, abi: vowFactoryAbi, functionName: "vaultOf", args: [token] });
  if (vault === zeroAddress) throw new Error("not a Vowfi token");
  const bound = await c.readContract({ address: vault, abi: vowVaultAbi, functionName: "poolBound" });
  if (!bound) return { ok: false as const, refused: "The Uniswap pool is not live yet (the auction is still running or the pool is not bound).", safety };
  const key = await c.readContract({ address: vault, abi: vowVaultAbi, functionName: "poolKey" });
  // The pool's pair: ETH, or a stablecoin (older vaults have no quote() and are ETH).
  const [quoteAddr, tokenIs0] = await Promise.all([
    c.readContract({ address: vault, abi: vowVaultAbi, functionName: "quote" }).catch(() => zeroAddress),
    c.readContract({ address: vault, abi: vowVaultAbi, functionName: "tokenIsCurrency0" }).catch(() => false),
  ]);
  const q = quoteFor(quoteAddr);
  const ethIn = parseQuote(raw, q); // amount in the pair currency (named ethIn for older callers)
  if (ethIn <= 0n || ethIn >= 1n << 128n) throw new Error(`amountIn must be a positive amount of ${q.symbol}, e.g. "${q.native ? "0.01" : "25"}"`);
  const zeroForOne = !tokenIs0; // buying: pay the quote currency, receive the token
  const [payCurrency, getCurrency] = tokenIs0 ? [key.currency1, key.currency0] : [key.currency0, key.currency1];

  // V4Quoter reverts internally to return its result, so it is read with a simulated call.
  const { result } = await c.simulateContract({
    address: DEP.v4Quoter, abi: quoterAbi, functionName: "quoteExactInputSingle",
    args: [{ poolKey: key, zeroForOne, exactAmount: ethIn, hookData: "0x" }],
  });
  const [amountOut, gasEstimate] = result;
  const minOut = (amountOut * BigInt(Math.round((100 - slippagePct) * 100))) / 10_000n;

  // The Sepolia Universal Router uses the newer v4 router params, with a per-hop slippage field before hookData
  // (0 = no extra limit; amountOutMinimum still protects the buyer). Without it, hookData is misread and only
  // pools whose currency0 is ETH (address 0) happen to decode.
  const actions = encodePacked(["uint8", "uint8", "uint8"], [SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL]);
  const params: Hex[] = [
    encodeAbiParameters(
      [{
        type: "tuple",
        components: [
          { ...POOL_KEY, name: "poolKey" }, { name: "zeroForOne", type: "bool" }, { name: "amountIn", type: "uint128" },
          { name: "amountOutMinimum", type: "uint128" }, { name: "maxHopSlippage", type: "uint256" },
          { name: "hookData", type: "bytes" },
        ],
      }],
      [{ poolKey: key, zeroForOne, amountIn: ethIn, amountOutMinimum: minOut, maxHopSlippage: 0n, hookData: "0x" }],
    ),
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [payCurrency, ethIn]),
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [getCurrency, minOut]),
  ];
  const input = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, params]);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
  const args = [encodePacked(["uint8"], [V4_SWAP]), [input], deadline] as const;
  const data = encodeFunctionData({ abi: routerAbi, functionName: "execute", args });
  const value = q.native ? ethIn : 0n;
  // Stablecoin pairs: the router pulls the stablecoin through Permit2, so the buyer approves first (once).
  const approvals = q.native ? [] : await permit2Steps(c, q.address, q.symbol, DEP.universalRouter, ethIn, i.buyer as Address | undefined);
  const fmtQ = (v: bigint) => formatUnits(v, q.decimals);

  return {
    ok: true as const,
    safety,
    quote: {
      pair: q.symbol, amountIn: fmtQ(ethIn), tokensOut: formatEther(amountOut), minTokensOut: formatEther(minOut), slippagePct,
      pricePerToken: amountOut > 0n ? Number(fmtQ(ethIn)) / Number(formatEther(amountOut)) : null,
      ethIn: fmtQ(ethIn), ethPerToken: amountOut > 0n ? Number(fmtQ(ethIn)) / Number(formatEther(amountOut)) : null,
      buyFee: "1%",
      sellFeeNote: "Selling pays 1%, or 2% while the creator has a sale announced or running (VowHook). Trading fees go 80% to the creator and 20% to Vowfi.",
      source: "Uniswap V4Quoter, exact Vowfi pool",
      gasEstimate: gasEstimate.toString(),
    },
    pool: { key, hook: key.hooks },
    pair: { symbol: q.symbol, address: q.address, decimals: q.decimals },
    /// Stablecoin pairs: send these first, in order (each once per wallet). Empty for ETH pairs.
    approvals: approvals.map((a) => ({ label: a.label, to: a.address, data: encodeFunctionData({ abi: a.abi, functionName: "approve", args: a.args as never }) })),
    approvalCalls: approvals,
    tx: { chainId: 11155111, to: DEP.universalRouter, data, value: value.toString(), deadline: Number(deadline) },
    /// The same call for viem/wagmi writeContract (routerAbi is exported from this file).
    call: { address: DEP.universalRouter, functionName: "execute" as const, args, value },
    note: q.native
      ? "Send tx from the buyer wallet (value is in wei). The tokens go to the sender. Nothing was sent."
      : `Send the approvals first (if any), then tx from the buyer wallet. You pay ${q.symbol}; value is 0. The tokens go to the sender. Nothing was sent.`,
    uniswapApi: q.native ? await tradingApiQuote(token, ethIn, (i.buyer as Address) ?? zeroAddress) : { used: false, note: "Trading API comparison is only used for ETH pairs." },
  };
}

/// Optional: a quote from the Uniswap Trading API (needs UNISWAP_API_KEY on the server).
async function tradingApiQuote(token: Address, ethIn: bigint, swapper: Address) {
  const key = process.env.UNISWAP_API_KEY;
  if (!key) return { used: false, note: "Set UNISWAP_API_KEY on the server to add a Uniswap Trading API quote." };
  try {
    const r = await fetch("https://trade-api.gateway.uniswap.org/v1/quote", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key },
      body: JSON.stringify({
        type: "EXACT_INPUT", amount: ethIn.toString(), tokenInChainId: 11155111, tokenOutChainId: 11155111,
        tokenIn: zeroAddress, tokenOut: token, swapper: swapper === zeroAddress ? "0x000000000000000000000000000000000000dEaD" : swapper,
        protocols: ["V4"],
      }),
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json();
    if (!r.ok) return { used: true, ok: false, error: j?.detail ?? j?.errorCode ?? r.status };
    return { used: true, ok: true, routing: j.routing, tokensOut: j.quote?.output?.amount ? formatEther(BigInt(j.quote.output.amount)) : null };
  } catch (e) {
    return { used: true, ok: false, error: String((e as Error).message ?? e) };
  }
}
