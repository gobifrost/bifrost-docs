import { describe, expect, it, vi } from "vitest";
import { folderPaths, loadRunbookChoices } from "./runbook";
import type { TableQuery } from "./table-query";

describe("runbook choices", () => {
  it("builds nested folder paths", () => {
    const paths = folderPaths([
      { id: "f-1", data: { name: "Procedures" } },
      { id: "f-2", data: { name: "Network", parent_id: "f-1" } },
    ]);
    expect(paths.get("f-2")).toBe("Procedures / Network");
  });

  it("offers organization-scoped folder and asset type keys", async () => {
    const query = vi.fn(async (table: string, options: { where?: { organization_id?: string } }) => ({
      documents: table === "docs-document-folders"
        ? [{ id: `folder-${options.where?.organization_id}`, data: { name: "Ops" } }]
        : [{ id: `type-${options.where?.organization_id}`, data: { name: "Backup" } }],
    })) as unknown as TableQuery;
    const choices = await loadRunbookChoices(query, [{ id: "org-a", name: "Alpha" }, { id: "org-b", name: "Beta" }]);
    expect(choices.folders.map((folder) => folder.key)).toEqual(["org-a:folder-org-a", "org-a:", "org-b:folder-org-b", "org-b:"]);
    expect(choices.folders.map((folder) => folder.label)).toEqual(["Alpha · Ops", "Alpha · Unfiled documents", "Beta · Ops", "Beta · Unfiled documents"]);
    expect(choices.assetTypes.map((type) => type.key)).toEqual(["org-a:type-org-a", "org-b:type-org-b"]);
  });
});
