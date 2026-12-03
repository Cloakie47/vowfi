import { createConfig, http } from "wagmi";
import { sepolia as sepoliaChain } from "wagmi/chains";
import { injected } from "wagmi/connectors/injected";
import { mock } from "wagmi/connectors/mock";
import { DEV_ACCOUNT, RPC_URL } from "./config";

// Point the chain at our RPC too: wallets and the test connector send transactions to chain.rpcUrls.
const sepolia = { ...sepoliaChain, rpcUrls: { default: { http: [RPC_URL] } } } as const;

export const config = createConfig({
  chains: [sepolia],
  connectors: DEV_ACCOUNT
    ? [mock({ accounts: [DEV_ACCOUNT], features: { reconnect: true } }), injected()]
    : [injected()],
  transports: { [sepolia.id]: http(RPC_URL, { batch: true }) },
  ssr: true,
});

declare module "wagmi" {
  interface Register {
    config: typeof config;
  }
}
