"use client";

import { useState } from "react";

export function CopyCommand({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="group relative rounded-xl border border-white/10 bg-white/[0.04]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-xs text-white/50">
        <span>{label}</span>
        <button onClick={copy} className="rounded-md px-2 py-1 text-white/70 transition-colors hover:bg-white/10 hover:text-white" aria-live="polite">
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto px-4 py-3.5 font-mono text-[13px] leading-relaxed text-white/90"><code>{text}</code></pre>
    </div>
  );
}
