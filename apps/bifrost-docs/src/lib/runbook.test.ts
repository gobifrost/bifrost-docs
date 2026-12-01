import { describe, expect, it, vi } from "vitest";
import { loadRunbook, MASKED_SECRET, passwordRecord, type RunbookSelection } from "./runbook";
import type { TableQuery } from "./table-query";

type Rows = Record<string, Array<{ id: string; data: Record<string, unknown> }>>;

function fakeQuery(rows: Rows, denied: string[] = []): TableQuery & ReturnType<typeof vi.fn> {
  return vi.fn(async (table: string, options: Record<string, unknown>) => {
    if (denied.includes(table)) throw new Error("Access denied (403)");
    const where = (options.where ?? {}) as Record<string, unknown>;
    const documents = (rows[table] ?? []).filter((row) => row.data.organization_id === where.organization_id);
    return { documents };
  }) as never;
}

const rows: Rows = {
  "docs-documents": [
    { id: "d1", data: { organization_id: "org-a", name: "Backup procedure", folder_id: "f1", content: "<p>Step one</p>" } },
    { id: "d2", data: { organization_id: "org-a", name: "Loose note", folder_id: "", content: "plain" } },
    { id: "d3", data: { organization_id: "org-b", name: "Beta onboarding", folder_id: "", content: "<p>Hi</p>" } },
  ],
  "docs-document-folders": [
    { id: "f0", data: { organization_id: "org-a", name: "IT" } },
    { id: "f1", data: { organization_id: "org-a", name: "Procedures", parent_id: "f0" } },
  ],
  "docs-passwords": [
    { id: "p1", data: { organization_id: "org-a", name: "Firewall", username: "admin", has_password: true, has_totp: true, secret_ciphertext: "CIPHERTEXT", notes: "do not print", password: "hunter2" } },
  ],
  "docs-configurations": [{ id: "c1", data: { organization_id: "org-b", name: "FW01", primary_ip: "10.0.0.1", ip_address: "10.0.0.1" } }],
  "docs-flexible-asset-types": [
    { id: "t1", data: { organization_id: "org-a", name: "Wireless", fields: [{ key: "ssid", name: "SSID", kind: "Text" }] } },
    { id: "t2", data: { organization_id: "org-a", name: "Printers", fields: [] } },
  ],
  "docs-flexible-assets": [
    { id: "a1", data: { organization_id: "org-a", name: "Office Wi-Fi", flexible_asset_type_id: "t1", traits: { ssid: "CORP" } } },
    { id: "a2", data: { organization_id: "org-a", name: "HP 400", flexible_asset_type_id: "t2", traits: {} } },
  ],
};
const organizations = [{ id: "org-a", name: "Alpha" }, { id: "org-b", name: "Beta" }];
const selection = (overrides: Partial<RunbookSelection> = {}): RunbookSelection => ({ organizations, sections: ["documents", "passwords", "configurations", "flexible-assets", "domains"], folderKeys: [], assetTypeKeys: [], ...overrides });

describe("runbook data", () => {
  it("masks password values and never carries secret columns", () => {
    const record = passwordRecord(rows["docs-passwords"][0]);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain("hunter2");
    expect(serialized).not.toContain("CIPHERTEXT");
    expect(serialized).not.toContain("do not print");
    expect(record.fields).toContainEqual({ label: "Password", value: MASKED_SECRET });
    expect(record.fields).toContainEqual({ label: "One-time password", value: "Configured" });
  });

  it("loads several organizations in selection order, each scoped by organization_id", async () => {
    const query = fakeQuery(rows);
    const result = await loadRunbook(query, selection());
    expect(result.map((organization) => organization.name)).toEqual(["Alpha", "Beta"]);
    expect(result[0].documents.map((document) => [document.folderPath, document.name])).toEqual([["", "Loose note"], ["IT / Procedures", "Backup procedure"]]);
    expect(result[1].documents.map((document) => document.name)).toEqual(["Beta onboarding"]);
    expect(result[1].groups.configurations?.[0].records[0].fields).toContainEqual({ label: "IP address", value: "10.0.0.1" });
    for (const [, options] of query.mock.calls) expect(["org-a", "org-b"]).toContain((options as { where: { organization_id: string } }).where.organization_id);
    const documentsQuery = query.mock.calls.find(([table]) => table === "docs-documents");
    expect((documentsQuery?.[1] as { where: Record<string, unknown> }).where.archived).toEqual({ ne: true });
  });

  it("filters documents by folder and custom assets by type per organization", async () => {
    const result = await loadRunbook(fakeQuery(rows), selection({ folderKeys: ["org-a:f1"], assetTypeKeys: ["org-a:t1"] }));
    expect(result[0].documents.map((document) => document.name)).toEqual(["Backup procedure"]);
    expect(result[1].documents).toEqual([]);
    expect(result[0].groups["flexible-assets"]?.map((group) => group.title)).toEqual(["Wireless"]);
    expect(result[0].groups["flexible-assets"]?.[0].records[0].fields).toContainEqual({ label: "SSID", value: "CORP" });
  });

  it("reports denied or missing sections without failing the runbook", async () => {
    const result = await loadRunbook(fakeQuery(rows, ["docs-passwords", "docs-domains"]), selection({ organizations: [organizations[0]] }));
    expect(result[0].documents.length).toBe(2);
    expect(result[0].unavailable.map((item) => item.kind)).toEqual(["passwords", "domains"]);
    expect(result[0].unavailable[0].reason).toMatch(/access does not include/i);
  });
});
