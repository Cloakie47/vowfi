"use client";

import { useQuery } from "@tanstack/react-query";
import { usePublicClient } from "wagmi";
import { DEP } from "./config";
import { loadAll } from "./vow";

export function useLaunches() {
  const c = usePublicClient();
  return useQuery({
    queryKey: ["launches", DEP?.factory],
    enabled: !!c && !!DEP,
    refetchInterval: 8_000,
    queryFn: () => loadAll(c!),
  });
}
