import { llmsShort } from "@/lib/llms";

/// The homepage as markdown, for agents that send Accept: text/markdown (proxy.ts rewrites "/" here).
export function GET() {
  const body = llmsShort();
  return new Response(body, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "x-markdown-tokens": String(Math.ceil(body.length / 4)),
      vary: "Accept",
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=300",
    },
  });
}
