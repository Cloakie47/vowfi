import { duration, pct } from "@/lib/format";
import type { Plan } from "@/lib/vow";

export const PLAN_ROWS: { key: keyof Plan; label: string; kind: "bps" | "time"; help: string }[] = [
  { key: "capBps", label: "Most it can sell per window", kind: "bps", help: "share of the creator allocation" },
  { key: "period", label: "Time between sale windows", kind: "time", help: "at least" },
  { key: "notice", label: "Notice before a sale starts", kind: "time", help: "public, on chain and on ENS" },
  { key: "window", label: "Sale window length", kind: "time", help: "unsold tokens expire after it" },
  { key: "floorBps", label: "Price floor", kind: "bps", help: "selling stops if the price falls this much" },
  { key: "sliceBps", label: "Slice size", kind: "bps", help: "share of the window sold at once" },
  { key: "sliceGap", label: "Time between slices", kind: "time", help: "at least" },
  { key: "impactBps", label: "Max price move per slice", kind: "bps", help: "" },
  { key: "emergencyBps", label: "Emergency sale cap", kind: "bps", help: "counts against the next window" },
  { key: "emergencyNotice", label: "Emergency notice", kind: "time", help: "" },
  { key: "emergencyPeriod", label: "One emergency per", kind: "time", help: "" },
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
          const stricter = l !== undefined && v !== l && r.key !== "tipBps" && r.key !== "window";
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
