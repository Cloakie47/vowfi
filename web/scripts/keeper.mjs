// Vowfi keeper bot: watches every Vowfi vault and sells due sale slices for the tip.
// Usage from web/:  KEEPER_KEY=0x... node scripts/keeper.mjs        (test wallet only; never a real key)
// Options: RPC_URL, ONCE=1 (one pass, then exit), INTERVAL=15 (seconds between passes).
import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatEther, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { vowFactoryAbi, vowVaultAbi } from "../lib/abis.ts";

const dep = JSON.parse(readFileSync(new URL("../../deployments/sepolia.json", import.meta.url), "utf8"));
const RPC = process.env.RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
if (!process.env.KEEPER_KEY) throw new Error("set KEEPER_KEY to a test wallet key");
const account = privateKeyToAccount(process.env.KEEPER_KEY);
const pc = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wc = createWalletClient({ account, chain: sepolia, transport: http(RPC) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function vaults() {
  const n = await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "tokenCount" });
  const out = [];
  for (let i = 0n; i < n; i++) {
    const token = await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "allTokens", args: [i] });
    out.push(await pc.readContract({ address: dep.factory, abi: vowFactoryAbi, functionName: "vaultOf", args: [token] }));
  }
  return out;
}

async function pass(list) {
  const now = (await pc.getBlock()).timestamp;
  for (const vault of list) {
    const v = { address: vault, abi: vowVaultAbi };
    const [w, plan, bound] = await Promise.all([
      pc.readContract({ ...v, functionName: "current" }),
      pc.readContract({ ...v, functionName: "plan" }),
      pc.readContract({ ...v, functionName: "poolBound" }),
    ]);
    const [amount, sold, start, end, lastSlice] = w;
    if (!bound || end === 0n || now < start || now >= end || sold >= amount) continue;
    if (lastSlice !== 0n && now < lastSlice + BigInt(plan.sliceGap)) continue;
    try {
      // Simulate first: if another keeper won the race or the price floor is hit, nothing is sent.
      const { request, result } = await pc.simulateContract({ ...v, functionName: "executeSlice", account });
      const gas = await pc.estimateContractGas({ ...v, functionName: "executeSlice", account });
      const hash = await wc.writeContract({ ...request, gas: (gas * 16n) / 10n });
      const r = await pc.waitForTransactionReceipt({ hash });
      log(`sold a slice of ${vault}: ${formatEther(result[0])} tokens for ${formatEther(result[1])} ETH, status ${r.status}, tx ${hash}`);
    } catch (e) {
      log(`skip ${vault}: ${String(e?.shortMessage || e?.message || e).split("\n")[0]}`);
    }
  }
}

log(`keeper ${account.address} on factory ${dep.factory}`);
let list = await vaults();
for (let i = 0; ; i++) {
  if (i % 20 === 0) list = await vaults(); // pick up new launches
  await pass(list);
  if (process.env.ONCE) break;
  await sleep(Number(process.env.INTERVAL || 15) * 1000);
}
