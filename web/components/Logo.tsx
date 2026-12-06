import Link from "next/link";

/// The Vowfi mark: three ink dots and one blue one. The blue dot is the one slice a plan lets out.
export function LogoMark({ size = 8, light = false }: { size?: number; light?: boolean }) {
  const ink = light ? "bg-white" : "bg-ink";
  const s = { width: size, height: size };
  return (
    <span className="grid grid-cols-2 gap-0.5" aria-hidden>
      <span className={`rounded-full ${ink}`} style={s} />
      <span className={`rounded-full ${ink}`} style={s} />
      <span className={`rounded-full ${ink}`} style={s} />
      <span className="rounded-full bg-vow" style={s} />
    </span>
  );
}

export function Logo({ href = "/", light = false, className = "" }: { href?: string; light?: boolean; className?: string }) {
  return (
    <Link href={href} className={`inline-flex items-center gap-2.5 ${className}`} aria-label="Vowfi home">
      <LogoMark light={light} />
      <span className={`display text-lg font-semibold ${light ? "text-white" : "text-ink"}`}>Vowfi</span>
    </Link>
  );
}
