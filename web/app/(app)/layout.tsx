import { Suspense } from "react";
import { Connect } from "@/components/Connect";
import { MobileNav, Sidebar } from "@/components/Sidebar";
import { NetworkBadge } from "@/components/NetworkBadge";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh gap-3 p-0 md:p-3">
      <Suspense fallback={<aside className="hidden w-60 shrink-0 rounded-2xl bg-panel/60 md:block" />}>
        <Sidebar />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col bg-[#eaedf2] md:rounded-2xl">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-line/70 bg-[#eaedf2]/90 px-4 py-3 backdrop-blur md:static md:border-0 md:bg-transparent md:px-6 md:pt-5 md:pb-0">
          <Suspense fallback={null}>
            <MobileNav />
          </Suspense>
          <NetworkBadge />
          <div className="ml-auto flex items-center gap-2">
            <Connect />
          </div>
        </header>
        <main className="min-w-0 flex-1 px-4 py-5 md:px-6">{children}</main>
      </div>
    </div>
  );
}
