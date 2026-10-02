import { describe, expect, it, vi } from "vitest";
import { loadTableCounts, queryAllPages } from "./table-query";

describe("table query helpers", () => {
  it("loads every stable page once and ignores duplicate IDs", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ documents: [{ id: "a" }, { id: "b" }] })
      .mockResolvedValueOnce({ documents: [{ id: "b" }, { id: "c" }] })
      .mockResolvedValueOnce({ documents: [] });

    const rows = await queryAllPages(query, "docs-flexible-asset-types", {
      where: { organization_id: "org-1" },
      order_by: "name",
      order_dir: "asc",
    }, { pageSize: 2 });

    expect(rows?.map((row) => row.id)).toEqual(["a", "b", "c"]);
    expect(query).toHaveBeenNthCalledWith(2, "docs-flexible-asset-types", expect.objectContaining({ offset: 2, limit: 2 }));
  });

  it("stops safely when its caller is no longer current", async () => {
    let active = true;
    const query = vi.fn(async () => {
      active = false;
      return { documents: [{ id: "a" }] };
    });
    const rows = await queryAllPages(query, "docs-flexible-asset-types", {}, {
      pageSize: 2,
      isCurrent: () => active,
    });

    expect(rows).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("reports a canonical table UUID only while its request remains current", async () => {
    let resolved = "";
    const rows = await queryAllPages(
      vi.fn().mockResolvedValue({ table_id: "canonical-uuid", documents: [] }),
      "docs-flexible-asset-types",
      {},
      { onTableResolved: (tableId) => { resolved = tableId; } },
    );
    expect(rows).toEqual([]);
    expect(resolved).toBe("canonical-uuid");
  });

  it("does not turn failed or malformed totals into zero", async () => {
    await expect(loadTableCounts(
      vi.fn().mockResolvedValue({ documents: [], total: undefined }),
      [{ key: "documents", table: "docs-documents" }],
    )).rejects.toThrow("unavailable");
  });
});
