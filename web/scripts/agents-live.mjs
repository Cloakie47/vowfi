// Live multi-agent run on Ethereum Sepolia. Bidder, keeper and creator agents use real test wallets
// (keys in ../.env.agents, gitignored). Usage from web/: node scripts/agents-live.mjs <tokenA> <tokenB>
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, http, parseAbi, parseEther, zeroAddress, formatEther, keccak256, encodeAbiParameters } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { vowFactoryAbi, vowVaultAbi } from "../lib/abis.ts";

const env = Object.fromEntries(
  readFileSync(new URL("../../.env.agents", import.meta.url), "utf8").split("\n").filter(Boolean).map((l) => l.split("=")),
);
const dep = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
const RPC = "https://ethereum-sepolia-rpc.publicnode.com";
const pc = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wallet = (name) => createWalletClient({ account: privateKeyToAccount(env[`${name}_KEY`]), chain: sepolia, transport: http(RPC) });

const cca = parseAbi([
  "function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes hookData) payable returns (uint256)",
  "function clearingPrice() view returns (uint256)",
  "function currencyRaised() view returns (uint256)",
  "function isGraduated() view returns (bool)",
  "function endBlock() view returns (uint64)",
  "function checkpoint()",
  "function exitBid(uint256)",
  "function exitPartiallyFilledBid(uint256, uint64, uint64)",
  "function claimTokens(uint256)",
  "function lastCheckpointedBlock() view returns (uint64)",
  "function checkpoints(uint64) view returns (uint256 clearingPrice, uint256, uint256, uint24, uint64 prev, uint64 next)",
  "function bids(uint256) view returns (uint64 startBlock, uint24 startCumulativeMps, uint64 exitedBlock, uint256 maxPrice, address owner, uint256 amountQ96, uint256 tokensFilled)",
  "event BidSubmitted(uint256 indexed id, address indexed owner, uint256 price, uint128 amount)",
]);
const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "event Transfer(address indexed from, address indexed to, uint256 value)"]);
const STEP = (1n << 96n) / 100_000_000n;
const log = [];
const note = (...a) => {
  const line = a.map((x) => (typeof x === "bigint" ? x.toString() : x)).join(" ");
  console.log(line);
  log.push(line);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(name, req, tries = 3) {
  const r = await sendOnce(name, req);
  // Public RPCs sometimes drop a request; a real revert has a message, a dropped request does not.
  if (!r.ok && tries > 1 && (!r.err || r.err === "undefined" || /timeout|fetch|rate|429/i.test(r.err))) {
    await sleep(3000);
    return send(name, req, tries - 1);
  }
  return r;
}

async function sendOnce(name, req) {
  const w = wallet(name);
  try {
    const { request } = await pc.simulateContract({ ...req, account: w.account });
    const gas = await pc.estimateContractGas({ ...req, account: w.account });
    const est = (gas * 16n) / 10n; // req.gas is a floor (migrate needs it, see lib/abis-extra.ts)
    const hash = await w.writeContract({ ...request, gas: req.gas && req.gas > est ? req.gas : est });
    const r = await pc.waitForTransactionReceipt({ hash });
    return { ok: r.status === "success", gas: r.gasUsed, hash, logs: r.logs };
  } catch (e) {
    return { ok: false, err: String(e?.shortMessage || e?.message || e).split("\n")[0] };
  }
}

async function untilBlock(n) {
  while ((await pc.getBlockNumber()) < n) await sleep(6000);
}
async function untilTime(t) {
  while ((await pc.getBlock()).timestamp < t) await sleep(4000);
}

async function info(token) {
  const vault = await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "vaultOf", args: [token] });
  const launchBlock = await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "launchBlock", args: [token] });
  const logs = await pc.getContractEvents({ address: token, abi: erc20, eventName: "Transfer", fromBlock: launchBlock, toBlock: launchBlock });
  const skip = new Set([zeroAddress, vault, dep.lbpStrategy, dep.launcher].map((a) => a.toLowerCase()));
  const auction = logs.find((l) => !skip.has(l.args.to.toLowerCase())).args.to;
  const endBlock = await pc.readContract({ address: auction, abi: cca, functionName: "endBlock" });
  return { token, vault, auction, endBlock, launchBlock };
}

async function bid(t, who, eth, steps, label) {
  const clearing = await pc.readContract({ address: t.auction, abi: cca, functionName: "clearingPrice" });
  let max = STEP * BigInt(steps);
  if (max <= clearing) {
    note(`  ${who} on ${label}: wanted max ${steps} steps but clearing is ${clearing / STEP}; agent raises to ${clearing / STEP + 1n}`);
    max = clearing + STEP;
  }
  const value = parseEther(eth);
  const r = await send(who, { address: t.auction, abi: cca, functionName: "submitBid", args: [max, value, wallet(who).account.address, "0x"], value });
  note(`  ${who} bids ${eth} ETH on ${label} at max ${max / STEP} steps:`, r.ok ? `ok gas ${r.gas}` : `FAILED ${r.err}`);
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

async function settleAll(t, label) {
  const graduated = await pc.readContract({ address: t.auction, abi: cca, functionName: "isGraduated" });
  const clearing = await pc.readContract({ address: t.auction, abi: cca, functionName: "clearingPrice" });
  const raised = await pc.readContract({ address: t.auction, abi: cca, functionName: "currencyRaised" });
  note(`${label} auction: graduated ${graduated}, raised ${formatEther(raised)} ETH, clearing ${clearing / STEP} steps`);
  const events = await pc.getContractEvents({ address: t.auction, abi: cca, eventName: "BidSubmitted", fromBlock: t.launchBlock });
  const byAddr = Object.fromEntries(Object.keys(env).filter((k) => !k.endsWith("_KEY")).map((k) => [env[k].toLowerCase(), k]));
  for (const e of events) {
    const who = byAddr[e.args.owner.toLowerCase()];
    const before = await pc.getBalance({ address: e.args.owner });
    let how = "exitBid";
    let r;
    if (!graduated || e.args.price > clearing) {
      r = await send(who, { address: t.auction, abi: cca, functionName: "exitBid", args: [e.args.id] });
    } else {
      const h = await hints(t.auction, e.args.price);
      how = `exitPartiallyFilledBid(${h.lastFull}, ${h.outbid})`;
      r = await send(who, { address: t.auction, abi: cca, functionName: "exitPartiallyFilledBid", args: [e.args.id, h.lastFull, h.outbid] });
    }
    let claimed = "";
    if (r.ok && graduated) {
      const c = await send(who, { address: t.auction, abi: cca, functionName: "claimTokens", args: [e.args.id] });
      claimed = c.ok ? "claimed" : `claim FAILED ${c.err}`;
    }
    const after = await pc.getBalance({ address: e.args.owner });
    const tok = await pc.readContract({ address: t.token, abi: erc20, functionName: "balanceOf", args: [e.args.owner] });
    note(`  ${who} bid #${e.args.id} (${formatEther(e.args.amount)} ETH, max ${e.args.price / STEP}): ${how} ${r.ok ? "ok" : "FAILED " + r.err} ${claimed}; refund ~${formatEther(after - before)} ETH; holds ${formatEther(tok)} tokens`);
  }
}

async function runWindow(t, label) {
  const w = await pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: "current" });
  const [amount, , start, end] = w;
  const plan = await pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: "plan" });
  note(`${label} window: ${formatEther(amount)} tokens, opens ${start}, closes ${end}`);
  await untilTime(start);
  let i = 0;
  while ((await pc.getBlock()).timestamp < end) {
    const k = i % 2 ? "KEEPER_2" : "KEEPER_1";
    const other = i % 2 ? "KEEPER_1" : "KEEPER_2";
    const [a, b] = await Promise.all([
      send(k, { address: t.vault, abi: vowVaultAbi, functionName: "executeSlice" }),
      send(other, { address: t.vault, abi: vowVaultAbi, functionName: "executeSlice" }),
    ]);
    for (const [name, r] of [[k, a], [other, b]]) {
      if (r.ok) {
        const ev = r.logs.find((l) => l.address.toLowerCase() === t.vault.toLowerCase() && l.topics.length === 3);
        note(`  ${name} sold a slice, gas ${r.gas}, tx ${r.hash}`);
      } else note(`  ${name} refused: ${r.err}`);
    }
    await sleep(plan.sliceGap * 1000);
    i++;
  }
  const sold = await pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: "totalSold" });
  const paid = await pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: "totalEthToCreator" });
  note(`${label} after window: sold ${formatEther(sold)} tokens, ETH to creator so far ${formatEther(paid)}`);
}

const [A, B] = await Promise.all([info(process.argv[2]), info(process.argv[3])]);
note(`LUNA auction ${A.auction} ends ${A.endBlock}; BOLT auction ${B.auction} ends ${B.endBlock}`);

note("== Bidder agents");
await bid(A, "BIDDER_1", "0.3", 3, "LUNA");
await bid(A, "BIDDER_2", "0.3", 2, "LUNA");
await bid(B, "BIDDER_1", "0.05", 5, "BOLT");
await bid(B, "BIDDER_3", "0.1", 20, "BOLT");
note("== Creator agent buys in its own auction (wallet cap 5% of the auction)");
const limit = await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "creatorBidLimit", args: [A.auction] });
note(`  LUNA creator wallet may bid up to ${formatEther(limit)} ETH`);
await bid(A, "CREATOR_A", formatEther((limit * 6n) / 10n), 3, "LUNA");
await bid(A, "CREATOR_A", formatEther((limit * 6n) / 10n), 3, "LUNA (over the cap, must fail)");
await untilBlock(A.launchBlock + 20n);
await bid(A, "BIDDER_3", "0.2", 10, "LUNA");
await bid(B, "BIDDER_2", "0.05", 3, "BOLT");
await untilBlock(A.launchBlock + 35n);
await bid(A, "BIDDER_4", "0.2", 2, "LUNA");

note("== Auctions end");
await untilBlock((A.endBlock > B.endBlock ? A.endBlock : B.endBlock) + 2n);
for (const [t, label] of [[A, "LUNA"], [B, "BOLT"]]) {
  await send("KEEPER_1", { address: t.auction, abi: cca, functionName: "checkpoint" });
  await settleAll(t, label);
  const m = await send("KEEPER_1", { address: dep.lbpStrategy, abi: parseAbi(["function migrate(address)"]), functionName: "migrate", args: [t.auction], gas: 8_000_000n });
  note(`  ${label} pool created by keeper: ${m.ok ? "ok gas " + m.gas + " tx " + m.hash : "FAILED " + m.err}`);
  const pmAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 indexed id)"]);
  const minted = await pc.getContractEvents({ address: dep.positionManager, abi: pmAbi, eventName: "Transfer", args: { from: zeroAddress, to: dep.liquidityLock }, fromBlock: t.endBlock });
  const lpId = minted.at(-1)?.args.id;
  note(`  ${label} locked LP position NFT #${lpId}`);
  const bnd = await send("KEEPER_1", { address: t.vault, abi: vowVaultAbi, functionName: "bindPool", args: [lpId] });
  note(`  ${label} vault bound to pool: ${bnd.ok ? "ok gas " + bnd.gas : "FAILED " + bnd.err}`);
  const [share, alloc, unsold] = await Promise.all(["creatorShare", "allocation", "auctionUnsold"].map((fn) =>
    pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: fn })));
  note(`  ${label} auction unsold ${formatEther(unsold)}; creator keeps ${formatEther(share)} of ${formatEther(alloc)}`);
  const burned = await pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: "totalBurned" });
  const held = await pc.readContract({ address: t.token, abi: erc20, functionName: "balanceOf", args: [t.vault] });
  note(`  ${label} burned ${formatEther(burned)} tokens; vault holds ${formatEther(held)} (the creator share)`);
}

note("== Creator agents");
for (const [t, label, who] of [[A, "LUNA", "CREATOR_A"], [B, "BOLT", "CREATOR_B"]]) {
  const rel = await send(who, { address: t.vault, abi: vowVaultAbi, functionName: "releaseProceeds" });
  note(`  ${label} creator up-front share released: ${rel.ok ? "ok" : rel.err}`);
  const cap = await pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: "normalAllowance" });
  const over = await send(who, { address: t.vault, abi: vowVaultAbi, functionName: "announceSale", args: [cap + 1n, zeroAddress] });
  note(`  ${label} creator tries to sell over the cap: ${over.ok ? "!! ALLOWED" : "refused (" + over.err + ")"}`);
  const stranger = await send("KEEPER_1", { address: t.vault, abi: vowVaultAbi, functionName: "announceSale", args: [cap, zeroAddress] });
  note(`  ${label} non-creator tries to announce: ${stranger.ok ? "!! ALLOWED" : "refused"}`);
  const payTo = privateKeyToAccount(keccak256(encodeAbiParameters([{ type: "string" }], [label + "-payout"]))).address;
  const ann = await send(who, { address: t.vault, abi: vowVaultAbi, functionName: "announceSale", args: [cap, payTo] });
  note(`  ${label} announces ${formatEther(cap)} tokens to fresh payout ${payTo}: ${ann.ok ? "ok gas " + ann.gas : "FAILED " + ann.err}`);
  t.payTo = payTo;
}
const early = await send("KEEPER_1", { address: A.vault, abi: vowVaultAbi, functionName: "executeSlice" });
note(`  keeper tries to sell during the notice period: ${early.ok ? "!! ALLOWED" : "refused"}`);

note("== Keeper agents");
await Promise.all([runWindow(A, "LUNA"), runWindow(B, "BOLT")]);
for (const [t, label] of [[A, "LUNA"], [B, "BOLT"]]) {
  note(`  ${label} payout address received ${formatEther(await pc.getBalance({ address: t.payTo }))} ETH`);
}
note("== Trading fees from the locked liquidity (anyone can collect: ETH to the creator, tokens burned)");
const lockAbi = parseAbi(["function collectFees(uint256) returns (uint256, uint256)", "function ethFeesPaid(address) view returns (uint256)", "function tokenFeesBurned(address) view returns (uint256)"]);
for (const [t, label] of [[A, "LUNA"], [B, "BOLT"]]) {
  const id = await pc.readContract({ address: t.vault, abi: vowVaultAbi, functionName: "lpTokenIdLocked" });
  const c = await send("KEEPER_2", { address: dep.liquidityLock, abi: lockAbi, functionName: "collectFees", args: [id] });
  const [e, b] = await Promise.all([
    pc.readContract({ address: dep.liquidityLock, abi: lockAbi, functionName: "ethFeesPaid", args: [t.token] }),
    pc.readContract({ address: dep.liquidityLock, abi: lockAbi, functionName: "tokenFeesBurned", args: [t.token] }),
  ]);
  note(`  ${label} collectFees: ${c.ok ? "ok gas " + c.gas : "FAILED " + c.err}; ETH to creator ${formatEther(e)}, tokens burned ${formatEther(b)}`);
}
for (const k of ["KEEPER_1", "KEEPER_2"]) note(`  ${k} balance ${formatEther(await pc.getBalance({ address: env[k] }))} ETH`);

writeFileSync(new URL("../../deployments/live-run-latest.txt", import.meta.url), log.join("\n") + "\n");
note("written deployments/live-run-latest.txt");
