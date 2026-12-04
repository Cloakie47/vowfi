"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "wagmi";
import { useLaunches } from "@/lib/useLaunches";
import { DEP, DEPLOYMENT_NAME } from "@/lib/config";
import { Avatar } from "./ui";

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

const ICONS = {
  board: "M4 5h16M4 12h16M4 19h10",
  plus: "M12 5v14M5 12h14",
  user: "M20 21a8 8 0 0 0-16 0M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  bot: "M12 8V4M8 4h8M5 8h14v11H5zM9 13h.01M15 13h.01",
};

function NavItem({ href, icon, label, count, active }: { href: string; icon: string; label: string; count?: number; active: boolean }) {
  return (
    <Link
      href={href}
      className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${
        active ? "bg-zinc-200/70 font-medium text-zinc-900" : "text-zinc-600 hover:bg-zinc-200/40"
      }`}
    >
      <Icon d={icon} />
      <span>{label}</span>
      {count !== undefined && <span className="ml-auto text-xs text-zinc-500 tabular-nums">{count}</span>}
    </Link>
  );
}

export function Sidebar() {
  const path = usePathname();
  const { address } = useAccount();
  const q = useLaunches();
  const items = q.data?.items ?? [];
  const mine = address ? items.filter((t) => t.creator.toLowerCase() === address.toLowerCase()) : [];
  const keeperJobs = items.filter((t) => t.stage === "selling").length;

  return (
    <aside className="hidden md:flex w-60 shrink-0 flex-col rounded-2xl bg-zinc-50 p-4">
      <Link href="/" className="flex items-center gap-2.5 px-2 pb-5 pt-1">
        <span className="grid grid-cols-2 gap-0.5" aria-hidden>
          <span className="h-2 w-2 rounded-full bg-zinc-900" />
          <span className="h-2 w-2 rounded-full bg-zinc-900" />
          <span className="h-2 w-2 rounded-full bg-zinc-900" />
          <span className="h-2 w-2 rounded-full bg-blue-600" />
        </span>
        <span className="text-lg font-semibold tracking-tight">Vowfi</span>
      </Link>
      <Link href="/launch" className="btn-ghost mb-6 w-full justify-start">
        <Icon d={ICONS.plus} /> Launch a token
      </Link>

      <div className="px-3 pb-2 text-xs font-medium text-zinc-400">General</div>
      <nav className="space-y-0.5">
        <NavItem href="/" icon={ICONS.board} label="Launches" count={items.length} active={path === "/"} />
        <NavItem href="/?view=mine" icon={ICONS.user} label="My tokens" count={mine.length} active={false} />
        <NavItem href="/?view=keeper" icon={ICONS.bolt} label="Keeper jobs" count={keeperJobs} active={false} />
        <NavItem href="/agents" icon={ICONS.bot} label="For agents" active={path === "/agents"} />
      </nav>

      {mine.length > 0 && (
        <>
          <div className="mt-6 border-t border-zinc-200 px-3 pb-2 pt-5 text-xs font-medium text-zinc-400">My tokens</div>
          <div className="space-y-0.5">
            {mine.map((t) => (
              <Link key={t.token} href={`/t/${t.token}`} className="flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm text-zinc-700 hover:bg-zinc-200/40">
                <Avatar symbol={t.symbol} size={20} />
                <span className="truncate">{t.name}</span>
              </Link>
            ))}
          </div>
        </>
      )}

      <div className="mt-auto space-y-1 border-t border-zinc-200 pt-4 text-xs text-zinc-500">
        <p className="px-3">
          {DEPLOYMENT_NAME === "local" ? "Local copy of Ethereum Sepolia" : "Ethereum Sepolia testnet"}. Test ETH only.
        </p>
        {DEP?.demoClock && <p className="px-3">Demo clock: 24 hours notice is 2 minutes, a 48 hour sale is 5 minutes, 7 days is 10 minutes.</p>}
      </div>
    </aside>
  );
}
