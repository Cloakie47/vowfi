import type { Metadata } from "next";
import { LaunchForm } from "@/components/LaunchForm";

export const metadata: Metadata = { title: "Launch a token" };

export default function LaunchPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-2">
        <h1 className="display text-3xl font-semibold">Launch a token</h1>
        <p className="max-w-2xl leading-relaxed text-mute">
          One transaction creates the token, puts your share in a vault with your selling plan, starts a Uniswap auction
          and gives the token its ENS name.
        </p>
      </div>
      <LaunchForm />
    </div>
  );
}
