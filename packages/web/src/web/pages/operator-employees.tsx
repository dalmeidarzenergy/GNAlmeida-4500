import { useState } from "react";
import { Link } from "wouter";
import { Plus, Pencil } from "lucide-react";
import { employeeModule, employeePath, OPERATORS, OPERATOR_LABELS, type ExternalOperator, type Operator } from "../../shared/operators";
import { PageHeader, Modal, Field, Empty, TableSkeleton } from "../components/ui/kit";
import { useMe } from "../queries/me";
import { useOperatorStaff, useSaveOperatorStaff } from "../queries/operator-staff";
import { fmtDate } from "../lib/format";

type Staff = NonNullable<ReturnType<typeof useOperatorStaff>["data"]>[number];
const statuses = { ativo: "Ativo", suspenso: "Suspenso", inativo: "Inativo" } as const;
const message = (err: unknown) => err instanceof Error ? err.message : "Não foi possível guardar.";

export function EmployeeTabs({ operator }: { operator: Operator }) {
  const me = useMe();
  return <nav aria-label="Operadores · Funcionários" className="mb-5 flex flex-wrap gap-2 border-b border-line pb-3">
    {OPERATORS.filter((item) => me.data?.permissions[employeeModule(item)]?.view).map((item) => (
      <Link key={item} href={employeePath(item)} aria-current={item === operator ? "page" : undefined} className={`btn h-9 ${item === operator ? "btn-primary" : "btn-ghost"}`}>
        {OPERATOR_LABELS[item]}
      </Link>
    ))}
  </nav>;
}

function StaffForm({ operator, initial, staff, onClose }: { operator: ExternalOperator; initial: Staff | null; staff: Staff[]; onClose: () => void }) {
  const save = useSaveOperatorStaff();
  const [error, setError] = useState("");
  const [status, setStatus] = useState<keyof typeof statuses>((initial?.status as keyof typeof statuses) ?? "ativo");
  return <Modal open onClose={onClose} title={`${initial ? "Editar funcionário" : "Novo funcionário"} · ${OPERATOR_LABELS[operator]}`}>
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={async (ev) => {
      ev.preventDefault();
      setError("");
      const fields = new FormData(ev.currentTarget);
      const text = (key: string) => String(fields.get(key) ?? "").trim();
      try {
        await save.mutateAsync({ operator, id: initial?.id, name: text("name"), email: text("email"), phone: text("phone") || null,
          nif: text("nif") || null, hireDate: text("hireDate"), status, managerId: Number(text("managerId")) || null });
        onClose();
      } catch (err) { setError(message(err)); }
    }}>
      <div className="sm:col-span-2"><Field label="Nome"><input name="name" className="input" required maxLength={160} defaultValue={initial?.name} /></Field></div>
      <Field label="Email"><input name="email" className="input" type="email" required maxLength={254} defaultValue={initial?.email} /></Field>
      <Field label="Telemóvel"><input name="phone" className="input" type="tel" maxLength={40} defaultValue={initial?.phone ?? ""} /></Field>
      <Field label="NIF"><input name="nif" className="input" inputMode="numeric" pattern="[0-9]{9}" maxLength={9} defaultValue={initial?.nif ?? ""} /></Field>
      <Field label="Data de admissão"><input name="hireDate" className="input" type="date" required defaultValue={initial?.hireDate ?? new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" })} /></Field>
      <Field label="Estado"><select className="input" value={status} onChange={(e) => setStatus(e.target.value as keyof typeof statuses)}>{Object.entries(statuses).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></Field>
      <Field label="Responsável direto"><select name="managerId" className="input" defaultValue={initial?.managerId ?? ""}>
        <option value="">Sem responsável</option>{staff.filter((row) => row.id !== initial?.id && (row.status === "ativo" || row.id === initial?.managerId)).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></Field>
      {error && <p role="alert" className="text-danger sm:col-span-2">{error}</p>}
      <div className="flex justify-end gap-2 sm:col-span-2"><button className="btn btn-ghost" type="button" onClick={onClose}>Cancelar</button><button className="btn btn-primary" disabled={save.isPending}>{save.isPending ? "A guardar…" : "Guardar"}</button></div>
    </form>
  </Modal>;
}

export function OperatorEmployeesPage({ operator }: { operator: ExternalOperator }) {
  const me = useMe();
  const list = useOperatorStaff(operator);
  const [editing, setEditing] = useState<Staff | "new" | null>(null);
  const canEdit = me.data?.permissions[employeeModule(operator)]?.edit;
  const rows = list.data ?? [];
  const names = new Map(rows.map((row) => [row.id, row.name]));
  return <>
    <EmployeeTabs operator={operator} />
    <PageHeader eyebrow="Recursos Humanos" title={`Funcionários · ${OPERATOR_LABELS[operator]}`}>
      {canEdit && <button className="btn btn-primary" onClick={() => setEditing("new")}><Plus size={16} /> Novo funcionário</button>}
    </PageHeader>
    <div className="card overflow-x-auto">
      {list.isPending ? <TableSkeleton cols={6} /> : list.isError ? <Empty title="Não foi possível carregar" text={message(list.error)} /> : rows.length === 0 ?
        <Empty title="Sem funcionários" text="Ainda não há fichas registadas neste operador." /> : <table className="tbl">
          <thead><tr><th>Nome</th><th>Email</th><th>Telemóvel</th><th>Responsável</th><th>Admissão</th><th>Estado</th>{canEdit && <th aria-label="Ações" />}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id}><td className="font-medium">{row.name}</td><td>{row.email}</td><td>{row.phone || "—"}</td><td>{row.managerId ? names.get(row.managerId) ?? "—" : "—"}</td><td>{fmtDate(row.hireDate)}</td><td>{statuses[row.status as keyof typeof statuses] ?? row.status}</td>
            {canEdit && <td className="text-right"><button className="btn btn-ghost" aria-label={`Editar ${row.name}`} onClick={() => setEditing(row)}><Pencil size={15} /></button></td>}
          </tr>)}</tbody>
        </table>}
    </div>
    {editing && canEdit && <StaffForm operator={operator} initial={editing === "new" ? null : editing} staff={rows} onClose={() => setEditing(null)} />}
  </>;
}
