const FILE_NAME_PATTERN = /[^A-Za-z0-9._-]+/g;

export type NativeAttachmentParentType = "documents" | "configurations" | "locations" | "flexible_assets";

export const attachmentWorkflowRefs = {
  prepare: "functions/file_uploads.py::docs_file_upload_prepare",
  finalize: "functions/file_uploads.py::docs_file_upload_finalize",
  abort: "functions/file_uploads.py::docs_file_upload_abort",
  delete: "functions/attachments.py::docs_delete_attachment",
} as const;

type WorkflowMutation<T> = { mutate: (params: Record<string, unknown>) => Promise<T> };

export type UploadTicket = {
  upload_id?: unknown;
  attachment_id?: unknown;
  url?: unknown;
  headers?: unknown;
};

export type UploadFinalization = { attachment_id?: unknown };

export type NativeAttachmentUpload = {
  organizationId: string;
  parentId: string;
  parentType: NativeAttachmentParentType;
  file: File;
  fileKind?: "attachment" | "document_image";
  prepare: WorkflowMutation<UploadTicket>["mutate"];
  finalize: WorkflowMutation<UploadFinalization>["mutate"];
  abort: WorkflowMutation<unknown>["mutate"];
};

function uploadHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, headerValue]) =>
    typeof headerValue === "string" ? [[name, headerValue]] : [],
  ));
}

async function sha256(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await new Response(file).arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Store a native attachment through a one-time upload ticket. The URL is used
 * only for the immediate PUT and is never retained in application state.
 */
export async function uploadNativeAttachment({ organizationId, parentId, parentType, file, fileKind = "attachment", prepare, finalize, abort }: NativeAttachmentUpload): Promise<{ attachmentId: string }> {
  const fileName = safeAttachmentFileName(file.name);
  const contentType = file.type || "application/octet-stream";
  const ticket = await prepare({
    organization_id: organizationId,
    parent_id: parentId,
    parent_type: parentType,
    file_name: fileName,
    content_type: contentType,
    size_bytes: file.size,
    file_kind: fileKind,
  });
  const uploadId = typeof ticket?.upload_id === "string" ? ticket.upload_id : "";
  const url = typeof ticket?.url === "string" ? ticket.url : "";
  if (!uploadId || !url) throw new Error("The attachment upload ticket was incomplete.");
  try {
    const response = await fetch(url, { method: "PUT", headers: uploadHeaders(ticket.headers), body: file, credentials: "omit", cache: "no-store" });
    if (!response.ok) throw new Error("The attachment upload was rejected. Please try again.");
    const completed = await finalize({ upload_id: uploadId, sha256: await sha256(file) });
    const attachmentId = typeof completed?.attachment_id === "string" ? completed.attachment_id : "";
    if (!attachmentId) throw new Error("The attachment upload was not finalized.");
    return { attachmentId };
  } catch (error) {
    await abort({ upload_id: uploadId }).catch(() => undefined);
    throw error;
  }
}

export function safeAttachmentFileName(value: string): string {
  const cleaned = value.trim().replace(FILE_NAME_PATTERN, "_").replace(/^[._]+|[._]+$/g, "");
  return (cleaned || "file").slice(0, 180);
}
