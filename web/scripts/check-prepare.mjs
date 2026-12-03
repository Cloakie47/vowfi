// Checks that /api/prepare-launch returns typed data whose EIP-712 hash equals factory.launchDigest(params, nonce).
import { createPublicClient, hashTypedData, http } from "viem";
import { sepolia } from "viem/chains";
import { vowFactoryAbi } from "../lib/abis.ts";
const base = process.argv[2] || "http://localhost:3100";
const creator = "0x000000000000000000000000000000000000c0de";
const res = await fetch(`${base}/api/prepare-launch`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ creator, name: "Probe", symbol: "PRB", label: "probe-check", plan: { capBps: 300 } }),
});
const p = await res.json();
if (p.error) throw new Error(p.error);
const pc = createPublicClient({ chain: sepolia, transport: http("https://ethereum-sepolia-rpc.publicnode.com") });
const params = { ...p.params, totalSupply: BigInt(p.params.totalSupply), deadline: BigInt(p.params.deadline) };
const onchain = await pc.readContract({ address: p.tx.to, abi: vowFactoryAbi, functionName: "launchDigest", args: [params, BigInt(p.typedData.message.nonce)] });
const td = p.typedData;
const local = hashTypedData({ ...td, message: { ...td.message, totalSupply: BigInt(td.message.totalSupply), nonce: BigInt(td.message.nonce), deadline: BigInt(td.message.deadline) } });
console.log("vault", p.vault, "plan cap", p.params.plan.capBps);
console.log(onchain === local ? "typed data matches launchDigest" : `MISMATCH ${onchain} ${local}`);
// The prepared transaction must pass simulation from the creator address.
await pc.call({ account: creator, to: p.tx.to, data: p.tx.data }).then(() => console.log("launch tx simulates OK"), (e) => console.log("launch tx simulation:", e.shortMessage));
