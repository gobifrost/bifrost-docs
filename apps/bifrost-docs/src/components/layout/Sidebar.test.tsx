import "@testing-library/jest-dom/vitest";
import { render, waitFor } from "@testing-library/react";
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
});
