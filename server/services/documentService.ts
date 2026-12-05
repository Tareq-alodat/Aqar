import { createHash, randomBytes } from "node:crypto";
import { MAX_UPLOAD_BYTES, type AgentDocumentKind, type AgentDocumentType } from "../../app/shared/constants";
import { ImageError, processDocumentImage } from "../kernel/services/imageService";

/**
 * Private documents (SPEC §3, §13): what is accepted and how it is stored.
 * - Images (JPEG/PNG/WebP, detected from the content) are re-encoded to WebP, so no metadata
 *   survives; logos to at most 512 px, scans to at most 3000 px.
 * - PDFs are checked by their signature (`%PDF-` at the start, `%%EOF` near the end) and kept
 *   byte for byte; they are served only as downloads (`attachment`), never rendered inline.
 * - At most 10 MB per file. The storage key is random (never the uploaded file name).
 */

export class DocumentError extends Error {
  constructor(readonly code: "document_unsupported" | "document_too_large" | "document_invalid") {
    super(code);
  }
}

export interface PreparedDocument {
  kind: AgentDocumentKind;
  data: Buffer;
  contentType: AgentDocumentType;
  sha256: string;
  key: string;
}

const PDF_HEAD = Buffer.from("%PDF-", "ascii");
const PDF_EOF = Buffer.from("%%EOF", "ascii");
const LOGO_MAX_EDGE = 512;
const SCAN_MAX_EDGE = 3000;

export function looksLikePdf(data: Buffer): boolean {
  if (data.length < 64 || !data.subarray(0, PDF_HEAD.length).equals(PDF_HEAD)) return false;
  // The trailer marker sits in the last bytes (incremental updates may add trailing whitespace).
  return data.subarray(Math.max(0, data.length - 1024)).includes(PDF_EOF);
}

export async function prepareDocument(kind: AgentDocumentKind, input: Buffer): Promise<PreparedDocument> {
  if (input.length === 0) throw new DocumentError("document_invalid");
  if (input.length > MAX_UPLOAD_BYTES) throw new DocumentError("document_too_large");
  let data: Buffer;
  let contentType: AgentDocumentType;
  if (input.subarray(0, PDF_HEAD.length).equals(PDF_HEAD)) {
    if (kind === "logo") throw new DocumentError("document_unsupported");
    if (!looksLikePdf(input)) throw new DocumentError("document_invalid");
    data = input;
    contentType = "application/pdf";
  } else {
    try {
      data = (await processDocumentImage(input, kind === "logo" ? LOGO_MAX_EDGE : SCAN_MAX_EDGE)).data;
    } catch (error) {
      if (error instanceof ImageError) {
        throw new DocumentError(error.code === "too_large" ? "document_too_large" : error.code === "unsupported" ? "document_unsupported" : "document_invalid");
      }
      throw error;
    }
    contentType = "image/webp";
  }
  return { kind, data, contentType, sha256: createHash("sha256").update(data).digest("hex"), key: `agent-docs/${randomBytes(16).toString("hex")}.bin` };
}
