"use client";

import { useAccount, useConnect, useDisconnect } from "wagmi";
import { short } from "@/lib/format";

export function Connect() {
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  if (isConnected)
    return (
      <button onClick={() => disconnect()} className="btn-ghost group" title="Disconnect wallet">
        <span className="h-2 w-2 rounded-full bg-trade" aria-hidden />
        <span className="font-mono text-[13px] group-hover:hidden">{short(address)}</span>
        <span className="hidden group-hover:inline">Disconnect</span>
      </button>
    );
  const c = connectors[0];
  return (
    <span className="flex items-center gap-2">
      {error && <span className="hidden text-xs text-danger lg:inline" role="alert">{error.name === "UserRejectedRequestError" ? "Request rejected in wallet" : "No browser wallet connected"}</span>}
      <button disabled={!c || isPending} onClick={() => c && connect({ connector: c })} className="btn">
        {isPending ? "Connecting..." : c?.type === "mock" ? "Connect test wallet" : "Connect wallet"}
      </button>
    </span>
  );
}
