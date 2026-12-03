import { Suspense } from "react";
import { Board } from "@/components/Board";

export default function Home() {
  return (
    <Suspense fallback={<p className="text-zinc-500">Loading...</p>}>
      <Board />
    </Suspense>
  );
}
