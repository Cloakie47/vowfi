import { serverClient } from "@/lib/check";
import { sitemap } from "@/lib/discovery";
import { listTokens } from "@/lib/vow";

/// GET /sitemap.xml: the site's pages plus one page per Vowfi token.
export async function GET(req: Request) {
  void req.url; // per request, never prerendered
  let tokens: string[] = [];
  try {
    tokens = await listTokens(serverClient());
  } catch {
    // the static pages are still listed if the chain cannot be read
  }
  return new Response(sitemap(tokens), { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=600" } });
}
