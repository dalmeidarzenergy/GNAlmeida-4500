import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocation } from "wouter";
import { ArrowUp, Bot, ClipboardCopy, LoaderCircle, Paperclip, RotateCcw, Sparkles, X } from "lucide-react";
import { DASHBOARD_LINKS, dashboardFields, type DashboardAppearance } from "../../api/shared/crm-assistant";
import { ATTACH_ACCEPT, attachmentProblem, requestsInvoiceDraft, type InvoiceDraft } from "../../api/shared/crm-assistant-files";
import { authClient } from "../lib/auth";
import { clearInvoiceDraft, stageInvoiceDraft } from "../lib/invoice-draft";
import { useMe } from "../queries/me";
import { analyzeCrmFiles, useCrmAppearance, useCrmChat, useDashboardChanges } from "../queries/crm-assistant";

type Reply = NonNullable<ReturnType<typeof useCrmChat>["data"]>;
type Message = { id: number; role: "user" | "assistant"; content: string; draft?: Reply["draft"]; technical?: Reply["technical"]; files?: string[]; fromAttachment?: boolean; invoice?: InvoiceDraft | null };
const prompts = ["Como registo uma venda?", "Quantas vendas tenho este mês?", "Quantos clientes posso consultar?"];
const invoicePrompt = "Lê esta fatura e preenche o simulador.";

export function CrmAssistant() {
  const { data: session } = authClient.useSession();
  const [path] = useLocation();
  const me = useMe(Boolean(session));
  const account = session?.user.id;
  if (!account || !me.data || path === "/entrar") return null;
  return <AssistantChat key={account} account={account} admin={me.data.role === "admin"} canSimulate={Boolean(me.data.permissions["simulador-iberdrola"]?.view)} path={path} />;
}

function showValue(key: keyof DashboardAppearance, v: DashboardAppearance[keyof DashboardAppearance]) {
  return Array.isArray(v) ? v.map((id) => DASHBOARD_LINKS[id].label).join(", ") || "Sem atalhos" : v ?? (key === "title" ? "Saudação predefinida" : "Sem texto");
}

function AssistantChat({ admin, path, account, canSimulate }: { admin: boolean; path: string; account: string; canSimulate: boolean }) {
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [confirmUndo, setConfirmUndo] = useState(false);
  const seq = useRef(0);
  const composer = useRef<HTMLTextAreaElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const chat = useCrmChat();
  const appearance = useCrmAppearance();
  const { apply, undo } = useDashboardChanges();
  const canChat = appearance.data?.enabled;
  const waiting = apply.isPending || undo.isPending;
  const add = (message: Omit<Message, "id">) => ({ id: ++seq.current, ...message });

  useEffect(() => { if (open) composer.current?.focus(); }, [open]);
  useEffect(() => { if (open && feed.current) feed.current.scrollTop = feed.current.scrollHeight; }, [open, messages, sending, error]);
  useEffect(() => () => { request.current?.abort(); clearInvoiceDraft(account); }, [account]);

  function close() {
    setOpen(false);
    launcher.current?.focus();
  }

  function openInvoice(invoice: InvoiceDraft) {
    if (!canSimulate) return;
    const id = stageInvoiceDraft(account, invoice);
    close();
    navigate(`/simulador-res-neg?fatura=${id}`);
  }

  function addFiles(selected: FileList | null) {
    if (!selected?.length || request.current) return;
    const picked = [...files, ...Array.from(selected)];
    const issue = attachmentProblem(picked);
    setError(issue ?? "");
    if (!issue) setFiles(picked);
  }

  async function send(event?: FormEvent, suggested?: string) {
    event?.preventDefault();
    const text = (suggested ?? input).trim();
    if ((!text && !files.length) || !canChat || request.current) return;
    if (!files.length && requestsInvoiceDraft(text)) { setError("Anexe a fatura nesta mensagem para preencher o simulador."); return; }
    const withFiles = files.length > 0;
    const pending = [...messages, add({ role: "user", content: text || "Analisa os ficheiros anexados.", fromAttachment: withFiles, files: files.map((file) => file.name) })].slice(-50);
    const controller = new AbortController();
    request.current = controller;
    setSending(true);
    setError(""); setFeedback(""); setInput(""); setMessages(pending);
    try {
      if (withFiles) {
        const reply = await analyzeCrmFiles({ question: text, files }, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setFiles([]);
        setMessages([...pending, add({ role: "assistant", content: reply.reply, fromAttachment: true, invoice: reply.invoice })]);
        // If a simulation is already open, don't replace its unsaved fields without a click.
        if (reply.invoice && window.location.pathname !== "/simulador-res-neg") openInvoice(reply.invoice);
      } else {
        // Attachment-derived text never enters the chat that can call CRM tools.
        const reply = await chat.mutateAsync({ page: /^\/[a-z0-9/-]{0,99}$/.test(path) ? path : "/", messages: pending.filter((item) => !item.fromAttachment).slice(-12).map(({ role, content }) => ({ role, content })) });
        if (!controller.signal.aborted) setMessages([...pending, add({ role: "assistant", content: reply.reply, draft: reply.draft, technical: reply.technical })]);
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : "Não foi possível enviar a mensagem.");
      setInput((value) => value || text);
      setMessages(messages);
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  async function confirmDraft(draft: NonNullable<Reply["draft"]>) {
    try {
      const { before: _before, ...approval } = draft;
      await apply.mutateAsync(approval);
      setFeedback("Alteração aplicada ao Painel.");
    } catch (e) { setFeedback(e instanceof Error ? e.message : "Não foi possível aplicar."); }
  }

  async function revert() {
    if (!appearance.data?.canUndo) return;
    try {
      await undo.mutateAsync({ revision: appearance.data.revision });
      setFeedback("Última alteração desfeita.");
      setConfirmUndo(false);
    } catch (e) { setFeedback(e instanceof Error ? e.message : "Não foi possível desfazer."); }
  }

  async function copyProposal(value: NonNullable<Reply["technical"]>) {
    try {
      await navigator.clipboard.writeText(`${value.title}\n\n${value.description}\n\nCritérios de aceitação\n${value.checks.map((item) => `- ${item}`).join("\n")}`);
      setFeedback("Proposta copiada.");
    } catch { setFeedback("Não foi possível copiar automaticamente. Pode selecionar e copiar o texto da proposta."); }
  }

  return <div className="fixed z-[65]" style={{ bottom: "calc(1.6rem + env(safe-area-inset-bottom, 0px))", right: "max(0.75rem, env(safe-area-inset-right, 0px))" }}>
    {open && <section id="crm-assistant-chat" role="dialog" aria-label="Assistente do CRM" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }} className="absolute bottom-14 right-0 flex h-[min(42rem,calc(100dvh-6rem))] w-[min(27rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[18px] border border-line bg-surface text-ink shadow-2xl">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-volt/10 text-volt"><Sparkles size={18} /></span>
        <div className="min-w-0 flex-1"><h2 className="truncate text-sm font-semibold">Assistente do CRM</h2><p className="text-xs text-ink-3">{admin ? "Apoio · Gestão do Painel" : "Apoio · Só leitura"}</p></div>
        <button type="button" className="btn-icon shrink-0" title="Fechar chat" aria-label="Fechar chat" onClick={close}><X size={18} /></button>
      </header>
      <div ref={feed} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3.5" aria-live="polite" aria-label="Conversa">
        {!messages.length && <div className="space-y-3">
          <div className="rounded-xl bg-surface-2 p-3 text-sm leading-relaxed"><strong>Como posso ajudar?</strong><p className="mt-1 text-ink-2">Explico onde clicar e respondo sobre vendas e clientes dentro do seu acesso.{admin ? " Também posso preparar alterações ao Painel ou propostas técnicas." : " Não altero registos nem configurações."}</p></div>
          <div className="flex flex-wrap gap-1.5">{prompts.map((item) => <button key={item} className="rounded-full border border-line px-2.5 py-1.5 text-xs hover:border-volt/50 disabled:opacity-50" type="button" disabled={!canChat || sending || files.length > 0} onClick={() => void send(undefined, item)}>{item}</button>)}</div>
        </div>}
        {messages.map((message) => <div key={message.id} className="space-y-2">
          <div className={`whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-sm leading-relaxed ${message.role === "user" ? "ml-5 bg-volt/10" : "mr-5 bg-surface-2"}`}>
            <div className="mb-0.5 text-[11px] font-semibold text-ink-3">{message.role === "user" ? "Você" : "Assistente"}</div>{message.content}
            {!!message.files?.length && <ul aria-label="Ficheiros enviados" className="mt-1 text-xs text-ink-2">{message.files.map((file, i) => <li key={i} className="flex items-center gap-1.5"><Paperclip size={12} className="shrink-0" /><span className="min-w-0 break-all">{file}</span></li>)}</ul>}
          </div>
          {canSimulate && message.invoice && <button type="button" className="btn btn-ghost !min-h-8 !px-3 !py-1 text-xs" onClick={() => openInvoice(message.invoice!)}>Abrir rascunho no simulador</button>}
          {admin && message.draft && <div className="space-y-2 rounded-xl border border-volt/30 px-3 py-2.5 text-sm">
            <div className="font-semibold">Pré-visualização · Painel</div>
            <dl className="space-y-1.5">{(Object.keys(dashboardFields) as (keyof DashboardAppearance)[]).filter((key) => JSON.stringify(message.draft!.after[key]) !== JSON.stringify(message.draft!.before[key])).map((key) => <div key={key}>
              <dt className="text-xs font-medium text-ink-3">{dashboardFields[key]}</dt><dd className="break-words"><del className="text-ink-3">{showValue(key, message.draft!.before[key])}</del><span aria-hidden="true"> → </span><strong>{showValue(key, message.draft!.after[key])}</strong></dd>
            </div>)}</dl>
            <p className="text-xs text-ink-3">Aplica-se ao painel principal de todos os utilizadores. Os atalhos respeitam as permissões.</p>
            <button type="button" className="btn btn-primary !min-h-8 !px-3 !py-1.5 text-xs disabled:opacity-45" disabled={waiting || appearance.data?.revision !== message.draft.revision} onClick={() => void confirmDraft(message.draft!)}>{apply.isPending && <LoaderCircle size={13} className="animate-spin" />}Confirmar e aplicar</button>
          </div>}
          {admin && message.technical && <div className="space-y-2 rounded-xl border border-line p-3 text-sm">
            <p className="text-xs font-medium text-ink-3">Proposta técnica · Não publicada</p><p className="break-words font-semibold">{message.technical.title}</p><p className="whitespace-pre-wrap break-words">{message.technical.description}</p>
            <div className="text-xs font-semibold">Critérios de aceitação</div><ul className="list-disc space-y-1 pl-4 text-xs">{message.technical.checks.map((item, index) => <li className="break-words" key={index}>{item}</li>)}</ul>
            <button type="button" className="btn btn-ghost !min-h-8 !px-3 !py-1 text-xs" onClick={() => void copyProposal(message.technical!)}><ClipboardCopy size={13} /> Copiar proposta</button>
          </div>}
        </div>)}
        {sending && <p className="flex items-center gap-2 text-xs text-ink-3"><LoaderCircle size={15} className="animate-spin" /> {files.length ? "A analisar ficheiros…" : "A preparar resposta…"}</p>}
        {error && <p role="alert" className="break-words text-xs text-danger">{error}</p>}
      </div>
      <form onSubmit={(e) => void send(e)} className="space-y-2 border-t border-line px-4 py-3">
        {admin && appearance.data?.canUndo && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {confirmUndo ? <><span>Repor a versão anterior?</span><button type="button" className="font-semibold text-volt disabled:opacity-50" disabled={waiting} onClick={() => void revert()}>{undo.isPending ? "A repor…" : "Sim, desfazer"}</button><button type="button" disabled={waiting} className="text-ink-3" onClick={() => setConfirmUndo(false)}>Cancelar</button></> : <button type="button" className="inline-flex items-center gap-1 text-volt" onClick={() => { setConfirmUndo(true); setFeedback(""); }}><RotateCcw size={13} /> Desfazer última alteração</button>}
        </div>}
        {feedback && <p role="status" className="text-xs text-ink-2">{feedback}</p>}
        {!canChat && <p role="status" className="text-xs text-ink-3">{appearance.isLoading ? "A ligar ao assistente…" : appearance.isError ? "Não foi possível carregar o assistente." : "O serviço de IA ainda não está configurado."}</p>}
        {!!files.length && <>
          <ul aria-label="Ficheiros a enviar" className="flex max-h-24 flex-wrap gap-1.5 overflow-auto">
            {files.map((file, i) => <li key={i} className="flex max-w-full items-center gap-1 rounded-lg border border-line bg-surface-2 pl-2 text-xs"><span title={file.name} className="min-w-0 truncate">{file.name}</span><button type="button" aria-label={`Remover ${file.name}`} className="grid h-7 w-7 shrink-0 place-items-center text-ink-3 hover:text-ink disabled:opacity-50" disabled={sending} onClick={() => { setFiles(files.filter((_, index) => index !== i)); setError(""); }}><X size={14} /></button></li>)}
          </ul>
          {canSimulate && files.length === 1 && !input && !sending && <button type="button" className="text-left text-xs font-medium text-volt" onClick={() => { setInput(invoicePrompt); composer.current?.focus(); }}>Preencher simulador com esta fatura</button>}
          <p className="text-[11px] leading-tight text-ink-3">Os anexos são enviados ao serviço de IA apenas nesta mensagem. O CRM não guarda os ficheiros.</p>
        </>}
        <div className="flex items-end gap-2">
          <input ref={picker} type="file" multiple accept={ATTACH_ACCEPT} hidden onChange={(e) => { addFiles(e.currentTarget.files); e.currentTarget.value = ""; }} />
          <button type="button" aria-label="Anexar ficheiros" title="PDF, DOCX, XLSX, CSV, TXT, PNG, JPG e WebP · até 3 ficheiros, 6 MB cada, 8 MB no total" className="btn btn-ghost !h-10 !w-10 shrink-0 !px-0 justify-center disabled:opacity-45" disabled={!canChat || sending} onClick={() => picker.current?.click()}><Paperclip size={18} /></button>
          <textarea ref={composer} aria-label="Mensagem para o assistente" value={input} onChange={(e) => setInput(e.target.value)} rows={2} maxLength={1800} disabled={!canChat || sending} placeholder="Escreva a sua pergunta…" className="input min-w-0 flex-1 resize-none !text-base sm:!text-sm" onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
          <button type="submit" aria-label="Enviar mensagem" className="btn btn-primary !h-10 !w-10 !px-0 justify-center disabled:opacity-45" disabled={(!input.trim() && !files.length) || !canChat || sending}>{sending ? <LoaderCircle size={17} className="animate-spin" /> : <ArrowUp size={18} />}</button>
        </div>
        <p className="text-[11px] leading-tight text-ink-3">A IA pode enganar-se. Não inclua dados pessoais ou credenciais.</p>
      </form>
    </section>}
    <button ref={launcher} type="button" className="btn btn-primary !h-11 gap-2 rounded-full shadow-lg" aria-label={open ? "Fechar assistente de IA" : "Abrir assistente de IA"} aria-expanded={open} aria-controls={open ? "crm-assistant-chat" : undefined} onClick={() => open ? close() : setOpen(true)}>{open ? <X size={19} /> : <Bot size={19} />}<span className="hidden sm:inline">Assistente IA</span></button>
  </div>;
}
