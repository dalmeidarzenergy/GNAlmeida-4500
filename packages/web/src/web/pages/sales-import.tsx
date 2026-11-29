import { canUseSaleService, companyKind, saleSupplierKey, serviceLabel, telecomOptions, typeIdOf } from "../../api/shared/workspace-config";
import { areaLink, salesContext } from "../lib/work-areas";
import { useWorkspace } from "../queries/workspace";
import { useMemo, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, XCircle } from "lucide-react";
import { PageHeader, Empty, Field, Tabs, Stat, Progress } from "../components/ui/kit";
import { useMe } from "../queries/me";
import { useEmployeeOptions } from "../queries/hr";
import { useClients, useImportSales, useOrders } from "../queries/sales";
import { useCustomSuppliers, useSupplierOverrides } from "../queries/suppliers";
import { errMsg, fmtDate } from "../lib/format";
import { SERVICE_LABELS, SUPPLIER } from "../../api/shared/client-forms";
import { autoMap, toIsoDate, downloadTemplate, labelOf, prepareRow, readWorkbook, targets, type Prepared, type Sheet } from "../lib/sale-import";

const CHUNK = 100;
const REQUIRED = ["name", "nif", "contact"];
type Result = { row: number; ok: boolean; error?: string; number?: string; newClient?: boolean; updated?: boolean };
/** Venda que a linha vai atualizar: uma venda já registada (mesmo CPE/CUI) ou uma linha anterior do ficheiro. */
type Match = { number?: string; line?: number; service: string | null; typeId: string | null } | null;

const todayLisbon = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Lisbon" });
const contractKey = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, "").toUpperCase() : "");
const cell = (v: unknown) => (v == null ? "" : String(v));

export default function SalesImportPage() {
  const me = useMe();
  const emps = useEmployeeOptions();
  const clients = useClients();
  const orders = useOrders();
  const importer = useImportSales();
  const input = useRef<HTMLInputElement>(null);

  const workspace = useWorkspace();
  const config = workspace.data?.config;
  const search = useSearch();
  const area = config && salesContext(search, config);
  const backLink = area ? areaLink("/vendas", area.id) : "/vendas";
  const [defaultSupplier, setDefaultSupplier] = useState(SUPPLIER);
  const [defaultTypeId, setDefaultTypeId] = useState("");
  const [fileName, setFileName] = useState("");
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [mapping, setMapping] = useState<(string | null)[]>([]);
  const [defaultService, setDefaultService] = useState("auto");
  const [defaultSellerId, setDefaultSellerId] = useState<number | null>(null);
  const [view, setView] = useState<"todas" | "ok" | "erros">("todas");
  const [readError, setReadError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = useState<Result[] | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const sheet = sheets[sheetIdx] as Sheet | undefined;
  const employees = useMemo(() => (emps.data ?? []).map((e) => ({ id: e.id, name: e.name, status: e.status })), [emps.data]);
  // Os comercializadores acrescentados pelo utilizador entram na importação e no
  // modelo Excel: as listas mostradas são exatamente as que a venda aceita.
  const customSuppliers = useCustomSuppliers().data;
  const { removed: removedSuppliers, renamed: renamedSuppliers } = useSupplierOverrides();

  const parsed = useMemo<Prepared[]>(() => {
    if (!sheet || !config) return [];
    const opts = { defaultService, defaultSellerId, employees, today: todayLisbon(), customSuppliers, removedSuppliers, renamedSuppliers, config, defaultSupplier, fixedSupplier: area?.supplier, defaultTypeId };
    return sheet.rows.map((r, i) => prepareRow(r, mapping, sheet.lines[i], opts));
  }, [sheet, mapping, defaultService, defaultSellerId, employees, customSuppliers, removedSuppliers, renamedSuppliers, config, defaultSupplier, area?.supplier, defaultTypeId]);

  /**
   * Para cada linha, a venda que vai ser atualizada, com as mesmas regras da importação: a mais recente com o mesmo CPE ou CUI,
   * exceto se as duas tiverem número de contrato e forem diferentes (aí é uma venda nova).
   */
  const matches = useMemo<Match[]>(() => {
    type Known = { number?: string; line?: number; service: string | null; contract: string; rank: number; typeId: string | null };
    const byNumber = new Map<string, Known>();
    const byMeter = new Map<string, Known[]>();
    const add = (key: string, k: Known) => byMeter.set(key, [k, ...(byMeter.get(key) ?? [])]);
    const keysOf = (d: Record<string, unknown> | null | undefined, supplier: string) =>
      (["cpe", "cui"] as const).flatMap((k) => {
        const v = d?.[k];
        return typeof v === "string" && v ? [JSON.stringify([saleSupplierKey(supplier), k, v])] : [];
      });
    const list = orders.data ?? [];
    const numberKey = (supplier: string, number: string) => JSON.stringify([saleSupplierKey(supplier), number]);
    for (const [rank, o] of list.entries()) {
      const known = { number: o.number, service: o.service, contract: contractKey(o.details?.contractNumber), rank, typeId: typeIdOf(o.details) };
      byNumber.set(numberKey(o.supplier, o.number), known);
      for (const key of keysOf(o.details, o.supplier)) add(key, known);
    }
    return parsed.map((p) => {
      const contract = contractKey(p.details.contractNumber);
      const keys = keysOf(p.details, p.supplier);
      const candidates = keys.flatMap((key) => byMeter.get(key) ?? []).filter((k) => !contract || !k.contract || k.contract === contract);
      const m = p.saleNumber ? byNumber.get(numberKey(p.supplier, p.saleNumber)) : candidates.sort((a, b) => a.rank - b.rank)[0];
      const original = m && { number: m.number, line: m.line, service: m.service, typeId: m.typeId };
      const serviceAllowed = !config || !p.service || m?.service === p.service || canUseSaleService(config, p.supplier, p.service);
      const archivedType = config?.types.some((t) => t.id === p.typeId && t.archived);
      if (!p.error && serviceAllowed && (!p.saleNumber || m) && (!archivedType || m?.typeId === p.typeId)) {
        if (m) {
          if (contract) m.contract = contract;
          if (!(m.service && p.serviceAuto)) m.service = p.service;
          if (p.typeId) m.typeId = p.typeId;
          for (const key of keys) if (!(byMeter.get(key) ?? []).includes(m)) add(key, m);
        } else {
          const k: Known = { line: p.row, service: p.service, contract, rank: -p.row, typeId: p.typeId ?? null };
          for (const key of keys) add(key, k);
        }
      }
      return original ?? null;
    });
  }, [parsed, orders.data, config]);
  const prepared = parsed.map((p, i) => {
    const match = matches[i];
    if (!p.error && p.saleNumber && !match && orders.isSuccess) return { ...p, error: "N.º de venda não encontrado neste comercializador." };
    if (!p.error && config?.types.some((t) => t.id === p.typeId && t.archived) && match?.typeId !== p.typeId) return { ...p, error: "Tipo de venda arquivado: só pode ser mantido em vendas que já o tenham." };
    if (!p.error && p.service && config && !(match && (match.service === p.service || p.serviceAuto)) && !canUseSaleService(config, p.supplier, p.service)) return { ...p, error: "Este serviço não está disponível para esta empresa." };
    return p;
  });
  const matchOf = new Map(prepared.map((p, i) => [p.row, matches[i]]));

  const ok = prepared.filter((p) => !p.error);
  const updates = ok.filter((p) => matchOf.get(p.row)).length;
  const bad = prepared.filter((p) => p.error);
  const newClients = useMemo(() => {
    const known = new Set((clients.data ?? []).map((c) => c.nif));
    return new Set(ok.map((p) => String(p.details.nif ?? "")).filter((n) => n && !known.has(n))).size;
  }, [ok, clients.data]);

  const importSupplier = area?.supplier ?? defaultSupplier;
  const operatorImport = companyKind(config, importSupplier) === "operador";
  const importButtons = config ? telecomOptions(config, area?.supplier ?? undefined, true) : [];
  const mapped = new Set(mapping.filter(Boolean));
  const missing = REQUIRED.filter((k) => !mapped.has(k));
  const shown = view === "ok" ? ok : view === "erros" ? bad : prepared;

  async function onFile(f: File | undefined) {
    if (!f) return;
    setReading(true);
    setReadError(null);
    setResults(null);
    try {
      const s = await readWorkbook(f);
      if (!s.length) throw new Error("O ficheiro não tem dados (é preciso uma linha de cabeçalho com os nomes das colunas).");
      // Abre a folha com mais colunas reconhecidas.
      const best = s.map((x, i) => [autoMap(x.headers, config).filter(Boolean).length, i]).sort((a, b) => b[0] - a[0])[0][1];
      setSheets(s);
      setSheetIdx(best);
      setMapping(autoMap(s[best].headers, config));
      setFileName(f.name);
      setView("todas");
    } catch (e) {
      setReadError(e instanceof Error ? e.message : "Não foi possível ler o ficheiro.");
    } finally {
      setReading(false);
      if (input.current) input.current.value = "";
    }
  }

  function pickSheet(i: number) {
    setSheetIdx(i);
    setMapping(autoMap(sheets[i].headers, config));
  }

  function setColumn(i: number, key: string | null) {
    setMapping((m) => m.map((k, j) => (j === i ? key : key && k === key ? null : k)));
  }

  async function runImport() {
    setImportError(null);
    const rows = ok.map((p) => ({
      row: p.row,
      service: p.service ?? "LUZ",
      saleNumber: p.saleNumber, supplier: p.supplier, typeId: p.typeId,
      details: p.details,
      sellerId: p.seller?.id ?? 0,
      statusDate: p.statusDate,
      serviceAuto: p.serviceAuto,
      sellerDefault: p.sellerDefault,
      defaulted: p.defaulted,
    }));
    const all: Result[] = [];
    setProgress({ done: 0, total: rows.length });
    try {
      for (let i = 0; i < rows.length; i += CHUNK) {
        const res = await importer.mutateAsync({ rows: rows.slice(i, i + CHUNK), areaId: area?.id });
        all.push(...res);
        setProgress({ done: Math.min(i + CHUNK, rows.length), total: rows.length });
      }
    } catch (e) {
      setImportError(`A importação parou: ${errMsg(e)}. As linhas anteriores já foram importadas.`);
    }
    setResults(all);
    setProgress(null);
  }

  function reset() {
    setSheets([]);
    setMapping([]);
    setFileName("");
    setResults(null);
    setImportError(null);
  }

  if (me.data && (me.data.role !== "admin" || !me.data.permissions.vendas?.edit)) {
    return (
      <div>
        <PageHeader eyebrow="Vendas" title="Importar Excel" />
        <div className="card"><Empty title="Sem acesso" text="Só administradores com permissão para editar vendas podem importar." /></div>
      </div>
    );
  }

  const header = (
    <PageHeader eyebrow="Vendas" title="Importar Excel" subtitle={area?.supplier ?? undefined}>
      <Link href={backLink} className="btn"><ArrowLeft size={15} /> Voltar às vendas</Link>
      <button type="button" className="btn" disabled={!config} onClick={() => downloadTemplate(customSuppliers, { removed: removedSuppliers, renamed: renamedSuppliers }, config, area?.supplier ?? defaultSupplier)}><Download size={15} /> Descarregar modelo</button>
    </PageHeader>
  );

  if (results) {
    const done = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    return (
      <div>
        {header}
        <div className="mb-5 grid grid-cols-2 gap-4 xl:grid-cols-4">
          <Stat label="Vendas novas" value={done.filter((r) => !r.updated).length} accent="var(--volt)" sub="já aparecem em Vendas" />
          <Stat label="Vendas atualizadas" value={done.filter((r) => r.updated).length} accent="var(--amber)" sub="mesmo CPE / CUI" />
          <Stat label="Clientes novos" value={done.filter((r) => r.newClient).length} accent="var(--sky)" sub="já aparecem em Clientes" />
          <Stat label="Não importadas" value={failed.length + bad.length} accent="var(--danger)" sub="com erros" />
        </div>
        {importError && <div className="mb-4 rounded-[12px] border border-danger/30 bg-danger/5 px-4 py-3 text-[13px] text-danger">{importError}</div>}
        {failed.length > 0 && (
          <div className="card mb-4 overflow-hidden">
            <div className="border-b border-line px-5 py-3 text-[13px] font-semibold">Linhas recusadas na gravação</div>
            <table className="tbl">
              <thead><tr><th>Linha</th><th>Motivo</th></tr></thead>
              <tbody>{failed.map((r) => <tr key={r.row}><td className="num w-20">{r.row}</td><td className="text-danger">{r.error}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Link href={backLink} className="btn btn-primary">Ver vendas</Link>
          <Link href="/clientes" className="btn">Ver clientes</Link>
          <button type="button" className="btn" onClick={reset}>Importar outro ficheiro</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {header}

      <div className="card mb-5 p-5">
        <input ref={input} type="file" aria-label="Ficheiro Excel" accept=".xlsx,.xls,.xlsm,.csv,.ods" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            onFile(e.dataTransfer.files[0]);
          }}
          className="flex w-full flex-col items-center gap-2 rounded-[14px] border border-dashed border-line px-6 py-8 text-center transition hover:border-volt/50 hover:bg-volt/5"
        >
          {reading ? <Loader2 size={26} className="animate-spin text-volt" /> : fileName ? <FileSpreadsheet size={26} className="text-volt" /> : <Upload size={26} className="text-ink-3" />}
          <span className="text-[14px] font-medium">{fileName ? fileName : "Escolher ou arrastar o ficheiro Excel"}</span>
          <span className="text-[12px] text-ink-3">
            {fileName ? "Clique para escolher outro ficheiro" : "Cada linha é uma venda, com os dados do cliente na mesma linha · .xlsx, .xls ou .csv"}
          </span>
        </button>
        {readError && <p className="mt-3 text-[13px] text-danger">{readError}</p>}
        {!sheet && (
          <p className="mt-3 text-[12.5px] text-ink-3">
            Pode usar o seu próprio Excel (a app tenta reconhecer as colunas e pode acertá-las a seguir) ou descarregar o modelo, com as colunas e os valores aceites.
            Dentro do mesmo comercializador, se já existir uma venda com o mesmo CPE ou CUI, essa venda é atualizada em vez de se criar outra, a não ser que o número de contrato seja diferente.
          </p>
        )}
      </div>

      {sheet && (
        <>
          <div className="card mb-5 p-5">
            <div className="mb-4 flex flex-wrap items-end gap-4">
              <div>
                <h3 className="text-[15px] font-semibold">1. Colunas</h3>
                <p className="text-[12.5px] text-ink-3">Confirme a que campo corresponde cada coluna do Excel. As colunas sem campo não são importadas.</p>
              </div>
              {sheets.length > 1 && (
                <Field label="Folha" className="ml-auto w-48">
                  <select aria-label="Folha do Excel" className="input" value={sheetIdx} onChange={(e) => pickSheet(Number(e.target.value))}>
                    {sheets.map((s, i) => <option key={s.name} value={i}>{s.name} ({s.rows.length})</option>)}
                  </select>
                </Field>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {sheet.headers.map((h, i) => {
                const first = sheet.rows.find((r) => cell(r[i]).trim())?.[i];
                const iso = mapping[i] === "signatureDate" || mapping[i] === "statusDate" ? toIsoDate(first) : null;
                const sample = iso && iso !== "inválida" ? fmtDate(iso) : first;
                return (
                  <div key={`${h}-${i}`} className={`rounded-[12px] border px-3 py-2.5 ${mapping[i] ? "border-volt/30 bg-volt/5" : "border-line"}`}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[13px] font-medium" title={h}>{h}</span>
                      <span className="truncate text-[11px] text-ink-3" title={cell(sample)}>{cell(sample) || "vazia"}</span>
                    </div>
                    <select aria-label={`Campo da coluna ${h}`} className="input mt-1.5 h-9 text-[12.5px]" value={mapping[i] ?? ""} onChange={(e) => setColumn(i, e.target.value || null)}>
                      <option value="">— Não importar —</option>
                      {targets(customSuppliers, { removed: removedSuppliers, renamed: renamedSuppliers }, config).map((t) => <option key={t.key} value={t.key}>{t.label}{REQUIRED.includes(t.key) ? " *" : ""}</option>)}
                    </select>
                  </div>
                );
              })}
            </div>
            {missing.length > 0 && (
              <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-amber">
                <AlertTriangle size={14} /> Falta indicar a coluna de: {missing.map(labelOf).join(", ")}.
              </p>
            )}

            <div className="mt-5 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <Field label="Empresa quando a célula está vazia">{area?.supplier ? <input className="input" readOnly value={area.supplier} /> : <select className="input" value={defaultSupplier} onChange={(e) => { setDefaultSupplier(e.target.value); setDefaultService("auto"); }}>{config?.suppliers.map((s) => <option key={s}>{s}</option>)}</select>}</Field>
              <Field label="Tipo de venda quando a célula está vazia"><select className="input" value={defaultTypeId} onChange={(e) => setDefaultTypeId(e.target.value)}><option value="">Manter o atual / sem classificação</option>{config?.types.filter((t) => !t.archived).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>
              <Field label={mapped.has("service") ? "Serviço quando a célula está vazia" : "Serviço das vendas"}>
                <select aria-label="Serviço por defeito" className="input" value={defaultService} onChange={(e) => setDefaultService(e.target.value)}>
                  <option value="auto">{operatorImport ? "Usar o serviço indicado no ficheiro" : "Detetar pelo CPE / CUI (CPE = LUZ, CUI = GÁS, os dois = DUAL)"}</option>
                  {!operatorImport && SERVICE_LABELS.map((s) => <option key={s} value={s}>{s}</option>)}
                  {importButtons.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </Field>
              <Field label={mapped.has("seller") ? "Vendedor quando a célula está vazia" : "Vendedor das vendas"}>
                <select aria-label="Vendedor por defeito" className="input" value={defaultSellerId ?? ""} onChange={(e) => setDefaultSellerId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">— Escolher —</option>
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.status === "inativo" ? " (inativo)" : ""}</option>)}
                </select>
              </Field>
            </div>
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-3">
            <h3 className="text-[15px] font-semibold">2. Pré-visualização</h3>
            <Tabs value={view} onChange={setView} items={[
              { key: "todas", label: "Todas", count: prepared.length },
              { key: "ok", label: "Prontas", count: ok.length },
              { key: "erros", label: "Com erros", count: bad.length },
            ]} />
            <span className="ml-auto text-[12.5px] text-ink-3">
              {ok.length - updates} nova{ok.length - updates === 1 ? "" : "s"} · {updates} atualizada{updates === 1 ? "" : "s"} · {newClients} cliente{newClients === 1 ? "" : "s"} novo{newClients === 1 ? "" : "s"}
            </span>
          </div>

          <div className="card mb-5 overflow-hidden">
            {!shown.length ? (
              <Empty title={view === "erros" ? "Sem erros" : "Sem linhas"} text={view === "erros" ? "Todas as linhas estão prontas a importar." : "Nenhuma linha para mostrar."} />
            ) : (
              <div className="max-h-[520px] overflow-auto">
                <table className="tbl">
                  <thead className="sticky top-0 z-10 bg-surface">
                    <tr><th>Linha</th><th>Situação</th><th>Cliente</th><th>Comercializador / Serviço</th><th>Tipo de venda</th><th>Vendedor</th><th>Data</th><th>Estado</th><th>CPE / CUI</th></tr>
                  </thead>
                  <tbody>
                    {shown.slice(0, 500).map((p) => {
                      const m = matchOf.get(p.row);
                      const service = m && p.serviceAuto && m.service ? m.service : p.service;
                      return (
                      <tr key={p.row}>
                        <td className="num w-14 text-[12px] text-ink-3">{p.row}</td>
                        <td className="min-w-[200px] text-[12px]">
                          {p.error ? (
                            <span className="flex items-start gap-1.5 text-danger"><XCircle size={14} className="mt-px shrink-0" /> {p.error}</span>
                          ) : (
                            <span className="flex items-start gap-1.5 text-volt">
                              <CheckCircle2 size={14} className="mt-px shrink-0" />
                              {!m ? "Venda nova" : m.number ? `Atualiza ${m.number}` : `Atualiza a venda da linha ${m.line}`}
                            </span>
                          )}
                          {p.warning && <span className="mt-0.5 block text-[11px] text-amber">{p.warning}</span>}
                          {!p.error && !m && !p.details.signatureDate && <span className="mt-0.5 block text-[11px] text-amber">Sem data de assinatura: fica com a data de hoje.</span>}
                        </td>
                        <td><div className="font-medium">{cell(p.details.name) || "—"}</div><div className="num text-[11px] text-ink-3">{cell(p.details.nif)}</div></td>
                        <td className="text-[12.5px]">{p.supplier} · {serviceLabel(config, service) ?? "—"}</td>
                        <td className="text-[12.5px]">{config?.types.find((t) => t.id === (p.typeId ?? m?.typeId))?.label ?? "—"}</td>
                        <td className="text-[12.5px] text-ink-2">{m && p.sellerDefault ? "mantém o atual" : (p.seller?.name ?? p.sellerRaw) || "—"}</td>
                        <td className="num whitespace-nowrap text-[12.5px]">{typeof p.details.signatureDate === "string" && p.details.signatureDate !== "inválida" ? fmtDate(p.details.signatureDate) : m ? "mantém" : "hoje"}</td>
                        <td className="text-[12.5px]">{cell(p.details.saleStatus)}{p.statusDate && p.statusDate !== "inválida" && <div className="num text-[11px] text-ink-3">desde {fmtDate(p.statusDate)}</div>}</td>
                        <td className="num text-[11.5px] text-ink-2">{[p.details.cpe, p.details.cui].filter(Boolean).map(cell).join(" · ") || "—"}</td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
                {shown.length > 500 && <p className="px-5 py-3 text-[12px] text-ink-3">A mostrar as primeiras 500 linhas de {shown.length}.</p>}
              </div>
            )}
          </div>

          <div className="card flex flex-wrap items-center gap-4 p-5">
            <div className="min-w-[240px] flex-1 text-[13px]">
              {progress ? (
                <>
                  <div className="mb-2">A importar… {progress.done} de {progress.total}</div>
                  <Progress value={progress.total ? progress.done / progress.total : 0} />
                </>
              ) : (
                <span className="text-ink-2">
                  Vão ser criadas <strong className="text-ink">{ok.length - updates}</strong> vendas novas, atualizadas <strong className="text-ink">{updates}</strong> vendas já existentes (por n.º CRM ou pelo mesmo comercializador e CPE/CUI) e criados <strong className="text-ink">{newClients}</strong> clientes novos.
                  {bad.length > 0 && <> As <strong className="text-danger">{bad.length}</strong> linhas com erros ficam de fora (corrija o Excel e volte a carregá-lo só com essas).</>}
                </span>
              )}
            </div>
            <button type="button" className="btn btn-primary" disabled={!ok.length || !!progress} onClick={runImport}>
              {progress ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} Importar {ok.length} venda{ok.length === 1 ? "" : "s"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
