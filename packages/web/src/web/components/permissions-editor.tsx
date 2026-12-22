import { ChevronRight, Eye, Lock, Pencil } from "lucide-react";
import { MODULE_KEYS, NON_NAV_LABELS, type ModuleKey, type Permissions } from "../../api/permissions";
import { NAV, navItems, permissionKey, type NavGroup, type NavItem } from "../../shared/navigation";

type Field = "view" | "edit" | "readOnly";
const FIELDS = [
  { key: "view", label: "Ver" },
  { key: "edit", label: "Editar" },
  { key: "readOnly", label: "Visualizar" },
] as const;

const BY_KEY = new Map<ModuleKey, NavItem[]>();
for (const item of navItems()) {
  const key = permissionKey(item);
  BY_KEY.set(key, [...(BY_KEY.get(key) ?? []), item]);
}
const OTHER_KEYS = MODULE_KEYS.filter((key) => !BY_KEY.has(key));
const ROW = "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border px-2.5 py-1.5 sm:grid sm:grid-cols-[minmax(0,1fr)_19rem]";
const CONTROLS = "grid w-full grid-cols-3 gap-1 sm:w-auto";

export function PermissionsEditor({ value, onChange }: { value: Permissions; onChange: (permissions: Permissions) => void }) {
  function controls(keys: ModuleKey[], path: string, grouped = false) {
    return (
      <span className={CONTROLS}>
        {FIELDS.map(({ key: field, label }) => {
          const supported = keys.filter((key) => field === "view" || !BY_KEY.get(key)?.[0]?.viewOnly);
          if (!supported.length) return <span key={field} className="text-center text-ink-3" aria-hidden>—</span>;
          const editable = supported.filter((key) => field !== "edit" || !value[key]?.readOnly);
          const displayed = grouped && editable.length ? editable : supported;
          const checked = displayed.every((key) => value[key]?.[field] === true);
          const mixed = !checked && displayed.some((key) => value[key]?.[field] === true);
          return (
            <label key={field} className={`flex items-center justify-center gap-1.5 text-[12px] ${editable.length ? "cursor-pointer text-ink-2" : "cursor-not-allowed text-ink-3/60"}`} title={!editable.length ? "Desligue Visualizar para permitir a edição" : undefined}>
              <input
                aria-label={`${path} — ${label}${grouped ? " (todas as subabas)" : ""}`}
                type="checkbox"
                checked={checked}
                disabled={!editable.length}
                ref={(input) => { if (input) input.indeterminate = mixed; }}
                onChange={(event) => {
                  const next = { ...value };
                  for (const key of editable) next[key] = { ...value[key], [field]: event.target.checked };
                  onChange(next);
                }}
              />
              {label}
            </label>
          );
        })}
      </span>
    );
  }

  function row(label: string, key: ModuleKey, reactKey: string, parents: string[], item?: NavItem) {
    const path = [...parents, label].join(" → ");
    const readOnly = value[key]?.readOnly;
    const sharedWith = item ? BY_KEY.get(key)?.filter((other) => other !== item).map((other) => other.label) ?? [] : [];
    return (
      <div key={reactKey} className={`${ROW} ${readOnly ? "border-volt/40 bg-volt/[0.05]" : "border-line"}`}>
        <div className="min-w-0 text-[13px] leading-snug">
          <span className="inline-flex items-center gap-1.5">{label}{readOnly && <Lock size={11} className="shrink-0 text-volt" aria-hidden />}</span>
          {!!sharedWith.length && <span className="block text-[11px] text-ink-3">Partilha permissões com {sharedWith.join(", ")}</span>}
          {item?.viewOnly && <span className="block text-[11px] text-ink-3">Apenas acesso à página</span>}
        </div>
        {controls([key], path)}
      </div>
    );
  }

  function group({ group: label, ...node }: NavGroup, parents: string[]) {
    const path = [...parents, label];
    const itemRow = (item: NavItem, trail: string[]) => row(item.label, permissionKey(item), item.to, trail, item);
    if (node.standalone) return node.items.map((item) => itemRow(item, parents));
    const keys = [...new Set([...navItems([{ group: label, ...node }])].map(permissionKey))];
    return (
      <details key={label} open className="group/permissions rounded-lg border border-line" aria-label={path.join(" → ")}>
        <summary className={`${ROW} cursor-pointer list-none border-transparent bg-surface-2/40 [&::-webkit-details-marker]:hidden`}>
          <span className="flex items-center gap-1.5 text-[13px] font-semibold">
            <ChevronRight size={14} className="shrink-0 group-open/permissions:rotate-90" aria-hidden />{label}
          </span>
          {/* Os controlos mudam as permissões; não abrem nem fecham o grupo. */}
          <span onClick={(event) => event.stopPropagation()}>{controls(keys, path.join(" → "), true)}</span>
        </summary>
        <div className="grid gap-1.5 border-t border-line py-1.5 pr-1.5 pl-2 sm:pl-3">
          {node.items.map((item) => itemRow(item, path))}
          {node.groups?.map((child) => group(child, path))}
        </div>
      </details>
    );
  }

  return (
    <div className="grid gap-2">
      <div className="mb-1 flex flex-wrap gap-x-4 gap-y-1.5 rounded-lg border border-line/70 bg-surface-2/40 px-3 py-2 text-[11.5px] text-ink-3">
        <span className="inline-flex items-center gap-1.5"><Eye size={12} /> Ver — dá acesso à página</span>
        <span className="inline-flex items-center gap-1.5"><Pencil size={12} /> Editar — permite criar, alterar e apagar</span>
        <span className="inline-flex items-center gap-1.5"><Lock size={12} /> Visualizar — bloqueia a edição</span>
        <span className="w-full">Os controlos de cada grupo aplicam-se às suas subabas. Um traço indica que nem todas têm a mesma permissão.</span>
      </div>
      {NAV.map((node) => group(node, []))}
      {!!OTHER_KEYS.length && (
        <details className="rounded-lg border border-line">
          <summary className="cursor-pointer px-3 py-2 text-[13px] font-semibold">Outras permissões</summary>
          <div className="grid gap-1.5 border-t border-line p-1.5">
            {OTHER_KEYS.map((key) => row(NON_NAV_LABELS[key] ?? key, key, key, ["Outras permissões"]))}
          </div>
        </details>
      )}
    </div>
  );
}
