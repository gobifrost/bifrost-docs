// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BfDataTable } from "./BfDataTable";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("BfDataTable row navigation", () => {
  it("reveals overflow guidance and keyboard access only while columns overflow", () => {
    let width = 320;
    let notify = () => {};
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("bds-data-table__scroller") ? width : 0; });
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) { return this.classList.contains("bds-data-table__scroller") ? 700 : 0; });
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { notify = callback; }
      observe() {}
      disconnect() {}
    });
    render(<BfDataTable rows={[{ id: "record-1", name: "Firewall" }]} columns={[{ id: "name", header: "Name", accessor: "name" }]} getRowId={row => row.id} ariaLabel="Configurations" />);
    const scroller = screen.getByRole("region", { name: "Configurations" });
    expect(scroller.getAttribute("tabindex")).toBe("0");
    const hint = screen.getByText("Scroll horizontally to see more columns.");
    expect(scroller.getAttribute("aria-describedby")).toBe(hint.id);
    width = 900;
    act(() => notify());
    expect(screen.queryByText("Scroll horizontally to see more columns.")).toBeNull();
    expect(scroller.getAttribute("aria-describedby")).toBeNull();
  });

  it("reserves a minimum width for every data column when dynamic field hints exceed the table width", () => {
    render(<BfDataTable
      rows={[{ id: "asset-1", name: "Core switch", type: "Network", rack: "A-01", serial: "ABC-123", owner: "Infrastructure", updated: "Today" }]}
      columns={[
        { id: "name", header: "Name", accessor: "name" },
        { id: "type", header: "Type", accessor: "type", width: "20%" },
        { id: "rack", header: "Rack", accessor: "rack", width: "18%" },
        { id: "serial", header: "Serial", accessor: "serial", width: "18%" },
        { id: "owner", header: "Owner", accessor: "owner", width: "18%" },
        { id: "updated", header: "Updated", accessor: "updated", width: "18%" },
      ]}
      getRowId={(row) => row.id}
      selection="multiple"
      ariaLabel="Flexible assets"
    />);

    const table = screen.getByRole("table", { name: "Flexible assets" });
    expect(table.classList.contains("bds-data-table__table")).toBe(true);
    expect(table.closest(".bds-data-table")?.getAttribute("style")).toContain("--bds-data-table-min-width: max(100%, 906px)");
  });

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

  it("selects through the padded checkbox label without opening the record", () => {
    const open = vi.fn();
    const selected = vi.fn();
    render(<BfDataTable
      rows={[{ id: "doc-1", name: "VPN runbook" }]}
      columns={[{ id: "name", header: "Document", accessor: "name" }]}
      getRowId={(row) => row.id}
      selection="multiple"
      onSelectionChange={selected}
      onRowActivate={open}
    />);
    const checkbox = screen.getByRole("checkbox", { name: "Select row doc-1" });
    const target = checkbox.closest("label");
    expect(target).not.toBeNull();
    fireEvent.click(target!);
    expect(selected).toHaveBeenCalledWith(["doc-1"]);
    expect(open).not.toHaveBeenCalled();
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
