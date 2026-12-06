import { data } from "react-router";
import { AGENT_DOCUMENT_KINDS, AGENT_UPLOAD_REQUEST_MAX_BYTES, type AgentDocumentKind } from "~/kernel/shared";
import type { UploadedFile } from "../../../server/modules/organizations/services/agentService";

/**
 * Agent registration and licence pages (SPEC §3, milestone 7c). Route modules reach the server
 * services only through this module (lint rule + build guard, `scripts/serverOnly.ts`).
 */
export {
  AgentError,
  answerApplication,
  getMyAgentStatus,
  officeAreaOptions,
  submitRegistration,
  submitRenewal,
  type MyAgentStatus,
  type OfficeAreaGroup,
} from "../../../server/modules/organizations/services/agentService";
export {
  agentQueueCounts,
  approveAgentApplication,
  getAgentReview,
  listAgentQueue,
  listCompanyLicenses,
  reassignAgentApplication,
  rejectAgentApplication,
  requestAgentInfo,
  viewApplicationPhone,
  type AgentQueue,
} from "../../../server/modules/organizations/services/agentReviewService";

/** The applicant's own data: never cached or indexed. */
export const AGENT_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export interface MultipartForm {
  /** Text fields (first value), for the shared Zod schemas. */
  fields: Record<string, string | string[]>;
  files: UploadedFile[];
}

/**
 * Reads a multipart page form with files per document kind. The whole request is refused (413)
 * above `AGENT_UPLOAD_REQUEST_MAX_BYTES` or without a declared length, before anything is read;
 * each file's own limit and content are checked by the service.
 */
export async function readMultipart(request: Request, listFields: string[] = []): Promise<MultipartForm> {
  const length = Number(request.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0 || length > AGENT_UPLOAD_REQUEST_MAX_BYTES) {
    throw data({ error: "upload_too_large" }, { status: 413, headers: AGENT_HEADERS });
  }
  const form = await request.formData();
  const fields: Record<string, string | string[]> = {};
  const files: UploadedFile[] = [];
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") {
      if (listFields.includes(key)) fields[key] = [...((fields[key] as string[] | undefined) ?? []), value];
      else if (!(key in fields)) fields[key] = value;
    } else if ((AGENT_DOCUMENT_KINDS as readonly string[]).includes(key) && value.size > 0) {
      files.push({ kind: key as AgentDocumentKind, data: Buffer.from(await value.arrayBuffer()) });
    }
  }
  return { fields, files };
}
