import { LaunchForm } from "@/components/LaunchForm";

export default function LaunchPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Launch a token</h1>
        <p className="text-zinc-500 max-w-2xl">
          One transaction creates the token, puts your share in a vault with your selling plan, starts a Uniswap auction
          and gives the token its ENS name.
        </p>
      </div>
      <LaunchForm />
    </div>
  );
}
