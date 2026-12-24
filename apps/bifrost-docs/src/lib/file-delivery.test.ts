import { describe, expect, it, vi } from "vitest";
import { downloadSignedFile, fileDeliveryWorkflowRefs, signedFilesById } from "./file-delivery";

describe("signed attachment delivery", () => {
  it("maps only requested opaque delivery links by attachment ID", () => {
    expect(fileDeliveryWorkflowRefs.downloads).toBe("functions/file_delivery.py::docs_file_downloads");
    expect(signedFilesById(["image-1"], {
      files: [
        { id: "image-1", url: "https://storage.example.invalid/image-1", headers: { "x-read": "token" } },
        { id: "unrequested", url: "https://storage.example.invalid/nope", headers: {} },
      ],
    }).get("image-1")).toEqual({ id: "image-1", url: "https://storage.example.invalid/image-1", headers: { "x-read": "token" } });
  });

  it("reads a signed link once without credentials or browser caching", async () => {
    const request = vi.fn().mockResolvedValue(new Response("image bytes", { status: 200 }));
    vi.stubGlobal("fetch", request);
    try {
      await expect(downloadSignedFile({ id: "image-1", url: "https://storage.example.invalid/image-1", headers: { "x-read": "token" } }).then(blob => blob.size)).resolves.toBe(11);
      expect(request).toHaveBeenCalledWith("https://storage.example.invalid/image-1", { headers: { "x-read": "token" }, credentials: "omit", cache: "no-store" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
