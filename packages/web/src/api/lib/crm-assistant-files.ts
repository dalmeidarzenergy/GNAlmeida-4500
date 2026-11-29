import { Buffer } from "node:buffer";
import { zipSync } from "fflate";
import { SaxesParser } from "saxes";
import * as xlsx from "xlsx";
import yauzl from "yauzl";
import sharp from "sharp";
import { ORPCError } from "@orpc/server";
import type { FilePart, ImagePart, TextPart } from "ai";
import { attachmentKind, attachmentProblem } from "../shared/crm-assistant-files";
import { maskIdentifiers } from "../shared/crm-assistant";

const MAX_TEXT = 16_000;
const MAX_EXPANDED = 16 * 1024 * 1024;
const MAX_PIXELS = 32_000_000;
type AttachmentPart = TextPart | ImagePart | FilePart;

/** No paths are extracted; reject over-budget archives before decompressing entry data. */
function readOffice(data: Buffer, kind: "word" | "excel"): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(data, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) return reject(error);
      const parts: Record<string, Uint8Array> = Object.create(null);
      let expanded = 0;
      const fail = (reason: unknown) => { zip.close(); reject(reason); };
      zip.on("error", fail);
      zip.on("end", () => resolve(parts));
      if (zip.entryCount > 500) return fail(new Error("too many entries"));
      zip.on("entry", (entry: yauzl.Entry) => {
        const name = entry.fileName;
        expanded += entry.uncompressedSize;
        if (expanded > MAX_EXPANDED) return fail(new Error("archive too large"));
        const needed = kind === "word" ? name === "word/document.xml" : /^(?:xl\/(?:worksheets\/[\w.-]+\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|(?:sharedStrings|styles|metadata|people)\.xml|persons\/[\w.-]+\.xml)|\[Content_Types\]\.xml|_rels\/\.rels)$/.test(name);
        if (!needed) return zip.readEntry();
        if (Object.hasOwn(parts, name)) return fail(new Error("duplicate entry"));
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) return fail(err);
          const chunks: Buffer[] = [];
          let size = 0;
          stream.on("error", fail);
          stream.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > entry.uncompressedSize || size > MAX_EXPANDED) { stream.destroy(new Error("entry too large")); return; }
            chunks.push(chunk);
          });
          stream.on("end", () => { parts[name] = Buffer.concat(chunks, size); zip.readEntry(); });
        });
      });
      zip.readEntry();
    });
  });
}

function decodeText(data: Uint8Array) {
  const encoding = data[0] === 255 && data[1] === 254 ? "utf-16le" : data[0] === 254 && data[1] === 255 ? "utf-16be" : "utf-8";
  let s: string;
  try { s = new TextDecoder(encoding, { fatal: true }).decode(data); }
  catch { if (encoding !== "utf-8") throw new Error("invalid text"); s = new TextDecoder("windows-1252").decode(data); }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s)) throw new Error("not text");
  return s;
}

function wordText(data: Uint8Array) {
  let text = "", inText = false;
  const parser = new SaxesParser({ xmlns: true });
  const wordNs = new Set(["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"]);
  const add = (value: string) => { if (text.length <= MAX_TEXT) text += value.slice(0, MAX_TEXT + 1 - text.length); };
  parser.on("doctype", () => { throw new Error("doctype not allowed"); });
  parser.on("opentag", (tag) => { if (wordNs.has(tag.uri)) { inText = tag.local === "t"; if (tag.local === "tab" || tag.local === "br") add(tag.local === "tab" ? "\t" : "\n"); } });
  parser.on("text", (value) => { if (inText) add(value); });
  parser.on("closetag", (tag) => { if (wordNs.has(tag.uri)) { if (tag.local === "t") inText = false; if (tag.local === "p") add("\n"); } });
  parser.write(decodeText(data)).close();
  return text;
}

function sheetText(parts: Record<string, Uint8Array>) {
  if (!parts["xl/workbook.xml"]) throw new Error("not a workbook");
  const book = xlsx.read(zipSync(parts, { level: 0 }), { type: "array", sheetRows: 251, cellFormula: false, cellHTML: false, sheets: [0, 1, 2, 3, 4, 5, 6, 7] });
  let clipped = book.SheetNames.length > 8;
  let text = "";
  for (const name of book.SheetNames.slice(0, 8)) {
    const sheet = book.Sheets[name];
    if (!sheet) continue;
    const rows = new Map<number, string[]>();
    for (const cell in sheet) {
      if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(cell)) continue;
      const { r, c } = xlsx.utils.decode_cell(cell);
      if (r >= 250 || c >= 60) { clipped = true; continue; }
      const value = sheet[cell]?.w ?? sheet[cell]?.v;
      if (value == null) continue;
      const row = rows.get(r) ?? [];
      const s = String(value);
      if (s.length > 400) clipped = true;
      row[c] = s.slice(0, 400);
      rows.set(r, row);
    }
    if (!rows.size) continue;
    text += `\nFolha: ${name}\n`;
    for (const [, row] of [...rows].sort(([a], [b]) => a - b)) {
      text += row.join("\t") + "\n";
      if (text.length > MAX_TEXT) return text.slice(0, MAX_TEXT + 1);
    }
  }
  return text && clipped ? text + "[Folhas, linhas, colunas ou células omitidas por limite de leitura.]" : text;
}

export async function prepareAttachments(files: readonly File[]): Promise<AttachmentPart[]> {
  const problem = attachmentProblem(files);
  if (problem) throw new ORPCError("BAD_REQUEST", { message: problem });
  const parts: AttachmentPart[] = [];
  for (const [index, file] of files.entries()) {
    const kind = attachmentKind(file.name);
    try {
      const bytes = Buffer.from(await file.arrayBuffer());
      if (kind === "application/pdf") {
        if (!/^%PDF-[12]\.\d/.test(bytes.subarray(0, 8).toString("ascii")) || !bytes.subarray(-2048).includes("%%EOF")) throw new Error("not a PDF");
        parts.push({ type: "file", data: bytes, mediaType: kind, filename: `anexo-${index + 1}.pdf` });
      } else if (kind?.startsWith("image/")) {
        const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, failOn: "error" });
        const meta = await image.metadata();
        if (`image/${meta.format}` !== kind || (meta.pages ?? 1) !== 1) throw new Error("invalid image");
        // Strip EXIF/location data; bound dimensions and strip payloads appended to an image.
        const clean = await image.rotate().resize({ width: 2200, height: 2200, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
        parts.push({ type: "image", image: clean, mediaType: "image/jpeg" });
      } else {
        let text: string;
        if (kind === "word") {
          const doc = (await readOffice(bytes, kind))["word/document.xml"];
          if (!doc) throw new Error("not a Word document");
          text = wordText(doc);
        } else if (kind === "excel") text = sheetText(await readOffice(bytes, kind));
        else text = decodeText(bytes);
        text = text.trim();
        if (!text) throw new ORPCError("BAD_REQUEST", { message: `Não encontrei texto legível no anexo ${index + 1}.` });
        const clipped = text.length > MAX_TEXT;
        parts.push({ type: "text", text: `Início dos dados do anexo ${index + 1}\n${maskIdentifiers(text.slice(0, MAX_TEXT))}\nFim dos dados do anexo ${index + 1}${clipped ? " (texto truncado)" : ""}` });
      }
    } catch (e) {
      if (e instanceof ORPCError) throw e;
      throw new ORPCError("BAD_REQUEST", { message: `Não foi possível ler o anexo ${index + 1}. Confirme o formato, o tamanho e se o ficheiro está protegido.` });
    }
  }
  return parts;
}
