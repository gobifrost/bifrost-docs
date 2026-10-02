import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  subscribe: vi.fn(),
  organizationId: "org-a",
}));
vi.mock("bifrost", () => ({ tables: { query: mocks.query, subscribe: mocks.subscribe } }));
vi.mock("./useDocsOrganizations", () => ({ useDocsOrganizations: () => ({ organizationId: mocks.organizationId }) }));
vi.mock("./useSidebarCollapse", () => ({ useSidebarCollapse: () => ({ isCollapsed: false, toggle: vi.fn() }) }));

import { Sidebar } from "./Sidebar";

function response(table: string) {
  return table === "docs-flexible-asset-types"
    ? { table_id: "asset-types-uuid", documents: [{ id: "type-1", data: { name: "Endpoints" } }], total: 1 }
    : { table_id: `${table}-uuid`, documents: [], total: 2 };
}

afterEach(() => {
  cleanup();
  mocks.query.mockReset();
  mocks.subscribe.mockReset();
  mocks.organizationId = "org-a";
});

describe("Sidebar realtime data", () => {
  it("subscribes by canonical scoped UUIDs and refetches after an external change", async () => {
    let assetEvent!: (event: { type: string }) => void;
    mocks.query.mockImplementation(async (table: string) => response(table));
    mocks.subscribe.mockImplementation((tableId, _filter, onEvent) => {
      if (tableId === "asset-types-uuid") assetEvent = onEvent;
      return vi.fn();
    });
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    render(<MemoryRouter><Sidebar isMobileMenuOpen={false} setIsMobileMenuOpen={vi.fn()} isAdmin={false} /></MemoryRouter>);

    await waitFor(() => expect(mocks.subscribe).toHaveBeenCalledWith("asset-types-uuid", { eq: [{ row: "organization_id" }, "org-a"] }, expect.any(Function), expect.any(Function)));
    const initialCalls = mocks.query.mock.calls.length;
    assetEvent({ type: "document_change" });
    await waitFor(() => expect(mocks.query.mock.calls.length).toBeGreaterThan(initialCalls));
    Object.defineProperty(window, "matchMedia", { configurable: true, value: originalMatchMedia });
  });
  it("lists one global navigation item for visible copies of the same imported type", async () => {
    mocks.organizationId = "";
    mocks.query.mockImplementation(async (table: string) => table === "docs-flexible-asset-types"
      ? { table_id: "asset-types-uuid", documents: [
        { id: "type-a", data: { name: "Endpoints", source_system: "itglue", source_id: "source-type", organization_id: "org-a" } },
        { id: "type-b", data: { name: "Endpoints", source_system: "itglue", source_id: "source-type", organization_id: "org-b" } },
      ], total: 2 }
      : response(table));
    mocks.subscribe.mockReturnValue(vi.fn());
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) });
    render(<MemoryRouter><Sidebar isMobileMenuOpen={false} setIsMobileMenuOpen={vi.fn()} isAdmin={false} /></MemoryRouter>);

    await waitFor(() => expect(screen.getAllByRole("link", { name: "Endpoints" })).toHaveLength(1));
    expect(screen.getByRole("link", { name: "Endpoints" })).toHaveAttribute("href", "/global/assets/type-a");
    Object.defineProperty(window, "matchMedia", { configurable: true, value: originalMatchMedia });
  });
});
