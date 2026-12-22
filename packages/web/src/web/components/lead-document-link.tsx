import { useState, type ReactNode } from "react";
import { client } from "../lib/api";
import { useGoldEnergy } from "../lib/energy-area";
import { errMsg } from "../lib/format";

export function LeadDocumentLink({ doc, className, children }: { doc: { id: number; path: string }; className?: string; children: ReactNode }) {
  const gold = useGoldEnergy();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  if (!gold) return <a href={doc.path} target="_blank" rel="noreferrer" className={className}>{children}</a>;
  return <>
    <button type="button" disabled={pending} className={className} onClick={async () => {
      setPending(true);
      setError(undefined);
      try {
        const file = await client.gold.sales.download({ id: doc.id });
        const url = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1_000);
      } catch (err) {
        setError(errMsg(err));
      } finally {
        setPending(false);
      }
    }}>{children}</button>
    {error && <span role="alert" className="text-danger">{error}</span>}
  </>;
}
