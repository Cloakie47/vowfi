import { Suspense } from "react";
import { AppNav } from "@/components/AppNav";
import { OnboardingProvider } from "@/components/Onboarding";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <OnboardingProvider>
      <div className="relative flex min-h-dvh flex-col">
        {/* soft light from the top, so the app shares the landing page's air */}
        <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(60%_100%_at_50%_0%,rgba(43,84,245,0.09),transparent)]" aria-hidden />
        <Suspense fallback={<div className="h-16 border-b border-line bg-panel/80" />}>
          <AppNav />
        </Suspense>
        <main className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-4 py-8 sm:px-6 sm:py-10">{children}</main>
        <footer className="border-t border-line/70 px-4 py-6 text-xs text-mute sm:px-6">
          <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-3">
            <span>Ethereum Sepolia testnet. Test ETH only, not audited. Vowfi checks rules, not price.</span>
            <span className="flex gap-4">
              <a href="/" className="hover:text-ink">About</a>
              <a href="/llms.txt" className="hover:text-ink">llms.txt</a>
              <a href="https://github.com/Cloakie47/vowfi" target="_blank" rel="noreferrer" className="hover:text-ink">GitHub</a>
            </span>
          </div>
        </footer>
      </div>
    </OnboardingProvider>
  );
}
