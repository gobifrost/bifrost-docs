import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("bifrost", () => ({ tables: { query: vi.fn(), get: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn() }, useWorkflowMutation: () => ({ loading: false, mutate: vi.fn() }) }));
vi.mock("@/components/ConfigurationTaxonomy", () => ({ ConfigurationTaxonomyAdmin: () => null }));
vi.mock("@/components/layout/useDocsOrganizations", () => ({ useDocsOrganizations: () => ({ organizations: [], organizationId: "", setOrganizationId: vi.fn(), loading: false }) }));
vi.mock("@/lib/table-realtime", () => ({ useTableInvalidation: vi.fn() }));

import { normalizeSettingsPath, SettingsRoutes } from "./SettingsPage";
afterEach(cleanup);

function renderBackup() {
  return render(<MemoryRouter initialEntries={["/settings/backup"]}><Routes><Route path="/settings/*" element={<SettingsRoutes isAdmin />} /></Routes></MemoryRouter>);
}

describe("settings path aliases", () => {
  it("keeps legacy AI and exports routes available through current settings sections", () => {
    expect(normalizeSettingsPath("/settings/ai")).toBe("/settings/knowledge");
    expect(normalizeSettingsPath("/settings/exports")).toBe("/settings/backup");
    expect(normalizeSettingsPath("/settings/unknown")).toBe("/settings/unknown");
  });
});

describe("backup scope", () => {
  it("explains what a Docs backup restores and what must be prepared in the destination", () => {
    renderBackup();

    expect(screen.getByText(/Docs tables, record links, managed files, and Docs-wide configuration/i)).toBeInTheDocument();
    expect(screen.getByText(/Accounts, organizations, roles, and integration connections aren't included/i)).toBeInTheDocument();
    expect(screen.getByText(/Set them up in the destination and reconnect integrations before recovery/i)).toBeInTheDocument();
  });
});

describe("compact settings navigation", () => {
  it("selects named sections, follows aliases and updates the displayed content", () => {
    function CurrentPath() { return <output aria-label="Settings path">{useLocation().pathname}</output>; }
    render(<MemoryRouter initialEntries={["/settings/exports"]}><CurrentPath /><Routes><Route path="/settings/*" element={<SettingsRoutes isAdmin />} /></Routes></MemoryRouter>);
    const sections = screen.getByRole("combobox", { name: "Settings section" });
    expect(sections).toHaveValue("/settings/backup");
    expect(screen.getByText("Bifrost Docs backup")).toBeInTheDocument();
    fireEvent.change(sections, { target: { value: "/settings/custom-asset-types" } });
    expect(screen.getByLabelText("Settings path")).toHaveTextContent("/settings/custom-asset-types");
    expect(screen.queryByText("Bifrost Docs backup")).not.toBeInTheDocument();
    expect(sections).toHaveValue("/settings/custom-asset-types");
    fireEvent.change(sections, { target: { value: "/settings/backup" } });
    expect(screen.getByText("Bifrost Docs backup")).toBeInTheDocument();
  });
});
