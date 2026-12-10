export type UploadPurpose = "ticket" | "benefit-request" | "employee-pdf" | "dbs-image";

type FileProfile = {
  mime: string;
  aliases?: string[];
  allowedFor: UploadPurpose[];
};

const FILE_PROFILES: Record<string, FileProfile> = {
  jpg: { mime: "image/jpeg", aliases: ["image/jpg"], allowedFor: ["ticket", "benefit-request", "dbs-image"] },
  jpeg: { mime: "image/jpeg", aliases: ["image/jpg"], allowedFor: ["ticket", "benefit-request", "dbs-image"] },
  png: { mime: "image/png", allowedFor: ["ticket", "benefit-request", "dbs-image"] },
  webp: { mime: "image/webp", allowedFor: ["ticket", "benefit-request", "dbs-image"] },
  gif: { mime: "image/gif", allowedFor: ["ticket", "benefit-request"] },
  heic: { mime: "image/heic", aliases: ["image/heif"], allowedFor: ["ticket", "benefit-request"] },
  heif: { mime: "image/heif", aliases: ["image/heic"], allowedFor: ["ticket", "benefit-request"] },
  pdf: { mime: "application/pdf", allowedFor: ["ticket", "benefit-request", "employee-pdf"] },
  doc: { mime: "application/msword", allowedFor: ["ticket"] },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", allowedFor: ["ticket"] },
  xls: { mime: "application/vnd.ms-excel", allowedFor: ["ticket", "benefit-request"] },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", allowedFor: ["ticket", "benefit-request"] },
  csv: { mime: "text/csv", aliases: ["application/vnd.ms-excel", "text/plain"], allowedFor: ["benefit-request"] },
};

function ascii(bytes: Uint8Array, start: number, length: number) {
  let value = "";
  for (let i = start; i < Math.min(bytes.length, start + length); i += 1) {
    value += String.fromCharCode(bytes[i]);
  }
  return value;
}

function startsWith(bytes: Uint8Array, signature: number[]) {
  return signature.every((value, index) => bytes[index] === value);
}

function hasValidSignature(bytes: Uint8Array, extension: string) {
  switch (extension) {
    case "jpg":
    case "jpeg":
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case "png":
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "webp":
      return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP";
    case "gif":
      return ["GIF87a", "GIF89a"].includes(ascii(bytes, 0, 6));
    case "heic":
    case "heif":
      return ascii(bytes, 4, 4) === "ftyp" && ["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(ascii(bytes, 8, 4));
    case "pdf":
      return ascii(bytes, 0, 5) === "%PDF-";
    case "doc":
    case "xls":
      return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "docx":
    case "xlsx": {
      if (!startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return false;
      const zipDirectory = new TextDecoder().decode(bytes);
      return zipDirectory.includes("[Content_Types].xml") &&
        zipDirectory.includes(extension === "docx" ? "word/document.xml" : "xl/workbook.xml");
    }
    case "csv": {
      try {
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        for (let index = 0; index < text.length; index += 1) {
          const code = text.charCodeAt(index);
          if (code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31)) return false;
        }
        return true;
      } catch {
        return false;
      }
    }
    default:
      return false;
  }
}

/**
 * Validate both the declared extension/MIME and the file signature.
 * The returned MIME is canonical and must be used for the Storage upload.
 */
export function validateUploadFile(
  bytes: Uint8Array,
  fileName: string,
  declaredMime: string | null | undefined,
  purpose: UploadPurpose,
): string {
  const extension = String(fileName ?? "").split(".").pop()?.trim().toLowerCase() ?? "";
  const profile = FILE_PROFILES[extension];
  if (!profile || !profile.allowedFor.includes(purpose)) {
    throw new Error("Tipo de arquivo não permitido para este anexo.");
  }
  if (!bytes?.byteLength || !hasValidSignature(bytes, extension)) {
    throw new Error("O conteúdo do arquivo não corresponde a um formato permitido.");
  }

  const suppliedMime = String(declaredMime ?? "").split(";")[0].trim().toLowerCase();
  if (suppliedMime && suppliedMime !== "application/octet-stream" &&
      suppliedMime !== profile.mime && !(profile.aliases ?? []).includes(suppliedMime)) {
    throw new Error("O tipo informado pelo navegador não corresponde ao arquivo.");
  }

  return profile.mime;
}
