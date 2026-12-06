"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAccount } from "wagmi";
import { DEP } from "@/lib/config";
import { duration, pct, short, tokens } from "@/lib/format";
import { useLaunches } from "@/lib/useLaunches";
import type { Summary } from "@/lib/vow";
import { Avatar } from "./ui";

/*
  The in-app walkthrough. Opens on the first visit to the app, and again the first time each wallet connects.
  Anyone can reopen it from "How it works" in the header. Every example uses a real token read from the chain
  when one is available, so the numbers on screen are the numbers on that token's page.
*/

const SEEN = "vowfi.onboarding.seen.v1";
const SEEN_WALLET = "vowfi.onboarding.wallet.v1.";

type Ctx = { open: (from?: "nav" | "auto" | "wallet") => void };
const OnboardingCtx = createContext<Ctx>({ open: () => {} });
export const useOnboarding = () => useContext(OnboardingCtx);

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return "1"; // storage blocked: don't keep popping the guide up
  }
}
function write(key: string) {
  try {
    localStorage.setItem(key, "1");
  } catch {}
}

export function OnboardingProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ open: boolean; from: "nav" | "auto" | "wallet" }>({ open: false, from: "auto" });
  const { address, isConnected } = useAccount();

  const open = useCallback((from: "nav" | "auto" | "wallet" = "nav") => setState({ open: true, from }), []);

  useEffect(() => {
    if (!read(SEEN)) setState({ open: true, from: "auto" });
  }, []);

  // First time each wallet connects, show the guide with a greeting for that wallet.
  useEffect(() => {
    if (isConnected && address && !read(SEEN_WALLET + address.toLowerCase())) setState({ open: true, from: "wallet" });
  }, [address, isConnected]);

  const close = () => {
    write(SEEN);
    if (address) write(SEEN_WALLET + address.toLowerCase());
    setState((s) => ({ ...s, open: false }));
  };

  return (
    <OnboardingCtx.Provider value={{ open }}>
      {children}
      {state.open && <Guide onClose={close} from={state.from} />}
    </OnboardingCtx.Provider>
  );
}

/// Example token: a live trading one if there is one, otherwise a stand-in with the default plan.
type Example = {
  name: string; symbol: string; ens: string; token?: string; share: string; slice: string;
  cap: string; period: string; notice: string; window: string; impact: string; quote: string;
};

function exampleFrom(items: Summary[] | undefined): Example {
  const t = items?.find((x) => x.stage === "trading" && x.allocation > 0n) ?? items?.[0];
  if (!t)
    return {
      name: "Example", symbol: "EXMPL", ens: "example.vowfi.eth", share: "10,000,000", slice: "1,000,000",
      cap: "10%", period: "7d", notice: "24h", window: "48h", impact: "2%", quote: "ETH",
    };
  return {
    name: t.name, symbol: t.symbol, ens: t.ens, token: t.token,
    share: tokens(t.allocation, 0), slice: tokens((t.allocation * BigInt(t.plan.capBps)) / 10_000n, 0),
    cap: pct(t.plan.capBps), period: duration(t.plan.period), notice: duration(t.plan.notice),
    window: duration(t.plan.window), impact: pct(t.plan.impactBps), quote: t.quote.symbol,
  };
}

const STEPS = ["Welcome", "The plan", "A sale", "Check", "Your move"] as const;

function Guide({ onClose, from }: { onClose: () => void; from: "nav" | "auto" | "wallet" }) {
  const [step, setStep] = useState(0);
  const { address } = useAccount();
  const q = useLaunches();
  const ex = exampleFrom(q.data?.items);
  const nextRef = useRef<HTMLButtonElement>(null);
  const last = step === STEPS.length - 1;

  useEffect(() => {
    nextRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setStep((s) => Math.min(STEPS.length - 1, s + 1));
      if (e.key === "ArrowLeft") setStep((s) => Math.max(0, s - 1));
    };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="guide-title">
      <button className="guide-fade absolute inset-0 bg-ink/45 backdrop-blur-[2px]" aria-label="Close guide" onClick={onClose} />
      <div className="guide-rise relative flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-panel shadow-[0_30px_80px_-20px_rgba(15,27,51,0.45)] sm:rounded-3xl">
        <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          {/* visual */}
          <div className="relative overflow-hidden bg-ink px-6 py-8 text-white sm:px-8 md:py-10">
            <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-vow/40 blur-3xl" aria-hidden />
            <div className="pointer-events-none absolute -bottom-28 -left-16 h-64 w-64 rounded-full bg-[#7d9bff]/20 blur-3xl" aria-hidden />
            <div className="relative" key={step}>
              <Visual step={step} ex={ex} />
            </div>
          </div>

          {/* copy */}
          <div className="flex flex-col px-6 py-7 sm:px-8 md:py-10">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-mute tabular-nums">Step {step + 1} of {STEPS.length}</span>
              <button onClick={onClose} className="rounded-md px-2 py-1 text-xs text-mute hover:bg-line-soft hover:text-ink">
                Skip guide
              </button>
            </div>
            <div className="mt-5 flex-1" key={step}>
              <Copy step={step} ex={ex} from={from} address={address} onDone={onClose} />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 border-t border-line-soft bg-paper/70 px-6 py-4 sm:px-8">
          <div className="flex gap-1.5" aria-hidden>
            {STEPS.map((s, i) => (
              <button key={s} onClick={() => setStep(i)} tabIndex={-1}
                className={`h-1.5 rounded-full transition-all ${i === step ? "w-7 bg-vow" : i < step ? "w-3 bg-vow/40" : "w-3 bg-line"}`} />
            ))}
          </div>
          <div className="ml-auto flex gap-2">
            {step > 0 && <button onClick={() => setStep(step - 1)} className="btn-ghost">Back</button>}
            {last ? (
              <button ref={nextRef} onClick={onClose} className="btn">Start exploring</button>
            ) : (
              <button ref={nextRef} onClick={() => setStep(step + 1)} className="btn">Next</button>
            )}
          </div>
        </div>
      </div>
      <style>{`
        .guide-fade { animation: guide-fade .25s ease-out both; }
        .guide-rise { animation: guide-rise .35s cubic-bezier(.2,.8,.2,1) both; }
        @keyframes guide-fade { from { opacity: 0 } }
        @keyframes guide-rise { from { opacity: 0; transform: translateY(16px) scale(.985) } }
      `}</style>
    </div>,
    document.body,
  );
}

function H({ children }: { children: React.ReactNode }) {
  return <h2 id="guide-title" className="display text-[1.7rem] font-semibold leading-tight">{children}</h2>;
}
function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-3 leading-relaxed text-mute">{children}</p>;
}

function Copy({ step, ex, from, address, onDone }: { step: number; ex: Example; from: string; address?: string; onDone: () => void }) {
  if (step === 0)
    return (
      <>
        <H>{from === "wallet" && address ? "Wallet connected. Here's how Vowfi works." : "Welcome to Vowfi"}</H>
        {from === "wallet" && address && (
          <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-trade-soft px-3 py-1 text-sm font-medium text-trade">
            <span className="h-1.5 w-1.5 rounded-full bg-trade" aria-hidden />
            {short(address)} on Sepolia
          </p>
        )}
        <P>
          Vowfi launches tokens where the creator&apos;s share can&apos;t be dumped. It sits in a vault with no owner and sells
          only under a plan the creator signed at launch.
        </P>
        <P>
          This takes about a minute. We&apos;ll follow one real token, <span className="font-medium text-ink">{ex.name}</span>, through
          the whole thing.
        </P>
      </>
    );
  if (step === 1)
    return (
      <>
        <H>The creator signs a selling plan</H>
        <P>
          {ex.name}&apos;s creator share is <span className="font-medium text-ink">{ex.share} {ex.symbol}</span>. None of it sits in
          the creator&apos;s wallet. The vault holds it, and the vault has no owner, no withdraw and no upgrade.
        </P>
        <P>
          The plan on the right is part of the creator&apos;s signature. They can make it stricter at any time. Making it looser
          waits 30 days and can never pass the factory&apos;s limit.
        </P>
        {DEP?.demoClock && (
          <p className="mt-4 rounded-lg bg-notice-soft px-3 py-2 text-xs leading-relaxed text-[#8a5a0b]">
            This testnet runs a demo clock: 24 hours is 2 minutes and 7 days is 10 minutes, so you can watch a full sale.
          </p>
        )}
      </>
    );
  if (step === 2)
    return (
      <>
        <H>How one sale plays out</H>
        <P>
          Say {ex.name}&apos;s creator wants to sell. The most they can announce is <span className="font-medium text-ink">{ex.slice} {ex.symbol}</span>,
          which is {ex.cap} of their share.
        </P>
        <P>
          Everyone sees the announcement {ex.notice} before selling starts. Then the vault sells it in even pieces over{" "}
          {ex.window}, each moving the price at most {ex.impact}. Anyone can run a due piece and earn a small tip. The next sale
          can&apos;t come for {ex.period}.
        </P>
      </>
    );
  if (step === 3)
    return (
      <>
        <H>Check a token before you buy</H>
        <P>
          Every token page reads its rules straight from the chain: whether the vault is genuine, whether the plan is within
          limits, and whether the pool&apos;s liquidity is locked.
        </P>
        <P>
          Its Tests tab goes further. It tries five ways to break the plan against the live contracts and shows the error each
          one hits. Vowfi checks rules, not price: a token can pass every check and still lose value.
        </P>
      </>
    );
  return (
    <>
      <H>Pick what you came to do</H>
      <P>Everything runs on Sepolia with test ETH, so nothing here costs real money.</P>
      <div className="mt-5 space-y-2.5">
        {ex.token && (
          <Link onClick={onDone} href={`/t/${ex.token}`} className="flex items-center gap-3 rounded-xl border border-line p-3.5 transition-colors hover:border-vow/40 hover:bg-vow-soft/40">
            <Avatar symbol={ex.symbol} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">Open {ex.name}</span>
              <span className="block text-xs text-mute">See its plan, run the tests, buy through Uniswap</span>
            </span>
          </Link>
        )}
        <Link onClick={onDone} href="/launch" className="flex items-center gap-3 rounded-xl border border-line p-3.5 transition-colors hover:border-vow/40 hover:bg-vow-soft/40">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-vow text-white" aria-hidden>+</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Launch your own token</span>
            <span className="block text-xs text-mute">Pick a plan, start a Uniswap auction, get a .vowfi.eth name</span>
          </span>
        </Link>
        <Link onClick={onDone} href="/app?view=keeper" className="flex items-center gap-3 rounded-xl border border-line p-3.5 transition-colors hover:border-vow/40 hover:bg-vow-soft/40">
          <span className="grid h-8 w-8 place-items-center rounded-full bg-notice text-white" aria-hidden>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg>
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">Run sale pieces, earn tips</span>
            <span className="block text-xs text-mute">When a sale is live, anyone can run the piece that is due</span>
          </span>
        </Link>
      </div>
      <p className="mt-4 text-xs text-mute">
        Need test ETH? Use any Sepolia faucet, then connect your wallet. You can reopen this guide from How it works.
      </p>
    </>
  );
}

function Visual({ step, ex }: { step: number; ex: Example }) {
  if (step === 0)
    return (
      <div className="flex h-full flex-col justify-center py-4">
        <div className="mx-auto grid grid-cols-2 gap-3" aria-hidden>
          {[0, 1, 2].map((i) => <span key={i} className="h-12 w-12 rounded-full bg-white/90" />)}
          <span className="h-12 w-12 rounded-full bg-vow shadow-[0_0_40px_rgba(43,84,245,0.8)]" />
        </div>
        <p className="mx-auto mt-8 max-w-[16rem] text-center text-sm leading-relaxed text-white/70">
          Three dots stay locked. One is let out, on schedule, in public.
        </p>
      </div>
    );
  if (step === 1)
    return (
      <div>
        <div className="flex items-center gap-3">
          <Avatar symbol={ex.symbol} size={40} />
          <div>
            <div className="font-semibold">{ex.name} <span className="font-normal text-white/50">${ex.symbol}</span></div>
            <div className="text-xs text-white/50">{ex.ens || "vault with no owner"}</div>
          </div>
        </div>
        <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.06] p-4">
          <div className="text-xs text-white/50">Signed selling plan</div>
          <dl className="mt-3 space-y-2.5 text-sm">
            {[
              ["Most per sale", ex.cap],
              ["Time between sales", ex.period],
              ["Notice before selling", ex.notice],
              ["Sale length", ex.window],
              ["Max price move per piece", ex.impact],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-white/[0.07] pb-2.5 last:border-0 last:pb-0">
                <dt className="text-white/65">{k}</dt>
                <dd className="font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    );
  if (step === 2) {
    const rows = [
      { t: "Creator announces", d: `${ex.slice} ${ex.symbol}, payout address fixed`, c: "bg-white" },
      { t: `Notice: ${ex.notice}`, d: "Public on chain and on ENS. Nothing sells yet.", c: "bg-notice" },
      { t: `Selling: ${ex.window}`, d: "Even pieces, each moving price at most " + ex.impact, c: "bg-vow" },
      { t: `Locked for ${ex.period}`, d: "Unsold tokens carry over. No banking up allowance.", c: "bg-white/30" },
    ];
    return (
      <ol className="relative space-y-5 pl-1">
        <span className="absolute bottom-3 left-[7px] top-3 w-px bg-white/15" aria-hidden />
        {rows.map((r) => (
          <li key={r.t} className="relative flex gap-4">
            <span className={`relative mt-1 h-3.5 w-3.5 shrink-0 rounded-full ring-4 ring-ink ${r.c}`} aria-hidden />
            <span>
              <span className="block text-sm font-semibold">{r.t}</span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-white/60">{r.d}</span>
            </span>
          </li>
        ))}
        <li className="flex gap-1 pl-8 pt-1" aria-hidden>
          {Array.from({ length: 12 }).map((_, i) => (
            <span key={i} className="guide-slice h-6 w-2 rounded-sm bg-vow" style={{ animationDelay: `${i * 90}ms` }} />
          ))}
        </li>
        <style>{`.guide-slice{animation:guide-slice .5s ease-out both}@keyframes guide-slice{from{opacity:0;transform:scaleY(.2)}}`}</style>
      </ol>
    );
  }
  if (step === 3)
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-4">
        <div className="flex items-center justify-between text-xs text-white/50">
          <span>Rules check, {ex.name}</span>
          <span>read from the chain</span>
        </div>
        <ul className="mt-3 space-y-2.5 text-sm">
          {[
            "Vault deployed by the Vowfi factory",
            "No owner, no withdraw, no upgrade",
            "Plan is within the factory's limits",
            "Pool liquidity is locked",
          ].map((x) => (
            <li key={x} className="flex gap-2.5">
              <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-trade text-[10px]">✓</span>
              <span className="text-white/85">{x}</span>
            </li>
          ))}
        </ul>
        <div className="mt-4 space-y-1.5 border-t border-white/10 pt-4 font-mono text-[12px]">
          {["OverCap", "NotInWindow", "NotLooser", "InsufficientAllowance", "NotCreator"].map((e) => (
            <div key={e} className="flex items-center justify-between">
              <span className="text-white/55">attempt rejected</span>
              <span className="rounded bg-[#ff6b6b]/15 px-1.5 py-0.5 text-[#ff9a9a]">{e}</span>
            </div>
          ))}
        </div>
      </div>
    );
  return (
    <div className="flex h-full flex-col justify-center gap-3 py-2">
      {[
        ["Trader", "Read the plan, then buy through Uniswap"],
        ["Creator", "Launch with a plan buyers can verify"],
        ["Keeper", "Run due sale pieces, earn the tip"],
      ].map(([t, d]) => (
        <div key={t} className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3.5">
          <div className="text-sm font-semibold">{t}</div>
          <div className="mt-0.5 text-[13px] text-white/60">{d}</div>
        </div>
      ))}
    </div>
  );
}
