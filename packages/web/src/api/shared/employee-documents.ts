export const MAX_EMPLOYEE_DOCUMENT_BYTES = 6 * 1024 * 1024;

const zip = [0x50, 0x4b, 0x03, 0x04];
const jpeg = [0xff, 0xd8, 0xff];
const signatures = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d],
  docx: zip,
  xlsx: zip,
  jpg: jpeg,
  jpeg,
  png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};
export const EMPLOYEE_DOCUMENT_ACCEPT = Object.keys(signatures).map((ext) => `.${ext}`).join(",");

function signature(name: string) {
  const ext = name.split(".").at(-1)?.toLowerCase();
  return ext && name.includes(".") && Object.hasOwn(signatures, ext) ? signatures[ext as keyof typeof signatures] : null;
}

export function employeeDocumentProblem(file: Pick<File, "name" | "size">) {
  if (!file.name || file.name.length > 180 || /[\u0000-\u001f\u007f/\\<>:"|?*\u202a-\u202e\u2066-\u2069]/u.test(file.name)) return "Nome de ficheiro inválido.";
  if (!signature(file.name)) return "Formato não suportado. Use PDF, DOCX, XLSX, JPG ou PNG.";
  if (file.size === 0) return "O ficheiro está vazio.";
  if (file.size > MAX_EMPLOYEE_DOCUMENT_BYTES) return "O limite é de 6 MB por ficheiro.";
  return null;
}

export function matchesEmployeeDocumentSignature(name: string, bytes: Uint8Array) {
  return signature(name)?.every((byte, index) => bytes[index] === byte) ?? false;
}
