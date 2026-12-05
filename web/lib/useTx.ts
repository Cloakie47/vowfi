"use client";

import { useState } from "react";
import { BaseError, ContractFunctionRevertedError } from "viem";
import { useAccount, useConfig } from "wagmi";
import { getPublicClient, simulateContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";

export type TxState = { busy: boolean; msg?: string; err?: string; hash?: `0x${string}` };

export function errText(e: unknown): string {
  if (e instanceof BaseError) {
    const rev = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (rev instanceof ContractFunctionRevertedError) {
      const name = rev.data?.errorName;
      if (name) return `${name}${rev.data?.args?.length ? ` (${rev.data.args.map(String).join(", ")})` : ""}`;
      if (rev.reason) return rev.reason;
    }
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}

export function useTx(onDone?: () => void) {
  const config = useConfig();
  const { address } = useAccount();
  const [state, setState] = useState<TxState>({ busy: false });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  /// minGas: a floor for calls whose estimate can be misleading, such as Uniswap's migrate, which catches a failed
  /// pool creation and still succeeds, so an estimate can land on the failure path.
  async function send(label: string, params: any, minGas?: bigint) {
    if (!address) {
      setState({ busy: false, err: "Connect a wallet first" });
      return false;
    }
    setState({ busy: true, msg: `${label}: confirm in your wallet` });
    try {
      const { request } = await simulateContract(config, { ...params, account: address });
      // Estimates on forks and cold storage run low: add 60 percent.
      const est = ((await getPublicClient(config)!.estimateContractGas({ ...params, account: address })) * 16n) / 10n;
      const hash = await writeContract(config, { ...request, gas: minGas && minGas > est ? minGas : est });
      setState({ busy: true, msg: `${label}: waiting for the block`, hash });
      const r = await waitForTransactionReceipt(config, { hash });
      if (r.status !== "success") throw new Error("Transaction reverted");
      setState({ busy: false, msg: `${label}: done`, hash });
      onDone?.();
      return true;
    } catch (e) {
      setState({ busy: false, err: `${label} failed: ${errText(e)}` });
      return false;
    }
  }
  return { ...state, send };
}
