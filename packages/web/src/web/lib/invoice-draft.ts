import type { InvoiceDraft } from "../../api/shared/crm-assistant-files";

// Only a random handle crosses the browser URL. Values aren't written to web storage.
let pending: { id: string; account: string; draft: InvoiceDraft; expires: number } | undefined;
export function stageInvoiceDraft(account: string, draft: InvoiceDraft) {
  const id = crypto.randomUUID();
  pending = { id, account, draft, expires: Date.now() + 60_000 };
  return id;
}
export function takeInvoiceDraft(account: string, id: string) {
  if (!pending || pending.account !== account || pending.id !== id) return undefined;
  const value = pending;
  pending = undefined;
  return value.expires > Date.now() ? value.draft : undefined;
}
export function clearInvoiceDraft(account: string) {
  if (pending?.account === account) pending = undefined;
}
