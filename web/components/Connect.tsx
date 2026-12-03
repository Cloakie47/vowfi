"use client";

import { useAccount, useConnect, useDisconnect } from "wagmi";
import { short } from "@/lib/format";

export function Connect() {
  const { address, isConnected } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  if (isConnected)
    return (
      <button onClick={() => disconnect()} className="btn-ghost" title="Disconnect">
        {short(address)}
      </button>
    );
  const c = connectors[0];
  return (
    <button disabled={!c || isPending} onClick={() => c && connect({ connector: c })} className="btn">
      {isPending ? "Connecting..." : c?.type === "mock" ? "Connect test wallet" : "Connect wallet"}
    </button>
  );
}
