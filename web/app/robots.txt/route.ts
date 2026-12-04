import { ROBOTS } from "@/lib/discovery";

/// GET /robots.txt: crawl rules, AI crawler rules and Content Signals.
export function GET() {
  return new Response(ROBOTS, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
