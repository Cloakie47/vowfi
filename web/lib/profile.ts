import type { Profile } from "./vow";

/// Creator profile records are untrusted text. These helpers only ever turn them into https links,
/// so a record like "javascript:..." can never become a clickable link or an image source.

export function imageUrl(v: string): string | null {
  const s = v.trim();
  if (/^ipfs:\/\//i.test(s)) return `https://ipfs.io/ipfs/${s.replace(/^ipfs:\/\//i, "").replace(/^ipfs\//i, "")}`;
  return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : null;
}

export function linkUrl(v: string): string | null {
  const s = v.trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : null;
}

const handle = (v: string) => v.trim().replace(/^@/, "").replace(/[^A-Za-z0-9_.-]/g, "");

export function socials(p: Profile) {
  const out: { label: string; href: string }[] = [];
  const x = handle(p["com.twitter"]);
  if (x) out.push({ label: `@${x}`, href: `https://x.com/${x}` });
  const fc = handle(p["xyz.farcaster"]);
  if (fc) out.push({ label: `${fc} on Farcaster`, href: `https://farcaster.xyz/${fc}` });
  return out;
}

export const hasProfile = (p: Profile | null) => !!p && Object.values(p).some((v) => v.trim() !== "");

/// Checks the creator's edits before they are written on chain.
export function validateProfile(p: Profile): string | null {
  if (p.description.length > 500) return "Description: 500 characters at most.";
  if (p.avatar && !imageUrl(p.avatar)) return "Picture: use an https:// or ipfs:// link to an image.";
  if (p.url && !linkUrl(p.url)) return "Project link: use an https:// link.";
  return null;
}
