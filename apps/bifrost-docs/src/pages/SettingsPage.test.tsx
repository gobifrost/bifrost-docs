import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

vi.mock("bifrost", () => ({ tables: { query: vi.fn(), get: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn() }, useWorkflowMutation: () => ({ loading: false, mutate: vi.fn() }) }));
vi.mock("@/components/ConfigurationTaxonomy", () => ({ ConfigurationTaxonomyAdmin: () => null }));
vi.mock("@/components/layout/useDocsOrganizations", () => ({ useDocsOrganizations: () => ({ organizations: [], organizationId: "", setOrganizationId: vi.fn(), loading: false }) }));
vi.mock("@/lib/table-realtime", () => ({ useTableInvalidation: vi.fn() }));

import { normalizeSettingsPath, SettingsRoutes } from "./SettingsPage";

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
