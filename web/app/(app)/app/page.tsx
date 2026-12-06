import type { Metadata } from "next";
import { Suspense } from "react";
import { Board } from "@/components/Board";

export const metadata: Metadata = { title: "Launches" };

export default function AppHome() {
  return (
    <Suspense fallback={<p className="text-mute">Loading...</p>}>
      <Board />
    </Suspense>
  );
}
