import { EXPLORER } from "@/lib/config";
import type { TxState } from "@/lib/useTx";

export function TxStatus({ s }: { s: TxState }) {
  if (s.err) return <p className="text-sm text-red-600 break-words">{s.err}</p>;
  if (!s.msg) return null;
  return (
    <p className="text-sm text-zinc-500">
      {s.msg}
      {s.hash && (
        <>
          {" "}
          <a className="link" href={`${EXPLORER}/tx/${s.hash}`} target="_blank" rel="noreferrer">
            view
          </a>
        </>
      )}
    </p>
  );
}
