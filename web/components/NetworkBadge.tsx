import { DEP, DEPLOYMENT_NAME } from "@/lib/config";

/// Always visible in the app header: which network this is, and that the clock is sped up.
export function NetworkBadge() {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1 font-medium text-ink-2">
        <span className="h-1.5 w-1.5 rounded-full bg-trade" aria-hidden />
        {DEPLOYMENT_NAME === "local" ? "Local Sepolia fork" : "Sepolia testnet"}
      </span>
      {DEP?.demoClock && (
        <span
          className="hidden items-center rounded-full bg-notice-soft px-2.5 py-1 font-medium text-[#8a5a0b] sm:inline-flex"
          title="24 hours of notice is 2 minutes, a 48 hour sale is 5 minutes, 7 days is 10 minutes."
        >
          Demo clock
        </span>
      )}
    </div>
  );
}
