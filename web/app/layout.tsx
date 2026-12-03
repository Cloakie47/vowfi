import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Inter } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { Connect } from "@/components/Connect";
import { Sidebar } from "@/components/Sidebar";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "Vowfi",
  description: "Launch a token with a selling plan everyone can verify.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full`}>
      <body className="h-full font-sans antialiased">
        <Providers>
          <div className="flex min-h-full gap-3 p-3">
            <Suspense fallback={<aside className="hidden md:block w-60 shrink-0 rounded-2xl bg-zinc-50" />}>
              <Sidebar />
            </Suspense>
            <div className="flex min-w-0 flex-1 flex-col rounded-2xl bg-zinc-100/80">
              <header className="flex items-center gap-3 px-6 pt-5">
                <Link href="/" className="font-semibold md:hidden">Vowfi</Link>
                <span className="text-sm text-zinc-500">Ethereum Sepolia</span>
                <div className="ml-auto flex items-center gap-2">
                  <Link href="/launch" className="btn-ghost md:hidden">Launch</Link>
                  <Connect />
                </div>
              </header>
              <main className="min-w-0 flex-1 px-6 py-5">{children}</main>
            </div>
          </div>
        </Providers>
      </body>
    </html>
  );
}
