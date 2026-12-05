import { type Address, formatUnits, parseUnits, zeroAddress } from "viem";
import { DEP } from "./config";

/// The currency a Vowfi token trades against in its one locked pool: ETH, or a stablecoin the factory allows.
export type Quote = { key: "ETH" | "USDC" | "USDT"; address: Address; symbol: string; decimals: number; native: boolean };

export const ETH_QUOTE: Quote = { key: "ETH", address: zeroAddress, symbol: "ETH", decimals: 18, native: true };

/// Pairs a creator can pick on this deployment. Stablecoins appear only once the factory supports them.
export function pairOptions(): Quote[] {
  const out = [ETH_QUOTE];
  if (DEP?.usdc) out.push({ key: "USDC", address: DEP.usdc, symbol: "USDC", decimals: 6, native: false });
  if (DEP?.usdt) out.push({ key: "USDT", address: DEP.usdt, symbol: "USDT", decimals: 6, native: false });
  return out;
}

export function quoteFor(address?: string | null): Quote {
  if (!address || address === zeroAddress) return ETH_QUOTE;
  return pairOptions().find((q) => q.address.toLowerCase() === address.toLowerCase())
    ?? { key: "USDC", address: address as Address, symbol: "stablecoin", decimals: 6, native: false };
}

export function pairByKey(key?: string | null): Quote {
  const k = (key ?? "ETH").toUpperCase();
  const q = pairOptions().find((p) => p.key === k);
  if (!q) throw new Error(`pair must be one of ${pairOptions().map((p) => p.key).join(", ")} on this deployment`);
  return q;
}

/// Amount in the quote currency, e.g. "0.0123 ETH" or "12.5 USDC".
export function money(v: bigint | undefined, q: Quote, digits?: number) {
  if (v === undefined) return "-";
  const d = digits ?? (q.native ? 4 : 2);
  return `${Number(formatUnits(v, q.decimals)).toLocaleString("en-US", { maximumFractionDigits: d })} ${q.symbol}`;
}

export const parseQuote = (v: string, q: Quote) => parseUnits(v || "0", q.decimals);

/// Auction price step per token in the quote's own units: 1e-8 ETH, or 0.000001 of a dollar for a stablecoin.
export const stepsPerUnit = (q: Quote) => (q.native ? 100_000_000n : 1_000_000n);

/// The auction's tick spacing (Q96, raw quote per raw token) for one price step.
export const tickQ96 = (q: Quote) => ((1n << 96n) * 10n ** BigInt(q.decimals)) / (10n ** 18n * stepsPerUnit(q));

/// A Q96 auction price (raw quote per raw token) as quote per whole token.
export const q96ToNumber = (p: bigint, q: Quote) => (Number(p) / 2 ** 96) * 10 ** (18 - q.decimals);

export function q96Price(p: bigint | undefined, q: Quote) {
  if (p === undefined) return "-";
  return `${q96ToNumber(p, q).toPrecision(3)} ${q.symbol}`;
}

/// Pool price as quote per whole token. sqrtP is sqrt(currency1 / currency0); the token is currency0 only on
/// some stablecoin pairs (when its address sorts first).
export function poolPrice(sqrtP: bigint | undefined, q: Quote, tokenIs0: boolean) {
  if (!sqrtP) return undefined;
  const s = Number(sqrtP) / 2 ** 96;
  const raw = tokenIs0 ? s * s : 1 / (s * s); // raw quote per raw token
  return raw * 10 ** (18 - q.decimals);
}
