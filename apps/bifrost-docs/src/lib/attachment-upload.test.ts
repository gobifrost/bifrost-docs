import { describe, expect, it, vi } from "vitest";
import { attachmentWorkflowRefs, safeAttachmentFileName, uploadNativeAttachment } from "./attachment-upload";

describe("native document attachment uploads", () => {
  it("normalizes a browser-provided attachment filename before requesting a ticket", () => {
    expect(safeAttachmentFileName(" ../../unsafe invoice?.pdf ")).toBe("unsafe_invoice_.pdf");
  });

  it("uses ticketed upload workflows and cleanup-aware attachment deletion", () => {
    expect(attachmentWorkflowRefs.prepare).toBe("functions/file_uploads.py::docs_file_upload_prepare");
    expect(attachmentWorkflowRefs.finalize).toBe("functions/file_uploads.py::docs_file_upload_finalize");
    expect(attachmentWorkflowRefs.abort).toBe("functions/file_uploads.py::docs_file_upload_abort");
    expect(attachmentWorkflowRefs.delete).toBe("functions/attachments.py::docs_delete_attachment");
  });

  it("uploads through an opaque short-lived ticket and finalizes its digest", async () => {
    const prepare = vi.fn().mockResolvedValue({
      upload_id: "upload-1",
      attachment_id: "attachment-1",
      url: "https://storage.example.invalid/put",
      headers: { "content-type": "application/pdf" },
    });
    const finalize = vi.fn().mockResolvedValue({ attachment_id: "attachment-1" });
    const abort = vi.fn().mockResolvedValue({});
    const put = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", put);
    try {
      await expect(uploadNativeAttachment({
        prepare,
        finalize,
        abort,
        organizationId: "org-1",
        parentId: "doc-7",
        parentType: "documents",
        file: new File(["pdf bytes"], "guide.pdf", { type: "application/pdf" }),
      })).resolves.toEqual({ attachmentId: "attachment-1" });

      expect(prepare).toHaveBeenCalledWith(expect.objectContaining({
        organization_id: "org-1", parent_id: "doc-7", parent_type: "documents", file_name: "guide.pdf", content_type: "application/pdf", size_bytes: 9,
      }));
      expect(put).toHaveBeenCalledWith("https://storage.example.invalid/put", expect.objectContaining({ method: "PUT", credentials: "omit", cache: "no-store", headers: { "content-type": "application/pdf" } }));
      expect(finalize).toHaveBeenCalledWith({ upload_id: "upload-1", sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
      expect(abort).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
