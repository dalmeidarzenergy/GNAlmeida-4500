import { describe, expect, test } from "bun:test";
import { zipSync, strToU8 } from "fflate";
import sharp from "sharp";
import * as xlsx from "xlsx";
import { prepareAttachments } from "../../src/api/lib/crm-assistant-files";
import { attachmentKind, attachmentProblem, invoiceDraftSchema, MAX_FILE_BYTES, requestsInvoiceDraft } from "../../src/api/shared/crm-assistant-files";

const word = (content: string) => new File([zipSync({ "word/document.xml": strToU8(content) })], "amostra.docx");
const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

describe("análise de anexos", () => {
  test("valida formatos, tamanho individual, total e contagem", () => {
    const text = new File(["ok"], "notas.TXT");
    expect(attachmentKind(text.name)).toBe("text");
    expect(attachmentKind("invalido.constructor")).toBeNull();
    expect(attachmentProblem([text])).toBeNull();
    expect(attachmentProblem([new File([], "nada.txt")])).toContain("vazio");
    expect(attachmentProblem([new File(["ok"], "app.svg")])).toContain("Formato");
    expect(attachmentProblem([new File([new Uint8Array(MAX_FILE_BYTES + 1)], "doc.pdf")])).toContain("6 MB");
    const large = new File([new Uint8Array(MAX_FILE_BYTES)], "doc.pdf");
    expect(attachmentProblem([large, large])).toContain("8 MB");
    expect(attachmentProblem([text, text, text, text])).toContain("3 ficheiros");
  });

  test("extrai texto de DOCX, XLSX, CSV e TXT sem enviar nomes, contactos ou fórmulas", async () => {
    const book = xlsx.utils.book_new();
    const sheet = xlsx.utils.aoa_to_sheet([["Quadro", "Cobre"], ["Janeiro", 327]]);
    sheet.C2 = { t: "n", v: 4, f: '2+2+N("ECOSSECRETOS")' }; sheet["!ref"] = "A1:C2";
    xlsx.utils.book_append_sheet(book, sheet, "Preços");
    const inputs = [word(`<w:document xmlns:w="${ns}"><w:p><w:r><w:t>Azul &amp; Cobre</w:t></w:r></w:p></w:document>`),
      new File([xlsx.write(book, { type: "array", bookType: "xlsx" })], "nome-interno.xlsx"),
      new File(["Produto;Preço\nArroz;12,45"], "precos.csv"),
      new File(["Visita em março. cliente@example.org"], "cliente.txt")];
    const parts = [...await prepareAttachments(inputs.slice(0, 3)), ...await prepareAttachments(inputs.slice(3))];
    expect(parts[0]).toHaveProperty("text", expect.stringContaining("Azul & Cobre"));
    expect(parts[1]).toHaveProperty("text", expect.stringContaining("Janeiro\t327\t4"));
    expect(parts[2]).toHaveProperty("text", expect.stringContaining("Arroz;12,45"));
    expect(parts[3]).toHaveProperty("text", expect.stringContaining("março. [email omitido]"));
    expect(JSON.stringify(parts)).not.toMatch(/nome-interno|cliente@example|ECOSSECRETOS/);
  });

  test("recusa ficheiros disfarçados, XML com DTD e Office com expansão excessiva", async () => {
    await expect(prepareAttachments([new File(["não é PDF"], "a.pdf")])).rejects.toThrow("ler o anexo");
    await expect(prepareAttachments([new File(["<svg/>"], "a.png")])).rejects.toThrow("ler o anexo");
    await expect(prepareAttachments([word(`<!DOCTYPE w:document [<!ENTITY x SYSTEM 'file:///nope'>]><w:document xmlns:w="${ns}"/>`)])).rejects.toThrow("ler o anexo");
    await expect(prepareAttachments([word("x".repeat(16 * 1024 * 1024 + 1))])).rejects.toThrow("ler o anexo");
  });

  test("normaliza imagens sem metadados e reduz dimensões", async () => {
    const bytes = await sharp({ create: { width: 2800, height: 100, channels: 3, background: '#003300' } }).png().withMetadata({ orientation: 1 }).toBuffer();
    const [part] = await prepareAttachments([new File([bytes], "amostra.png")]);
    expect(part?.type).toBe("image");
    if (part?.type !== "image" || !(part.image instanceof Uint8Array)) throw new Error("missing bytes");
    const image = await sharp(part.image).metadata();
    expect(image.format).toBe("jpeg"); expect(image.width).toBe(2200); expect(image.exif).toBeUndefined();
  });

  test("só pedidos explícitos da mensagem criam um rascunho; os valores são restritos", () => {
    expect(requestsInvoiceDraft("Lê esta fatura e prenche o simulador com essa fatura")).toBe(true);
    expect(requestsInvoiceDraft("Preenche o simulador com esta fatura.")).toBe(true);
    expect(requestsInvoiceDraft("Resume a fatura e não preenchas o simulador.")).toBe(false);
    expect(requestsInvoiceDraft("Como posso preencher o simulador com uma fatura?")).toBe(false);
    expect(requestsInvoiceDraft("Lê esta fatura e diz-me o consumo.")).toBe(false);
    expect(invoiceDraftSchema.shape.days.safeParse(0).success).toBe(false);
    expect(invoiceDraftSchema.shape.tariff.safeParse("<script>").success).toBe(false);
    expect(invoiceDraftSchema.shape.kwh.safeParse(null).success).toBe(true);
    const outsideOffPeak = invoiceDraftSchema.shape.outsideOffPeakKwh;
    for (const value of [123.45, 0, null]) expect(outsideOffPeak.safeParse(value).success).toBe(true);
    expect(outsideOffPeak.safeParse(-1).success).toBe(false);
  });
});
