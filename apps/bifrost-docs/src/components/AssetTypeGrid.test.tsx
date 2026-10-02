import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), get: vi.fn(), subscribe: vi.fn(), organizationId: "org-a" }));
vi.mock("bifrost", () => ({ tables: { query: mocks.query, get: mocks.get, subscribe: mocks.subscribe } }));
vi.mock("@/components/layout/useDocsOrganizations", () => ({ useDocsOrganizations: () => ({ organizationId: mocks.organizationId }) }));
import { AssetTypeGrid, AssetTypeLink } from "./AssetTypeGrid";

function queryResult(table: string, options: Record<string, unknown>) {
  if (table === "docs-flexible-asset-types") return { table_id: "types-uuid", documents: [{ id: "type-1", data: { name: "Endpoints", fields: [], organization_id: "org-a" } }], total: 1 };
  if (table === "docs-flexible-assets") return { table_id: "assets-uuid", documents: [], total: 3 };
  throw new Error(`unexpected ${table} ${JSON.stringify(options)}`);
}

afterEach(() => { mocks.query.mockReset(); mocks.get.mockReset(); mocks.subscribe.mockReset(); mocks.organizationId = "org-a"; });

describe("asset type realtime data", () => {
  it("subscribes using canonical scoped type and asset UUIDs", async () => {
    mocks.query.mockImplementation(queryResult);
    mocks.subscribe.mockReturnValue(vi.fn());
    render(<AssetTypeGrid onSelect={vi.fn()} />);
    expect(await screen.findByText("Endpoints")).toBeInTheDocument();
    await waitFor(() => expect(mocks.subscribe).toHaveBeenCalledWith("types-uuid", { eq: [{ row: "organization_id" }, "org-a"] }, expect.any(Function), expect.any(Function)));
    expect(mocks.subscribe).toHaveBeenCalledWith("assets-uuid", { eq: [{ row: "organization_id" }, "org-a"] }, expect.any(Function), expect.any(Function));
  });

  it("reloads a linked type name after its scoped metadata changes", async () => {
    let event!: (message: { type: string }) => void;
    mocks.get.mockResolvedValueOnce({ table_id: "types-uuid", id: "type-1", data: { name: "Original", organization_id: "org-a" } })
      .mockResolvedValueOnce({ table_id: "types-uuid", id: "type-1", data: { name: "Renamed externally", organization_id: "org-a" } });
    mocks.subscribe.mockImplementation((_tableId, _filter, onEvent) => { event = onEvent; return vi.fn(); });
    render(<MemoryRouter><AssetTypeLink typeId="type-1" fallback="Fallback" /></MemoryRouter>);
    expect(await screen.findByText("Original")).toBeInTheDocument();
    event({ type: "document_change" });
    expect(await screen.findByText("Renamed externally")).toBeInTheDocument();
  });
});
