"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname, useSearchParams } from "next/navigation";
import { DEP } from "@/lib/config";
import { useLaunches } from "@/lib/useLaunches";
import { Connect } from "./Connect";
import { Logo } from "./Logo";
import { useOnboarding } from "./Onboarding";

function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
const I = {
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6 6 18",
  help: "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  plus: "M12 5v14M5 12h14",
};

function useLinks() {
  const path = usePathname();
  const view = useSearchParams().get("view");
  const q = useLaunches();
  const selling = q.data?.items.filter((t) => t.stage === "selling").length ?? 0;
  return [
    { href: "/app", label: "Explore", active: (path === "/app" && view !== "keeper" && view !== "mine") || path.startsWith("/t/") },
    { href: "/app?view=mine", label: "My tokens", active: path === "/app" && view === "mine" },
    { href: "/app?view=keeper", label: "Keeper jobs", active: path === "/app" && view === "keeper", badge: selling || undefined },
    { href: "/agents", label: "For agents", active: path === "/agents" },
  ];
}

export function AppNav() {
  const links = useLinks();
  const { open } = useOnboarding();
  const [menu, setMenu] = useState(false);
  const path = usePathname();
  useEffect(() => setMenu(false), [path]);

  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-panel/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:px-6">
        <button onClick={() => setMenu(true)} className="-ml-1 grid h-9 w-9 place-items-center rounded-lg hover:bg-line-soft lg:hidden" aria-label="Open menu" aria-expanded={menu}>
          <Icon d={I.menu} size={20} />
        </button>
        <Logo href="/" className="mr-4" />
        <nav className="hidden items-center gap-1 lg:flex" aria-label="App">
          {links.map((l) => (
            <Link key={l.href} href={l.href} aria-current={l.active ? "page" : undefined}
              className={`relative inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors ${
                l.active ? "font-medium text-ink" : "text-mute hover:bg-line-soft hover:text-ink"}`}>
              {l.label}
              {l.badge && <span className="grid h-4 min-w-4 place-items-center rounded-full bg-vow px-1 text-[10px] font-semibold text-white">{l.badge}</span>}
              {l.active && <span className="absolute inset-x-3 -bottom-[13px] h-0.5 rounded-full bg-ink" aria-hidden />}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => open("nav")} className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-mute transition-colors hover:bg-line-soft hover:text-ink md:inline-flex">
            <Icon d={I.help} /> How it works
          </button>
          <span className="hidden items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-1 text-xs font-medium text-ink-2 xl:inline-flex"
            title={DEP?.demoClock ? "Demo clock: 24 hours of notice is 2 minutes, a 48 hour sale is 5 minutes, 7 days is 10 minutes." : undefined}>
            <span className="h-1.5 w-1.5 rounded-full bg-trade" aria-hidden />
            Sepolia{DEP?.demoClock ? ", demo clock" : ""}
          </span>
          <Link href="/launch" className="btn-ghost hidden sm:inline-flex"><Icon d={I.plus} /> Launch</Link>
          <Connect />
        </div>
      </div>

      {menu && createPortal(
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button className="absolute inset-0 bg-ink/35" aria-label="Close menu" onClick={() => setMenu(false)} />
          <div className="relative flex h-full w-[min(20rem,86vw)] flex-col bg-panel p-4 shadow-2xl">
            <div className="flex items-center justify-between pb-6">
              <Logo href="/" className="px-2" />
              <button onClick={() => setMenu(false)} className="grid h-9 w-9 place-items-center rounded-lg hover:bg-line-soft" aria-label="Close menu">
                <Icon d={I.close} size={18} />
              </button>
            </div>
            <Link href="/launch" className="btn mb-5 w-full"><Icon d={I.plus} /> Launch a token</Link>
            <nav className="space-y-0.5" aria-label="App">
              {links.map((l) => (
                <Link key={l.href} href={l.href} onClick={() => setMenu(false)} aria-current={l.active ? "page" : undefined}
                  className={`flex items-center justify-between rounded-lg px-3 py-2.5 text-[15px] ${l.active ? "bg-ink text-white" : "text-ink-2 hover:bg-line-soft"}`}>
                  {l.label}
                  {l.badge && <span className="rounded-full bg-vow px-1.5 text-xs text-white">{l.badge}</span>}
                </Link>
              ))}
              <button onClick={() => { setMenu(false); open("nav"); }} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-[15px] text-ink-2 hover:bg-line-soft">
                How it works
              </button>
            </nav>
            <div className="mt-auto space-y-1.5 border-t border-line pt-4 text-xs leading-relaxed text-mute">
              <p>Ethereum Sepolia testnet. Test ETH only, not audited.</p>
              {DEP?.demoClock && <p>Demo clock: 24 hours of notice is 2 minutes, a 48 hour sale is 5 minutes, 7 days is 10 minutes.</p>}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </header>
  );
}
