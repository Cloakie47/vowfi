import { formatEther, formatUnits } from "viem";

export const short = (a?: string) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : "");

export function tokens(v?: bigint, digits = 2) {
  if (v === undefined) return "-";
  const n = Number(formatUnits(v, 18));
  return n.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function eth(v?: bigint, digits = 4) {
  if (v === undefined) return "-";
  return `${Number(formatEther(v)).toLocaleString(undefined, { maximumFractionDigits: digits })} ETH`;
}

export const pct = (bps: number | bigint) => `${Number(bps) / 100}%`;

export function duration(s: number | bigint) {
  let x = Number(s);
  if (x <= 0) return "0s";
  const parts: string[] = [];
  for (const [u, n] of [["d", 86400], ["h", 3600], ["m", 60], ["s", 1]] as const) {
    if (x >= n) {
      parts.push(`${Math.floor(x / n)}${u}`);
      x %= n;
    }
    if (parts.length === 2) break;
  }
  return parts.join(" ");
}

/// Auction prices are Q96 fixed point, ETH per token.
export function q96ToEth(p?: bigint) {
  if (p === undefined) return "-";
  const v = Number(p) / 2 ** 96;
  return `${v.toPrecision(3)} ETH`;
}

/// Pool price: ETH is currency0, the token currency1, so ETH per token = 2^192 / sqrtP^2.
export function sqrtToEthPerToken(sqrtP?: bigint) {
  if (!sqrtP) return undefined;
  const s = Number(sqrtP) / 2 ** 96;
  return 1 / (s * s);
}

/// Decode a DNS-encoded ENS name (e.g. 0x046c756e6105766f7766690365746800 -> luna.vowfi.eth)
export function dnsDecode(hex?: string) {
  if (!hex || hex === "0x") return "";
  const b = hex.slice(2).match(/../g)!.map((h) => parseInt(h, 16));
  const labels: string[] = [];
  let i = 0;
  while (i < b.length && b[i] !== 0) {
    const len = b[i];
    labels.push(String.fromCharCode(...b.slice(i + 1, i + 1 + len)));
    i += len + 1;
  }
  return labels.join(".");
}

/// Big raw integers (pool liquidity, for example) as a short readable number: 1.2T, 340M.
export function compact(v?: bigint | number) {
  if (v === undefined) return "-";
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 }).format(Number(v));
}
