import { useRef, useState } from "react";
import { Download, FileText, Loader2, Paperclip } from "lucide-react";
import { EMPLOYEE_DOCUMENT_ACCEPT, employeeDocumentProblem } from "../../api/shared/employee-documents";
import { client } from "../lib/api";
import { errMsg, fmtDate } from "../lib/format";
import { useEmployeeDocuments, useUploadEmployeeDocument } from "../queries/employee-documents";
import { Empty } from "./ui/kit";

const numberFormat = new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 1 });
function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${numberFormat.format(bytes / 1024)} KB`;
  return `${numberFormat.format(bytes / 1024 ** 2)} MB`;
}

export function EmployeeDocuments({ employeeId }: { employeeId: number }) {
  const documents = useEmployeeDocuments(employeeId);
  const upload = useUploadEmployeeDocument(employeeId);
  const picker = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  async function attach(file: File) {
    const problem = employeeDocumentProblem(file);
    setError(problem);
    if (problem) return;
    try {
      await upload.mutateAsync({ employeeId, file });
    } catch (err) {
      setError(errMsg(err));
    }
  }

  async function download(id: string, name: string) {
    setError(null);
    setDownloading(id);
    try {
      const file = await client.employeeDocuments.download({ employeeId, id });
      const url = URL.createObjectURL(file);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setDownloading(null);
    }
  }

  return (
    <section aria-label="Documentos do funcionário" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[13px] font-medium">Anexos da ficha</p>
          <p className="text-[12px] text-ink-3">PDF, DOCX, XLSX, JPG ou PNG · Até 6 MB por ficheiro</p>
        </div>
        <button type="button" className="btn btn-primary" disabled={upload.isPending || !documents.isSuccess} onClick={() => picker.current?.click()}>
          {upload.isPending ? <Loader2 size={15} className="animate-spin" /> : <Paperclip size={15} />}
          {upload.isPending ? "A anexar…" : "Anexar documento"}
        </button>
        <input ref={picker} type="file" hidden accept={EMPLOYEE_DOCUMENT_ACCEPT} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void attach(file);
        }} />
      </div>
      {error && <p role="alert" className="text-[13px] text-rose">{error}</p>}
      {documents.isPending ? (
        <div role="status" aria-label="A carregar documentos" className="skeleton h-20 rounded-[12px]" />
      ) : documents.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-[13px] text-rose">
          {errMsg(documents.error)}
          <button type="button" className="btn" disabled={documents.isFetching} onClick={() => void documents.refetch()}>Tentar novamente</button>
        </div>
      ) : !documents.data.length ? (
        <Empty title="Sem documentos" text="Os documentos anexados a este funcionário aparecem aqui." />
      ) : (
        <ul className="divide-y divide-line rounded-[12px] border border-line">
          {documents.data.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 px-3 py-2.5">
              <FileText size={17} className="shrink-0 text-ink-3" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium" title={doc.name}>{doc.name}</p>
                <p className="text-[12px] text-ink-3">{fmtDate(doc.createdAt)} · {formatSize(doc.size)}</p>
              </div>
              <button type="button" className="btn-icon" aria-label={`Descarregar ${doc.name}`} title="Descarregar" disabled={downloading !== null} onClick={() => void download(doc.id, doc.name)}>
                {downloading === doc.id ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
