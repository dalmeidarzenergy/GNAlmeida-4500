import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from "lucide-react";
import { SERVICE_LABELS, getSaleForm, type FieldDef } from "../../api/shared/client-forms";
import { companyKind, type CompanyKind, fieldsFor, isProtectedField, saleSupplierKey, workspaceSchema, type FormRule, type Workspace, type WorkspaceArea } from "../../api/shared/workspace-config";
import { MENU_CATALOG } from "../../api/shared/workspace-navigation";
import { Empty, Field, PageHeader, Tabs } from "../components/ui/kit";
import { errMsg } from "../lib/format";
import { useSaveWorkspace, useWorkspace } from "../queries/workspace";

const tabs = [
  { key: "areas", label: "Áreas e menus" }, { key: "suppliers", label: "Comercializadores e operadores" },
  { key: "types", label: "Tipos de venda" }, { key: "forms", label: "Formulários" },
] as const;
const kinds = { text: "Texto", textarea: "Texto longo", tel: "Telefone", date: "Data", yesno: "Sim / Não" } as const;
const nextId = () => crypto.randomUUID();
function move<T>(items: T[], from: number, to: number) {
  const list = [...items];
  [list[from], list[to]] = [list[to], list[from]];
  return list;
}
function OrderButtons({ label, up, down }: { label: string; up?: () => void; down?: () => void }) {
  return <div className="flex shrink-0 gap-1"><button type="button" className="btn-icon disabled:opacity-25" aria-label={`Subir ${label}`} disabled={!up} onClick={up}><ArrowUp size={15} /></button><button type="button" className="btn-icon disabled:opacity-25" aria-label={`Descer ${label}`} disabled={!down} onClick={down}><ArrowDown size={15} /></button></div>;
}

export default function WorkspaceSettings() {
  const query = useWorkspace();
  if (query.isPending) return <PageHeader eyebrow="Definições" title="A carregar configuração…" />;
  if (!query.data) return <Empty title="Não foi possível carregar a configuração" text={errMsg(query.error)} action={<button className="btn" onClick={() => void query.refetch()}>Tentar novamente</button>} />;
  return <Editor initial={query.data} />;
}

function Editor({ initial }: { initial: { revision: number; config: Workspace } }) {
  const [draft, setDraft] = useState(initial);
  const [tab, setTab] = useState<(typeof tabs)[number]["key"]>("areas");
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const [dirty, setDirty] = useState(false);
  const save = useSaveWorkspace();
  const c = draft.config;
  const update = (part: Partial<Workspace>) => { setDraft((d) => ({ ...d, config: { ...d.config, ...part } })); setDirty(true); setFeedback(undefined); };
  async function submit() {
    const parsed = workspaceSchema.safeParse(c);
    if (!parsed.success) { setFeedback({ error: true, text: parsed.error.issues[0]?.message ?? "Configuração inválida." }); return; }
    try {
      const next = await save.mutateAsync({ revision: draft.revision, config: parsed.data });
      setDraft(next); setDirty(false); setFeedback({ error: false, text: "Configuração guardada." });
    } catch (error) { setFeedback({ error: true, text: errMsg(error) }); }
  }

  const areaName = (a: WorkspaceArea) => a.parentId ? `${c.areas.find((p) => p.id === a.parentId)?.label ?? ""} → ${a.label}` : a.label;
  const areaGroups = c.areas.filter((a) => !a.parentId).map((a) => [a, ...c.areas.filter((x) => x.parentId === a.id)]);
  const patchArea = (id: string, changes: Partial<WorkspaceArea>) => c.areas.map((a) => a.id === id ? { ...a, ...changes } : a);
  const renderArea = (a: WorkspaceArea) => {
    const siblings = c.areas.filter((x) => x.parentId === a.parentId);
    const i = siblings.findIndex((x) => x.id === a.id);
    const order = (to: number) => update({ areas: move(c.areas, c.areas.indexOf(a), c.areas.indexOf(siblings[to])) });
    const removable = a.id !== "definicoes" && !c.areas.some((x) => x.parentId === a.id) && !Object.values(c.menus).some((ids) => ids.includes(a.id));
    return <div key={a.id} className={`flex flex-wrap items-end gap-2 rounded-lg border border-line bg-bg p-3 ${a.parentId ? "sm:ml-7" : ""}`}>
      <Field label={a.parentId ? "Nome da subárea" : "Nome da área"} className="min-w-40 flex-1"><input className="input" maxLength={100} value={a.label} disabled={a.id === "definicoes"} onChange={(e) => update({ areas: patchArea(a.id, { label: e.target.value }) })} /></Field>
      {a.parentId ? <Field label="Empresa associada" className="min-w-44 flex-1"><select className="input" value={a.supplier ?? ""} onChange={(e) => {
        const supplier = e.target.value || null;
        const ids = c.menus["/vendas"];
        update({ areas: patchArea(a.id, { supplier }), menus: supplier && !ids.includes(a.id) ? { ...c.menus, "/vendas": [...ids, a.id] } : c.menus });
      }}><option value="">Sem filtro por empresa</option>{c.suppliers.map((s) => <option key={s}>{s}</option>)}</select></Field> : <button className="btn" onClick={() => update({ areas: [...c.areas, { id: nextId(), label: "Nova subárea", parentId: a.id, supplier: null }] })}><Plus size={15} /> Subárea</button>}
      <OrderButtons label={a.label} up={i > 0 ? () => order(i - 1) : undefined} down={i < siblings.length - 1 ? () => order(i + 1) : undefined} />
      {removable && <button className="btn-icon text-danger" title="Remover área sem menus" aria-label={`Remover ${a.label}`} onClick={() => update({ areas: c.areas.filter((x) => x.id !== a.id) })}><Trash2 size={15} /></button>}
    </div>;
  };

  return <section className="mx-auto max-w-[1120px]">
    <PageHeader eyebrow="Definições" title="Áreas e tipos de venda" subtitle="Organize os menus e configure os formulários sem alterar o histórico.">
      <button className="btn btn-primary" disabled={!dirty || save.isPending} onClick={() => void submit()}><Save size={16} /> {save.isPending ? "A guardar…" : "Guardar alterações"}</button>
    </PageHeader>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><Tabs value={tab} onChange={setTab} items={[...tabs]} />{dirty && <span className="text-[12px] text-amber">Alterações por guardar</span>}</div>
    {feedback && <p role={feedback.error ? "alert" : "status"} className={`card mb-4 px-4 py-3 ${feedback.error ? "text-danger" : "text-volt"}`}>{feedback.text}</p>}
    <fieldset disabled={save.isPending} className="grid min-w-0 gap-4">
    {tab === "areas" && <>
      <section className="card grid gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-display font-semibold">Estrutura das áreas</h2><p className="mt-1 text-sm text-ink-2">As setas definem a ordem no seletor. Associar uma empresa a uma subárea adiciona o menu Vendas.</p></div><button className="btn" onClick={() => update({ areas: [...c.areas, { id: nextId(), label: "Nova área", parentId: null, supplier: null }] })}><Plus size={15} /> Área principal</button></div>
        {areaGroups.map((group) => <div key={group[0].id} className="grid gap-2">{group.map(renderArea)}</div>)}
      </section>
      <section className="card grid gap-4 p-4 sm:p-5">
        <div><h2 className="font-display font-semibold">Distribuição dos menus</h2><p className="mt-1 text-sm text-ink-2">Cada menu tem uma área. Vendas pode aparecer em várias; «Todas as vendas» continua disponível. As permissões não mudam.</p></div>
        <details className="rounded-lg border border-line bg-bg px-3 py-2" open><summary className="cursor-pointer py-1 font-medium">Áreas com o menu Vendas</summary><div className="mt-2 grid gap-2 sm:grid-cols-2">{areaGroups.flat().map((a) => {
          const ids = c.menus["/vendas"];
          return <label key={a.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ids.includes(a.id)} disabled={!!a.supplier || (ids.includes(a.id) && ids.length === 1)} onChange={(e) => update({ menus: { ...c.menus, "/vendas": e.target.checked ? [...ids, a.id] : ids.filter((x) => x !== a.id) } })} />{areaName(a)}</label>;
        })}</div></details>
        <div className="grid gap-3 sm:grid-cols-2">{MENU_CATALOG.filter((m) => m.path !== "/vendas").map((m) => <Field key={m.path} label={m.label}><select className="input" value={c.menus[m.path]?.[0] ?? ""} onChange={(e) => update({ menus: { ...c.menus, [m.path]: [e.target.value] } })}>{areaGroups.flat().map((a) => <option key={a.id} value={a.id}>{areaName(a)}</option>)}</select></Field>)}</div>
      </section>
    </>}
    {tab === "suppliers" && <Suppliers config={c} update={update} />}
    {tab === "types" && <section className="card grid gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-display font-semibold">Tipos comerciais</h2><p className="mt-1 text-sm text-ink-2">São independentes do serviço. Um tipo arquivado continua visível no histórico.</p></div><button className="btn" onClick={() => update({ types: [...c.types, { id: nextId(), label: "Novo tipo", archived: false }] })}><Plus size={15} /> Tipo de venda</button></div>
      {c.types.map((t) => <div key={t.id} className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-bg p-3"><Field label="Nome do tipo" className="flex-1"><input className="input" maxLength={100} value={t.label} onChange={(e) => update({ types: c.types.map((x) => x.id === t.id ? { ...x, label: e.target.value } : x) })} /></Field><label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={t.archived} onChange={(e) => update({ types: c.types.map((x) => x.id === t.id ? { ...x, archived: e.target.checked } : x) })} /> Arquivado</label></div>)}
    </section>}
    {tab === "forms" && <Forms config={c} update={update} />}
    </fieldset>
  </section>;
}

function Suppliers({ config, update }: { config: Workspace; update: (p: Partial<Workspace>) => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CompanyKind>("comercializador");
  const options = <><option value="comercializador">Comercializador · Energia</option><option value="operador">Operador · Telecomunicações</option></>;
  function change(supplier: string, value: CompanyKind) {
    update({ companyKinds: { ...config.companyKinds, [saleSupplierKey(supplier)]: value },
      telecomServices: value === "comercializador" ? config.telecomServices.map((s) => ({ ...s, operators: s.operators.filter((n) => n !== supplier) })) : config.telecomServices });
  }
  return <section className="card grid gap-4 p-4 sm:p-5"><div><h2 className="font-display font-semibold">Empresas que recebem as vendas</h2><p className="mt-1 text-sm text-ink-2">A classificação define em que painel os registos aparecem. Mudar para Comercializador desassocia os botões de telecomunicações, sem apagar vendas.</p></div>
    <ul className="grid gap-2 sm:grid-cols-2">{config.suppliers.map((s) => <li key={s} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-bg p-3 text-sm"><strong>{s}</strong><select aria-label={`Classificação de ${s}`} className="input w-auto max-w-full" disabled={s === "IBERDROLA"} value={companyKind(config, s)} onChange={(e) => change(s, e.target.value as CompanyKind)}>{options}</select></li>)}</ul>
    <div className="flex flex-wrap items-end gap-2"><Field label="Nova empresa" className="min-w-44 flex-1"><input className="input" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="Classificação"><select className="input" value={kind} onChange={(e) => setKind(e.target.value as CompanyKind)}>{options}</select></Field><button className="btn" disabled={!name.trim() || config.suppliers.some((s) => saleSupplierKey(s) === saleSupplierKey(name))} onClick={() => { update({ suppliers: [...config.suppliers, name.trim()], companyKinds: { ...config.companyKinds, [saleSupplierKey(name)]: kind } }); setName(""); }}><Plus size={15} /> Adicionar</button></div>
  </section>;
}

function TelecomButtons({ config, update }: { config: Workspace; update: (p: Partial<Workspace>) => void }) {
  const [label, setLabel] = useState("");
  const [assigned, setAssigned] = useState<string[]>([]);
  const operators = config.suppliers.filter((s) => companyKind(config, s) === "operador");
  const choices = (selected: string[], set: (next: string[]) => void) => <div className="flex flex-wrap gap-3">{operators.map((op) => <label key={op} className="flex gap-2 text-sm"><input type="checkbox" checked={selected.includes(op)} onChange={(e) => set(e.target.checked ? [...selected, op] : selected.filter((n) => n !== op))} />{op}</label>)}</div>;
  return <section className="card grid gap-4 p-4 sm:p-5">
    <div><h2 className="font-display font-semibold">Botões de Nova venda · Telecomunicações</h2><p className="mt-1 text-sm text-ink-2">Escolha o nome de cada botão e os operadores onde deve aparecer. Arquivar retira o botão de novas vendas sem o remover dos filtros históricos.</p></div>
    {!operators.length && <p className="text-sm text-ink-2">Classifique primeiro uma empresa como Operador.</p>}
    {operators.length > 0 && <fieldset className="grid gap-2 rounded-lg border border-line p-3"><legend className="px-1 text-sm font-medium">Criar botão</legend>
      <div className="flex flex-wrap items-end gap-2"><Field label="Nome do botão" className="min-w-44 flex-1"><input className="input" maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} /></Field>
      <button className="btn" disabled={!label.trim() || !assigned.length || config.telecomServices.some((s) => saleSupplierKey(s.label) === saleSupplierKey(label))} onClick={() => { update({ telecomServices: [...config.telecomServices, { id: `tel-${nextId()}`, label: label.trim(), operators: assigned, archived: false }] }); setLabel(""); setAssigned([]); }}><Plus size={15} /> Criar botão</button></div>
      {choices(assigned, setAssigned)}
    </fieldset>}
    {config.telecomServices.map((s) => {
      const patch = (part: Partial<typeof s>) => update({ telecomServices: config.telecomServices.map((x) => x.id === s.id ? { ...x, ...part } : x) });
      return <fieldset key={s.id} className="grid gap-2 rounded-lg border border-line p-3"><legend className="px-1 text-sm font-medium">{s.label || "Botão"}</legend><div className="flex flex-wrap items-center gap-3"><input aria-label={`Nome: ${s.label}`} className="input min-w-44 flex-1" maxLength={100} value={s.label} onChange={(e) => patch({ label: e.target.value })} /><label className="flex gap-2 text-sm"><input type="checkbox" checked={s.archived} onChange={(e) => patch({ archived: e.target.checked })} /> Arquivado</label></div>{choices(s.operators, (next) => patch({ operators: next }))}</fieldset>;
    })}
  </section>;
}

function Forms({ config, update }: { config: Workspace; update: (p: Partial<Workspace>) => void }) {
  const [typeId, setTypeId] = useState<string | null>(null);
  const [service, setService] = useState(SERVICE_LABELS[0]);
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<keyof typeof kinds>("text");
  const exact = config.forms.find((r) => r.typeId === typeId && r.service === service);
  const inherited = config.forms.find((r) => r.typeId === null && r.service === service);
  const rule: FormRule = { service, typeId, order: exact?.order ?? inherited?.order ?? [], hidden: exact?.hidden ?? inherited?.hidden ?? [] };
  const all = fieldsFor({ ...config, forms: [{ ...rule, hidden: [] }] }, service, typeId);
  const setRule = (r?: FormRule) => update({ forms: [...config.forms.filter((v) => v.service !== service || v.typeId !== typeId), ...(r ? [r] : [])] });
  const knownFields = new Set((getSaleForm(service) ?? []).map((f) => f.key));
  const createField = () => {
    const field = { key: `custom_${nextId()}`, label: label.trim(), kind, archived: false };
    update({ fields: [...config.fields, field] }); setLabel("");
  };
  const displayName = (f: FieldDef) => f.label;
  return <>
    <TelecomButtons config={config} update={update} />
    <section className="card grid gap-3 p-4 sm:p-5">
      <div><h2 className="font-display font-semibold">Campos personalizados</h2><p className="mt-1 text-sm text-ink-2">Novos campos começam como opcionais em todos os formulários. Pode ocultá-los abaixo em combinações específicas. Arquivar mantém o valor no histórico e no Excel.</p></div>
      <div className="flex flex-wrap items-end gap-2"><Field label="Nome do novo campo" className="min-w-44 flex-1"><input className="input" maxLength={100} value={label} onChange={(e) => setLabel(e.target.value)} /></Field><Field label="Formato"><select className="input" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof kinds)}>{Object.entries(kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><button className="btn" disabled={!label.trim()} onClick={createField}><Plus size={15} /> Campo</button></div>
      {config.fields.map((f) => <div key={f.key} className="flex flex-wrap items-center gap-3 border-t border-line pt-2"><input className="input min-w-40 flex-1" aria-label={`Nome: ${f.label}`} maxLength={100} value={f.label} onChange={(e) => update({ fields: config.fields.map((x) => x.key === f.key ? { ...x, label: e.target.value } : x) })} /><span className="text-xs text-ink-2">{kinds[f.kind]}</span><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.archived} onChange={(e) => update({ fields: config.fields.map((x) => x.key === f.key ? { ...x, archived: e.target.checked } : x) })} /> Arquivado</label></div>)}
    </section>
    <section className="card grid gap-3 p-4 sm:p-5">
      <div><h2 className="font-display font-semibold">Ordem e visibilidade por formulário</h2><p className="mt-1 text-sm text-ink-2">A regra específica substitui a regra geral do serviço. Campos obrigatórios e operacionais não podem ser ocultados.</p></div>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Tipo de venda"><select className="input" value={typeId ?? ""} onChange={(e) => setTypeId(e.target.value || null)}><option value="">Regra geral do serviço</option>{config.types.map((t) => <option key={t.id} value={t.id}>{t.label}{t.archived ? " (arquivado)" : ""}</option>)}</select></Field><Field label="Serviço"><select className="input" value={service} onChange={(e) => setService(e.target.value)}>{SERVICE_LABELS.map((s) => <option key={s}>{s}</option>)}{config.telecomServices.map((s) => <option key={s.id} value={s.id}>{s.label}{s.archived ? " (arquivado)" : ""}</option>)}</select></Field></div>
      <div className="flex items-center justify-between gap-2"><span className="text-xs text-ink-2">{exact ? "Regra própria" : typeId ? "A usar a regra geral" : "Ordem original"}</span>{exact && <button className="btn" onClick={() => setRule()}>Repor {typeId ? "regra geral" : "formulário original"}</button>}</div>
      {all.map((f, i) => {
        const locked = isProtectedField(f);
        const hidden = rule.hidden.includes(f.key);
        const shift = (to: number) => setRule({ ...rule, order: move(all.map((x) => x.key), i, to) });
        const nested = f.key.startsWith("leed") || f.key === "w2lCallDate";
        return <div key={f.key} className="flex min-h-10 items-center gap-3 border-t border-line pt-1"><div className="flex-1 text-sm">{displayName(f)} <span className="text-xs text-ink-3">{locked ? (f.required ? "Obrigatório" : "Operacional") : !knownFields.has(f.key) ? "Personalizado" : ""}</span></div><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={!hidden} disabled={locked} onChange={() => setRule({ ...rule, hidden: hidden ? rule.hidden.filter((k) => k !== f.key) : [...rule.hidden, f.key] })} /> Visível</label><OrderButtons label={f.label} up={i > 0 && !nested ? () => shift(i - 1) : undefined} down={i < all.length - 1 && !nested ? () => shift(i + 1) : undefined} /></div>;
      })}
    </section>
  </>;
}
