export const cancellationStatus = "Anulado";
export const lossStatuses = ["Pedido de Baixa", "Baixa"];
export const negativeStatuses = [cancellationStatus, ...lossStatuses];
const category = (status: string | null) => status === cancellationStatus ? "cancelled" : status && lossStatuses.includes(status) ? "lost" : null;

export function lossTransition(status: string, previous: string | null) {
  const current = category(status);
  return current === category(previous) ? null : current;
}

type Entry = { sellerId: number | null; date: string };
type Change = Entry & { status: string; previous: string | null };
type Seller = { id: number; name: string; target: number };

export function summarizeNeedsActivity(sellers: Seller[], names: Map<number, string>, entries: Entry[], changes: Change[]) {
  const people = new Map<number | null, { id: string; name: string; target: number; net: number }>(
    sellers.map(({ id, name, target }) => [id, { id: String(id), name, target, net: 0 }]),
  );
  const daily: Record<string, { entered: number; cancelled: number; lost: number }> = {};
  const dailyBySeller: Record<string, typeof daily> = {};
  function count({ date, sellerId }: Entry, field: "entered" | "cancelled" | "lost") {
    (daily[date] ??= { entered: 0, cancelled: 0, lost: 0 })[field]++;
    let person = people.get(sellerId);
    if (!person) {
      person = { id: sellerId == null ? "unassigned" : String(sellerId), name: sellerId == null ? "Sem comercial atribuído" : names.get(sellerId) ?? "Comercial sem ficha", target: 0, net: 0 };
      people.set(sellerId, person);
    }
    const sellerDaily = dailyBySeller[person.id] ??= {};
    (sellerDaily[date] ??= { entered: 0, cancelled: 0, lost: 0 })[field]++;
    person.net += field === "entered" ? 1 : -1;
  }
  for (const entry of entries) count(entry, "entered");
  for (const change of changes) {
    const field = lossTransition(change.status, change.previous);
    if (field) count(change, field);
  }
  return { daily, dailyBySeller, sellers: [...people.values()] };
}
