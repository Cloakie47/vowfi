import { duration, pct } from "@/lib/format";
import type { Plan } from "@/lib/vow";

export const PLAN_ROWS: { key: keyof Plan; label: string; kind: "bps" | "time"; help: string }[] = [
  { key: "capBps", label: "Most it can sell per sale", kind: "bps", help: "share of the creator allocation, plus any announced leftovers" },
  { key: "period", label: "Time between sales", kind: "time", help: "at least" },
  { key: "notice", label: "Notice before a sale starts", kind: "time", help: "public, on chain and on ENS" },
  { key: "window", label: "Sale length", kind: "time", help: "sold evenly across it; unsold carries over" },
  { key: "sliceGap", label: "Time between pieces", kind: "time", help: "at least" },
  { key: "impactBps", label: "Max price move per piece", kind: "bps", help: "" },
  { key: "loosenDelay", label: "Wait before a looser cap applies", kind: "time", help: "tightening is instant" },
  { key: "tipBps", label: "Keeper tip", kind: "bps", help: "share of each slice's ETH" },
];

export const fmt = (kind: "bps" | "time", v: number) => (kind === "bps" ? pct(v) : duration(v));

export function PlanTable({ plan, limits }: { plan: Plan; limits?: Plan }) {
  return (
    <table className="w-full text-sm">
      <tbody>
        {PLAN_ROWS.map((r) => {
          const v = Number(plan[r.key]);
          const l = limits ? Number(limits[r.key]) : undefined;
          const stricter = l !== undefined && v !== l && r.key !== "tipBps";
          return (
            <tr key={r.key} className="border-b border-zinc-100 last:border-0">
              <td className="py-1.5 text-zinc-500">
                {r.label}
                {r.help && <span className="block text-xs text-zinc-400">{r.help}</span>}
              </td>
              <td className="py-1.5 text-right font-medium">
                {fmt(r.kind, v)}
                {stricter && <span className="ml-2 text-xs text-blue-600">stricter than limit</span>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
