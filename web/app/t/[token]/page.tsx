import { Suspense } from "react";
import { TokenPage as TokenView } from "@/components/TokenView";

export default function TokenPage({ params }: PageProps<"/t/[token]">) {
  return (
    <Suspense fallback={<p className="text-zinc-400">Loading...</p>}>
      <TokenView params={params} />
    </Suspense>
  );
}
