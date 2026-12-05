// Demo tokens for the ninth deployment: HODL on an ETH pair and DDOG on a USDC pair, launched, bid on,
// settled into locked Uniswap pools and bought, all by the test wallets in ../.env.agents.
// Needs the site running locally (it builds the launch and buy transactions): API=http://localhost:3100
// Usage from web/: node scripts/demo-v9.mjs
import { readFileSync, writeFileSync } from "node:fs";
import {
  createPublicClient, createWalletClient, http, parseAbi, parseEther, parseUnits, formatEther, formatUnits, zeroAddress, maxUint256,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { vowFactoryAbi, vowVaultAbi } from "../lib/abis.ts";

const env = Object.fromEntries(
  readFileSync(new URL("../../.env.agents", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => l.trim().split("=")),
);
const dep = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
const API = process.env.API ?? "http://localhost:3100";
const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const pc = createPublicClient({ chain: sepolia, transport: http(RPC) });
const acct = (n) => privateKeyToAccount(env[`${n}_KEY`]);
const wallet = (n) => createWalletClient({ account: acct(n), chain: sepolia, transport: http(RPC) });
const addr = (n) => acct(n).address;

const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const SWAP_ROUTER02 = "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E"; // Uniswap v3 on Sepolia
const WETH = "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14";
const cca = parseAbi([
  "function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes hookData) payable returns (uint256)",
  "function clearingPrice() view returns (uint256)",
  "function currencyRaised() view returns (uint256)",
  "function isGraduated() view returns (bool)",
  "function endBlock() view returns (uint64)",
  "function startBlock() view returns (uint64)",
  "function checkpoint()",
  "function exitBid(uint256)",
  "function exitPartiallyFilledBid(uint256, uint64, uint64)",
  "function claimTokens(uint256)",
  "function lastCheckpointedBlock() view returns (uint64)",
  "function checkpoints(uint64) view returns (uint256 clearingPrice, uint256, uint256, uint24, uint64 prev, uint64 next)",
  "event BidSubmitted(uint256 indexed id, address indexed owner, uint256 price, uint128 amount)",
]);
const erc20 = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function approve(address, uint256)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
const permit2 = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)"]);
const router02 = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)",
]);

const log = [];
const note = (...a) => {
  const line = a.map((x) => (typeof x === "bigint" ? x.toString() : x)).join(" ");
  console.log(line);
  log.push(line);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = () => writeFileSync(new URL("../../deployments/demo-v9.txt", import.meta.url), log.join("\n") + "\n");

async function send(who, req, tries = 3) {
  for (let i = 0; ; i++) {
    try {
      const w = wallet(who);
      const hash = req.data
        ? await w.sendTransaction({ to: req.to, data: req.data, value: req.value ?? 0n, gas: req.gas })
        : await w.writeContract({ ...req, account: w.account, gas: req.gas });
      const r = await pc.waitForTransactionReceipt({ hash, timeout: 180_000 });
      if (r.status !== "success") return { ok: false, err: "reverted", hash };
      return { ok: true, gas: r.gasUsed, hash };
    } catch (e) {
      const msg = String(e.shortMessage ?? e.message ?? e).split("\n")[0];
      if (i + 1 >= tries || /revert/i.test(msg)) return { ok: false, err: msg };
      await sleep(4000);
    }
  }
}
async function untilBlock(n) {
  while ((await pc.getBlockNumber()) < n) await sleep(6000);
}
async function post(path, body) {
  const r = await fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${JSON.stringify(j).slice(0, 300)}`);
  return j;
}

// Pair units: price steps are 1e-8 ETH per token, or 0.000001 USDC per token.
const Q96 = 1n << 96n;
const PAIRS = {
  ETH: { step: Q96 / 100_000_000n, dec: 18, sym: "ETH", parse: (v) => parseEther(v), fmt: (v) => formatEther(v) },
  USDC: { step: (Q96 * 1_000_000n) / 10n ** 24n, dec: 6, sym: "USDC", parse: (v) => parseUnits(v, 6), fmt: (v) => formatUnits(v, 6) },
};

async function launch(who, input) {
  const p = await post("/api/prepare-launch", { creator: addr(who), auctionBlocks: 50, ...input });
  const gas = await pc.estimateGas({ account: addr(who), to: p.tx.to, data: p.tx.data, value: BigInt(p.tx.value) });
  const r = await send(who, { to: p.tx.to, data: p.tx.data, value: BigInt(p.tx.value), gas: (gas * 13n) / 10n });
  note(`  ${who} launches ${input.symbol} on a ${input.pair} pair: ${r.ok ? "ok tx " + r.hash : "FAILED " + r.err}`);
  if (!r.ok) throw new Error("launch failed");
  return info(p.token, input.symbol, PAIRS[input.pair], dep[input.pair.toLowerCase()] ?? zeroAddress);
}

async function info(token, label, unit, quote) {
  const vault = await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "vaultOf", args: [token] });
  const launchBlock = await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "launchBlock", args: [token] });
  const logs = await pc.getContractEvents({ address: token, abi: erc20, eventName: "Transfer", fromBlock: launchBlock, toBlock: launchBlock });
  const skip = new Set([zeroAddress, vault, dep.lbpStrategy, dep.launcher].map((a) => a.toLowerCase()));
  const auction = logs.find((l) => !skip.has(l.args.to.toLowerCase())).args.to;
  const endBlock = await pc.readContract({ address: auction, abi: cca, functionName: "endBlock" });
  const startBlock = await pc.readContract({ address: auction, abi: cca, functionName: "startBlock" });
  note(`  ${label}: token ${token}, vault ${vault}, auction ${auction}, blocks ${startBlock} to ${endBlock}`);
  return { token, vault, auction, startBlock, endBlock, launchBlock, label, unit, quote };
}

async function bid(t, who, amount, steps) {
  const u = t.unit;
  const clearing = await pc.readContract({ address: t.auction, abi: cca, functionName: "clearingPrice" });
  let max = u.step * BigInt(steps);
  if (max <= clearing) max = clearing + u.step;
  const value = u.parse(amount);
  if (t.quote !== zeroAddress) {
    // Stablecoin bids are pulled through Permit2: approve the token to Permit2, then Permit2 to the auction.
    await send(who, { address: t.quote, abi: erc20, functionName: "approve", args: [PERMIT2, maxUint256] });
    await send(who, { address: PERMIT2, abi: permit2, functionName: "approve", args: [t.quote, t.auction, (1n << 160n) - 1n, 2n ** 48n - 1n] });
  }
  const r = await send(who, {
    address: t.auction, abi: cca, functionName: "submitBid", args: [max, value, addr(who), "0x"], value: t.quote === zeroAddress ? value : 0n,
  });
  note(`  ${who} bids ${amount} ${u.sym} on ${t.label} at max ${u.fmt((max * 10n ** BigInt(u.dec === 6 ? 18 : 18)) / Q96)} ${u.sym}/token:`, r.ok ? "ok" : `FAILED ${r.err}`);
}

async function hints(auction, maxPrice) {
  let b = await pc.readContract({ address: auction, abi: cca, functionName: "lastCheckpointedBlock" });
  const list = [];
  while (b !== 0n && list.length < 500) {
    const cp = await pc.readContract({ address: auction, abi: cca, functionName: "checkpoints", args: [b] });
    list.unshift({ block: b, price: cp[0] });
    b = cp[4];
  }
  let lastFull = 0n, outbid = 0n;
  for (const cp of list) {
    if (cp.price < maxPrice) lastFull = cp.block;
    if (cp.price > maxPrice && outbid === 0n) outbid = cp.block;
  }
  return { lastFull, outbid };
}

async function settle(t, creator) {
  const u = t.unit;
  await untilBlock(t.endBlock + 2n);
  await send("KEEPER_1", { address: t.auction, abi: cca, functionName: "checkpoint" });
  const graduated = await pc.readContract({ address: t.auction, abi: cca, functionName: "isGraduated" });
  const clearing = await pc.readContract({ address: t.auction, abi: cca, functionName: "clearingPrice" });
  const raised = await pc.readContract({ address: t.auction, abi: cca, functionName: "currencyRaised" });
  note(`${t.label} auction ended: graduated ${graduated}, raised ${u.fmt(raised)} ${u.sym}`);
  const events = await pc.getContractEvents({ address: t.auction, abi: cca, eventName: "BidSubmitted", fromBlock: t.launchBlock });
  const byAddr = Object.fromEntries(Object.keys(env).filter((k) => k.endsWith("_KEY")).map((k) => [addr(k.slice(0, -4)).toLowerCase(), k.slice(0, -4)]));
  for (const e of events) {
    const who = byAddr[e.args.owner.toLowerCase()];
    let r;
    if (!graduated || e.args.price > clearing) {
      r = await send(who, { address: t.auction, abi: cca, functionName: "exitBid", args: [e.args.id] });
    } else {
      const h = await hints(t.auction, e.args.price);
      r = await send(who, { address: t.auction, abi: cca, functionName: "exitPartiallyFilledBid", args: [e.args.id, h.lastFull, h.outbid] });
    }
    let claimed = "";
    if (r.ok && graduated) {
      const c = await send(who, { address: t.auction, abi: cca, functionName: "claimTokens", args: [e.args.id] });
      claimed = c.ok ? "claimed" : `claim FAILED ${c.err}`;
    }
    const tok = await pc.readContract({ address: t.token, abi: erc20, functionName: "balanceOf", args: [e.args.owner] });
    note(`  ${who} bid #${e.args.id} (${u.fmt(e.args.amount)} ${u.sym}): settled ${r.ok ? "ok" : "FAILED " + r.err} ${claimed}; holds ${formatEther(tok)} ${t.label}`);
  }
  if (!graduated) return false;
  const m = await send("KEEPER_1", { address: dep.lbpStrategy, abi: parseAbi(["function migrate(address)"]), functionName: "migrate", args: [t.auction], gas: 8_000_000n });
  note(`  ${t.label} pool created by a keeper: ${m.ok ? "ok tx " + m.hash : "FAILED " + m.err}`);
  // The locked LP position is minted to the lock in the migrate transaction itself.
  const rc = m.ok ? await pc.getTransactionReceipt({ hash: m.hash }) : { logs: [] };
  const T = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const mint = rc.logs.find((l) => l.address.toLowerCase() === dep.positionManager.toLowerCase() && l.topics[0] === T && l.topics.length === 4);
  if (!mint) { note(`  ${t.label}: no LP position was minted (pool creation failed inside migrate)`); return false; }
  const lpId = BigInt(mint.topics[3]);
  const bnd = await send("KEEPER_1", { address: t.vault, abi: vowVaultAbi, functionName: "bindPool", args: [lpId] });
  note(`  ${t.label} vault bound to its locked pool (LP #${lpId}): ${bnd.ok ? "ok" : "FAILED " + bnd.err}`);
  const rel = await send(creator, { address: t.vault, abi: vowVaultAbi, functionName: "releaseProceeds" });
  note(`  ${t.label} creator's up-front share released: ${rel.ok ? "ok" : rel.err}`);
  const [share, alloc, burned] = await Promise.all(["creatorShare", "allocation", "totalBurned"].map((fn) => pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: fn })));
  note(`  ${t.label} creator keeps ${formatEther(share)} of ${formatEther(alloc)}; burned ${formatEther(burned)}`);
  return true;
}

async function buy(t, who, amount) {
  const r = await fetch(`${API}/api/prepare-buy?token=${t.token}&amountIn=${amount}&buyer=${addr(who)}`);
  const p = await r.json();
  if (!p.ok) return note(`  ${who} buy of ${t.label} refused: ${p.refused ?? JSON.stringify(p).slice(0, 200)}`);
  for (const a of p.approvals) {
    const s = await send(who, { to: a.to, data: a.data });
    note(`    approval: ${a.label}: ${s.ok ? "ok" : "FAILED " + s.err}`);
  }
  const before = await pc.readContract({ address: t.token, abi: erc20, functionName: "balanceOf", args: [addr(who)] });
  const s = await send(who, { to: p.tx.to, data: p.tx.data, value: BigInt(p.tx.value) });
  const after = await pc.readContract({ address: t.token, abi: erc20, functionName: "balanceOf", args: [addr(who)] });
  note(`  ${who} buys ${t.label} with ${amount} ${p.pair.symbol} (check: ${p.safety.verdict}, quoted ${Number(p.quote.tokensOut).toFixed(0)}): ${s.ok ? `ok, received ${formatEther(after - before)} ${t.label}, tx ${s.hash}` : "FAILED " + s.err}`);
}

// ---------------------------------------------------------------------------------------------
note(`Ninth deployment demo run, factory ${dep.factory}`);

note("== Top up bidders with test ETH from a creator wallet");
for (const who of ["BIDDER_1", "BIDDER_2", "BIDDER_3", "BIDDER_4"]) {
  const bal = await pc.getBalance({ address: addr(who) });
  if (bal >= parseEther("0.04")) continue;
  const r = await send("CREATOR_A", { to: addr(who), data: "0x", value: parseEther("0.04") - bal + parseEther("0.005") });
  note(`  ${who} topped up to about 0.045 ETH: ${r.ok ? "ok" : "FAILED " + r.err}`);
}

note("== Test USDC for the bidders: swap a little test ETH on Uniswap v3 Sepolia (no real money)");
for (const [who, eth] of [["BIDDER_1", "0.006"], ["BIDDER_3", "0.004"], ["BIDDER_4", "0.006"], ["BIDDER_2", "0.002"]]) {
  let bal = await pc.readContract({ address: dep.usdc, abi: erc20, functionName: "balanceOf", args: [addr(who)] });
  if (bal >= 90_000_000n) { note(`  ${who} already holds ${formatUnits(bal, 6)} USDC`); continue; }
  let r;
  for (const fee of [500, 3000]) {
    r = await send(who, {
      address: SWAP_ROUTER02, abi: router02, functionName: "exactInputSingle",
      args: [{ tokenIn: WETH, tokenOut: dep.usdc, fee, recipient: addr(who), amountIn: parseEther(eth), amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
      value: parseEther(eth), gas: 700_000n,
    });
    if (r.ok) break;
  }
  bal = await pc.readContract({ address: dep.usdc, abi: erc20, functionName: "balanceOf", args: [addr(who)] });
  note(`  ${who} swaps ${eth} ETH: ${r.ok ? "ok" : "FAILED " + r.err}; holds ${formatUnits(bal, 6)} USDC`);
}

note("== Creators launch");
const H = await launch("CREATOR_A", {
  name: "HODL", symbol: "HODL", pair: "ETH", label: "hodl",
  description: "A coin for people who buy and hold. The creator share sells only under its public plan.",
  website: "https://vowfi-five.vercel.app", image: "https://vowfi-five.vercel.app/demo/hodl.svg",
});
const D = await launch("CREATOR_B", {
  name: "Dollar Dog", symbol: "DDOG", pair: "USDC", label: "ddog",
  description: "The first Vowfi token paired with USDC: bids, trades and creator proceeds are all in dollars.",
  website: "https://vowfi-five.vercel.app",
});
save();

note("== Bidders bid (HODL in ETH, DDOG in USDC through Permit2)");
// An auction opens a few blocks after its launch transaction; bids before that revert with AuctionNotStarted.
await untilBlock((H.startBlock > D.startBlock ? H.startBlock : D.startBlock) + 1n);
await bid(H, "BIDDER_1", "0.03", 3);
await bid(H, "BIDDER_2", "0.02", 4);
await bid(D, "BIDDER_1", "120", 30);
await bid(D, "BIDDER_3", "120", 40);
await bid(H, "BIDDER_3", "0.02", 5);
await bid(D, "BIDDER_4", "150", 25);
await bid(H, "BIDDER_4", "0.02", 3);
save();

note("== Auctions end; keepers create the pools");
const hOk = await settle(H, "CREATOR_A");
const dOk = await settle(D, "CREATOR_B");
save();

note("== Buyers trade through Uniswap after the Vowfi check");
if (hOk) await buy(H, "BIDDER_2", "0.003");
if (dOk) await buy(D, "BIDDER_2", "20");
if (dOk) await buy(D, "BIDDER_4", "10");
save();
note("log written to deployments/demo-v9.txt");
save();
