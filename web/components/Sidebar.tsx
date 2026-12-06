"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import { useAccount } from "wagmi";
import { useLaunches } from "@/lib/useLaunches";
import { DEP, DEPLOYMENT_NAME } from "@/lib/config";
import { Avatar } from "./ui";
import { Logo } from "./Logo";

function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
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
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6 6 18",
  home: "M3 11l9-7 9 7M5 10v10h14V10",
};

type Item = { href: string; icon: string; label: string; count?: number; active: boolean };

/// Shared between the desktop sidebar and the mobile drawer, so both always show the same places.
function useNav() {
  const path = usePathname();
  const params = useSearchParams();
  const view = params.get("view");
  const { address } = useAccount();
  const q = useLaunches();
  const items = q.data?.items ?? [];
  const mine = address ? items.filter((t) => t.creator.toLowerCase() === address.toLowerCase()) : [];
  const keeperJobs = items.filter((t) => t.stage === "selling").length;
  const onBoard = path === "/app";
  const nav: Item[] = [
    { href: "/app", icon: ICONS.board, label: "Launches", count: q.data ? items.length : undefined, active: onBoard && !view },
    { href: "/app?view=mine", icon: ICONS.user, label: "My tokens", count: address ? mine.length : undefined, active: onBoard && view === "mine" },
    { href: "/app?view=keeper", icon: ICONS.bolt, label: "Keeper jobs", count: q.data ? keeperJobs : undefined, active: onBoard && view === "keeper" },
    { href: "/agents", icon: ICONS.bot, label: "For agents", active: path === "/agents" },
  ];
  return { nav, mine, path };
}

function NavItem({ href, icon, label, count, active, onClick }: Item & { onClick?: () => void }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
        active ? "bg-ink text-white" : "text-ink-2 hover:bg-line-soft"
      }`}
    >
      <Icon d={icon} />
      <span>{label}</span>
      {count !== undefined && (
        <span className={`ml-auto text-xs tabular-nums ${active ? "text-white/70" : "text-faint"}`}>{count}</span>
      )}
    </Link>
  );
}

function Footnote() {
  return (
    <div className="space-y-1.5 border-t border-line pt-4 text-xs leading-relaxed text-mute">
      <p className="px-3">
        {DEPLOYMENT_NAME === "local" ? "Local copy of Ethereum Sepolia" : "Ethereum Sepolia testnet"}. Test ETH only, not audited.
      </p>
      {DEP?.demoClock && (
        <p className="px-3">Demo clock: 24 hours of notice is 2 minutes, a 48 hour sale is 5 minutes, 7 days is 10 minutes.</p>
      )}
      <p className="px-3 pt-1">
        <Link href="/" className="hover:text-ink">About Vowfi</Link>
        <span className="px-1.5 text-line">/</span>
        <a href="https://github.com/Cloakie47/vowfi" target="_blank" rel="noreferrer" className="hover:text-ink">GitHub</a>
      </p>
    </div>
  );
}

export function Sidebar() {
  const { nav, mine } = useNav();
  return (
    <aside className="sticky top-3 hidden h-[calc(100dvh-1.5rem)] w-60 shrink-0 flex-col rounded-2xl bg-panel p-4 md:flex">
      <Logo href="/" className="px-2 pb-5 pt-1" />
      <Link href="/launch" className="btn mb-6 w-full">
        <Icon d={ICONS.plus} /> Launch a token
      </Link>

      <nav className="space-y-0.5" aria-label="App">
        {nav.map((n) => <NavItem key={n.href} {...n} />)}
      </nav>

      {mine.length > 0 && (
        <div className="mt-6 min-h-0 overflow-y-auto border-t border-line pt-5">
          <div className="px-3 pb-2 text-xs font-medium text-faint">Launched by you</div>
          <div className="space-y-0.5">
            {mine.map((t) => (
              <Link key={t.token} href={`/t/${t.token}`} className="flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm text-ink-2 hover:bg-line-soft">
                <Avatar symbol={t.symbol} size={20} />
                <span className="truncate">{t.name}</span>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="mt-auto pt-4">
        <Footnote />
      </div>
    </aside>
  );
}

/// Below md the sidebar is hidden, so the header gets a menu button that opens the same navigation.
export function MobileNav() {
  const { nav, path } = useNav();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open]);

  return (
    <div className="md:hidden">
      <button onClick={() => setOpen(true)} className="-ml-1 grid h-9 w-9 place-items-center rounded-lg text-ink hover:bg-line-soft" aria-label="Open menu" aria-expanded={open}>
        <Icon d={ICONS.menu} size={20} />
      </button>
      {open && createPortal(
        <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-ink/30" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="relative flex h-full w-[min(20rem,85vw)] flex-col bg-panel p-4 shadow-2xl">
            <div className="flex items-center justify-between pb-5">
              <Logo href="/" className="px-2" />
              <button onClick={() => setOpen(false)} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-line-soft" aria-label="Close menu">
                <Icon d={ICONS.close} size={18} />
              </button>
            </div>
            <Link href="/launch" className="btn mb-6 w-full" onClick={() => setOpen(false)}>
              <Icon d={ICONS.plus} /> Launch a token
            </Link>
            <nav className="space-y-0.5" aria-label="App">
              {nav.map((n) => <NavItem key={n.href} {...n} onClick={() => setOpen(false)} />)}
            </nav>
            <div className="mt-auto">
              <Footnote />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
