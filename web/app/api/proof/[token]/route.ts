import { type Address, erc20Abi, zeroAddress } from "viem";
import { CORS, json } from "@/lib/api";
import { resolveTokenInput, serverClient } from "@/lib/check";
import { DEP } from "@/lib/config";
import { vowFactoryAbi, vowVaultAbi } from "@/lib/abis";
import { rulesProof } from "@/lib/proof";

/// GET /api/proof/<token address or name.vowfi.eth>: the creator tries to break the plan (sell everything, skip the
/// notice, loosen past the limit, pull tokens out, let a stranger sell). Each attempt is simulated on chain from the
/// creator's own address; the answer lists the contract error that rejected it. Nothing is sent.
export async function GET(_req: Request, ctx: RouteContext<"/api/proof/[token]">) {
  const { token: raw } = await ctx.params;
  try {
    if (!DEP) throw new Error("no deployment configured");
    const c = serverClient();
    const r = await resolveTokenInput(c, decodeURIComponent(raw));
    if ("error" in r) return json({ input: raw, error: r.error }, 404);
    const token = r.token as Address;
    const vault = await c.readContract({ address: DEP.factory, abi: vowFactoryAbi, functionName: "vaultOf", args: [token] });
    if (vault === zeroAddress) return json({ input: raw, error: { level: "fail", code: "not_vowfi", text: "The Vowfi factory has no vault for this token." } }, 404);
    const [creator, symbol, held, maxCapBps] = await Promise.all([
      c.readContract({ address: vault, abi: vowVaultAbi, functionName: "creator" }),
      c.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
      c.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [vault] }),
      c.readContract({ address: vault, abi: vowVaultAbi, functionName: "maxCapBps" }),
    ]);
    const attempts = await rulesProof(c, { vault, token, creator, symbol, held, maxCapBps: Number(maxCapBps) });
    const rejected = attempts.filter((a) => a.result === "rejected").length;
    return json({
      token, vault, creator, ens: r.ens?.name ?? null,
      summary: `${rejected} of ${attempts.length} live enforcement tests rejected by the contracts.`,
      note: "Five specific attempts to break the plan, simulated with eth_call from the creator's own address on Ethereum Sepolia; nothing was sent. They show these five rules hold; they are not proof that no other attack exists.",
      attempts,
    });
  } catch (e) {
    return json({ error: String((e as Error).message ?? e).split("\n")[0] }, 502);
  }
}

export function OPTIONS() {
  return new Response(null, { headers: CORS });
}
