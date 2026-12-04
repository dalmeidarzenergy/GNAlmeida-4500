import { z } from "zod";

export const MAX_ATTACHMENTS = 3;
export const MAX_FILE_BYTES = 6 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const MAX_UPLOAD_BODY = MAX_TOTAL_BYTES + 128 * 1024; // envelope RPC/multipart
export const FILE_TYPES = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  docx: "word", xlsx: "excel", csv: "text", txt: "text",
} as const;
export const ATTACH_ACCEPT = Object.keys(FILE_TYPES).map((ext) => `.${ext}`).join(",");
export function attachmentKind(name: string) {
  const ext = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? "";
  return Object.hasOwn(FILE_TYPES, ext) ? FILE_TYPES[ext as keyof typeof FILE_TYPES] : null;
}
export function attachmentProblem(files: readonly File[]) {
  if (files.length > MAX_ATTACHMENTS) return "Pode anexar até 3 ficheiros por mensagem.";
  if (files.some((file) => !attachmentKind(file.name))) return "Formato não suportado. Use PDF, DOCX, XLSX, CSV, TXT, PNG, JPG ou WebP.";
  if (files.some((file) => file.size === 0)) return "Não pode anexar um ficheiro vazio.";
  if (files.some((file) => file.name.length > 255)) return "O nome do ficheiro é demasiado longo.";
  if (files.some((file) => file.size > MAX_FILE_BYTES)) return "O limite é de 6 MB por ficheiro.";
  if (files.reduce((size, file) => size + file.size, 0) > MAX_TOTAL_BYTES) return "O limite total é de 8 MB por mensagem.";
  return null;
}

/** Só o texto escrito nesta mensagem, nunca texto extraído do documento. */
export function requestsInvoiceDraft(text: string) {
  const s = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const action = String.raw`(?:pre[en]{1,3}ch\w*|simula(?:r|res)?|introduz\w*|mete|coloca\w*|completa\w*|usa|usar)`;
  return /\bsimulador\b/.test(s) && /\b(?:faturas?|faturacao|pdf|anexo|ficheiro|documento|imagem)\b/.test(s)
    && new RegExp(String.raw`\b${action}\b`).test(s)
    && !new RegExp(String.raw`\b(?:nao|nunca|sem|como|onde)\b[^.!?;]{0,36}\b${action}\b`).test(s);
}

const kwh = z.number().min(0).max(1_000_000).nullable();
const euro = z.number().min(0).max(1_000_000).nullable();
const unit = z.number().min(0).max(50).nullable();
export const invoiceDraftSchema = z.object({
  service: z.enum(["luz", "gas", "dual"]),
  segment: z.enum(["residencial", "negocios", "condominios"]).nullable(),
  days: z.number().int().min(1).max(366).nullable(),
  kwh, net: euro, gasKwh: kwh, gasNet: euro,
  power: z.number().positive().max(1000).nullable(),
  tariff: z.enum(["s", "b", "t"]).nullable(),
  offPeakKwh: kwh, outsideOffPeakKwh: kwh, peakKwh: kwh, midKwh: kwh,
  gasTier: z.number().int().min(1).max(4).nullable(),
  fixedRate: unit, energyRate: unit, offPeakRate: unit, outsideOffPeakRate: unit, peakRate: unit, midRate: unit,
  gasFixedRate: unit, gasEnergyRate: unit,
  socialTariff: z.boolean().nullable(),
}).strict();
export type InvoiceDraft = z.infer<typeof invoiceDraftSchema>;
