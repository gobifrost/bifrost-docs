export const fileDeliveryWorkflowRefs = {
  downloads: "functions/file_delivery.py::docs_file_downloads",
} as const;

export type SignedFile = { id: string; url: string; headers: Record<string, string> };
export type SignedFileResponse = { files?: unknown };

function headers(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([name, headerValue]) =>
    typeof headerValue === "string" ? [[name, headerValue]] : [],
  ));
}

/** Return only the freshly issued links the caller asked for; do not persist them. */
export function signedFilesById(ids: string[], response: SignedFileResponse): Map<string, SignedFile> {
  const requested = new Set(ids.filter(Boolean));
  const result = new Map<string, SignedFile>();
  if (!Array.isArray(response?.files)) return result;
  for (const item of response.files) {
    if (!item || typeof item !== "object") continue;
    const value = item as Record<string, unknown>;
    const id = typeof value.id === "string" ? value.id : "";
    const url = typeof value.url === "string" ? value.url : "";
    if (!requested.has(id) || !url || result.has(id)) continue;
    result.set(id, { id, url, headers: headers(value.headers) });
  }
  return result;
}

/** Read an ephemeral delivery URL without credentials or a browser HTTP cache entry. */
export async function downloadSignedFile(file: SignedFile): Promise<Blob> {
  const response = await fetch(file.url, { headers: file.headers, credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error("The file link has expired. Please try again.");
  return response.blob();
}
