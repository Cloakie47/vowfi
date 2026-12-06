import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = { title: "Token" };
import { TokenPage as TokenView } from "@/components/TokenView";

export default function TokenPage({ params }: PageProps<"/t/[token]">) {
  return (
    <Suspense fallback={<p className="text-faint">Loading...</p>}>
      <TokenView params={params} />
    </Suspense>
  );
}
