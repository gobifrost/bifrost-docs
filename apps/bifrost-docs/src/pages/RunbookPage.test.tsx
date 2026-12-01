import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  get: vi.fn(),
  download: vi.fn(),
  organizationId: "",
  mode: { kind: "picker" } as { kind: string; organizationId?: string },
  organizations: [{ id: "org-a", name: "Alpha" }, { id: "org-b", name: "Beta" }],
}));
vi.mock("bifrost", () => ({
  tables: { query: mocks.query, get: mocks.get },
  files: { download: mocks.download },
  useWorkflowMutation: () => ({ mutate: vi.fn(), loading: false }),
}));
vi.mock("@/components/layout/useDocsOrganizations", () => ({
  useDocsOrganizations: () => ({ organizationId: mocks.organizationId, mode: mocks.mode, organizations: mocks.organizations, loading: false, error: "", retry: vi.fn() }),
}));

import { RunbookPage } from "./RunbookPage";
import { clearDataCache } from "@/lib/data";

const rows: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {
  "docs-documents": [
    { id: "doc-a", data: { organization_id: "org-a", name: "Alpha network", content: '<p>Rack layout</p><img alt="Rack" src="bifrost-attachment:att-1"><script>window.pwned=true</script>' } },
    { id: "doc-b", data: { organization_id: "org-b", name: "Beta backups", content: "<p>Nightly</p>" } },
  ],
  "docs-passwords": [{ id: "pw-1", data: { organization_id: "org-a", name: "Firewall admin", username: "admin", has_password: true, secret_ciphertext: "CIPHER" } }],
};

beforeEach(() => {
  clearDataCache();
  mocks.organizationId = "";
  mocks.mode = { kind: "picker" };
  mocks.organizations = [{ id: "org-a", name: "Alpha" }, { id: "org-b", name: "Beta" }];
  mocks.query.mockImplementation(async (table: string, options: { where?: { organization_id?: string } }) => ({
    documents: (rows[table] ?? []).filter((row) => row.data.organization_id === options.where?.organization_id),
  }));
  mocks.get.mockResolvedValue({ id: "att-1", data: { organization_id: "org-a", storage_path: "org-a/bifrost/documents/doc-a/att-1/rack.png", storage_location: "docs-content" } });
  mocks.download.mockResolvedValue(new Blob(["png"]));
  URL.createObjectURL = vi.fn(() => "blob:rack");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function chooseOrganizations(...names: string[]) {
  fireEvent.click(screen.getByRole("combobox", { name: "Organizations" }));
  for (const name of names) fireEvent.click(screen.getByRole("option", { name }));
}

describe("Runbook page", () => {
  it("builds a printable runbook for several organizations with covers, contents, and resolved images", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    render(<RunbookPage />);
    chooseOrganizations("Alpha", "Beta");
    fireEvent.click(screen.getByRole("button", { name: "Build runbook" }));

    const alpha = await screen.findByRole("article", { name: "Alpha runbook" });
    const beta = screen.getByRole("article", { name: "Beta runbook" });
    expect(within(alpha).getByRole("heading", { level: 1, name: "Alpha" })).toBeInTheDocument();
    expect(within(beta).getByRole("heading", { level: 1, name: "Beta" })).toBeInTheDocument();
    expect(within(alpha).getByRole("navigation", { name: "Alpha contents" })).toHaveTextContent("Alpha network");
    expect(await within(alpha).findByText("Rack layout")).toBeInTheDocument();
    expect(within(beta).queryByText("Rack layout")).not.toBeInTheDocument();
    expect(await within(beta).findByText("Nightly")).toBeInTheDocument();

    // Images go through the permission-checked attachment row and file download for that organization.
    await waitFor(() => expect(mocks.download).toHaveBeenCalledWith("org-a/bifrost/documents/doc-a/att-1/rack.png", { location: "docs-content", scope: "org-a" }));
    await waitFor(() => expect(within(alpha).getByAltText("Rack")).toHaveAttribute("src", "blob:rack"));
    expect(document.querySelector("script")).toBeNull();

    // Password metadata is masked; secret columns never render.
    expect(within(alpha).getByText("Firewall admin")).toBeInTheDocument();
    expect(within(alpha).getByText("••••••••")).toBeInTheDocument();
    expect(alpha).not.toHaveTextContent("CIPHER");

    // Every read was scoped to one of the chosen organizations.
    for (const [, options] of mocks.query.mock.calls) expect(["org-a", "org-b"]).toContain(options.where.organization_id);

    fireEvent.click(screen.getByRole("button", { name: "Print / Save as PDF" }));
    expect(print).toHaveBeenCalled();
  });

  it("limits a customer to their own organization", async () => {
    mocks.mode = { kind: "fixed", organizationId: "org-a" };
    mocks.organizations = [{ id: "org-a", name: "Alpha" }];
    render(<RunbookPage />);
    const picker = screen.getByRole("combobox", { name: "Organizations" });
    await waitFor(() => expect(picker).toHaveTextContent("Alpha"));
    expect(picker).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: "Build runbook" }));
    await screen.findByRole("article", { name: "Alpha runbook" });
    expect(screen.queryByRole("article", { name: "Beta runbook" })).not.toBeInTheDocument();
    expect(mocks.query.mock.calls.every(([, options]) => options.where.organization_id === "org-a")).toBe(true);
  });

  it("lets the reader choose which kinds of content to include", async () => {
    render(<RunbookPage />);
    chooseOrganizations("Alpha");
    fireEvent.click(screen.getByText("Passwords (metadata only)"));
    fireEvent.click(screen.getByRole("button", { name: "Build runbook" }));
    const alpha = await screen.findByRole("article", { name: "Alpha runbook" });
    expect(within(alpha).queryByText("Firewall admin")).not.toBeInTheDocument();
    expect(mocks.query.mock.calls.some(([table]) => table === "docs-passwords")).toBe(false);
  });
});
