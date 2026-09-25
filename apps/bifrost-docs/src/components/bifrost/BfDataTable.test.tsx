// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BfDataTable } from "./BfDataTable";

afterEach(cleanup);

describe("BfDataTable row navigation", () => {
  it("exposes an accessible first-cell action without changing table row semantics", () => {
    const open = vi.fn();
    render(<BfDataTable
      rows={[{ id: "doc-1", name: "VPN runbook" }]}
      columns={[{ id: "name", header: "Document", accessor: "name" }]}
      getRowId={(row) => row.id}
      onRowActivate={open}
    />);

    const row = screen.getByRole("row", { name: /VPN runbook/ });
    expect(row.getAttribute("tabindex")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open VPN runbook" }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("selects only eligible rows when selecting all visible rows", () => {
    const onSelectionChange = vi.fn();
    render(<BfDataTable
      rows={[{ id: "native", eligible: true }, { id: "source", eligible: false }]}
      columns={[{ id: "id", header: "Document", accessor: "id" }]}
      getRowId={(row) => row.id}
      selection="multiple"
      selectedRowIds={[]}
      onSelectionChange={onSelectionChange}
      isRowSelectable={(row) => row.eligible}
    />);

    expect((screen.getByRole("checkbox", { name: "Select row source" }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all eligible visible rows" }));
    expect(onSelectionChange).toHaveBeenCalledWith(["native"]);
  });
});
