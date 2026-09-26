import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  viewer: { is_superuser: false, roles: [] as string[] },
  mutate: vi.fn(),
  query: vi.fn(),
  get: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
}));

vi.mock("bifrost", () => ({
  BifrostHeader: ({ title, action }: { title: string; action: React.ReactNode }) => <header><h1>{title}</h1>{action}</header>,
  FileAccessDeniedError: class FileAccessDeniedError extends Error {},
  FilePolicyError: class FilePolicyError extends Error {},
  TableAccessDeniedError: class TableAccessDeniedError extends Error {},
  files: { download: vi.fn(), upload: vi.fn(), delete: vi.fn() },
  tables: { query: mocks.query, get: mocks.get, insert: mocks.insert, update: mocks.update, delete: mocks.delete },
  useBifrostContext: () => ({ authedFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => mocks.viewer }) }),
  useWorkflowMutation: (reference: string) => ({ loading: false, mutate: (values: unknown) => mocks.mutate(reference, values) }),
  useWorkflowQuery: () => ({ data: undefined, loading: false, error: null, refresh: vi.fn() }),
}));

vi.mock("./components/bifrost/BfDialog", () => ({
  BfDialog: ({ open, title, description, children, footer }: { open: boolean; title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode }) => open ? <section role="dialog" aria-label={title}><h2>{title}</h2>{description ? <p>{description}</p> : null}{children}{footer}</section> : null,
}));

import App from "./App";

const draft = { id: "document-1", data: { name: "Draft runbook", content: "Draft content", source_system: "bifrost", status: "draft", organization_id: "org-1", restricted: false } };

function renderApp(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
}

describe("Bifrost Docs write access and confirmations", () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.viewer = { is_superuser: false, roles: [] };
    mocks.mutate.mockReset().mockResolvedValue({});
    mocks.query.mockReset().mockResolvedValue({ documents: [], total: 0 });
    mocks.get.mockReset().mockResolvedValue(draft);
    mocks.insert.mockReset().mockResolvedValue({ id: "new-record" });
    mocks.update.mockReset().mockResolvedValue({});
    mocks.delete.mockReset().mockResolvedValue({});
  });

  it("keeps browsing available to readers while hiding write controls", async () => {
    mocks.query.mockImplementation(async (table: string) => table === "docs-attachments"
      ? { documents: [{ id: "attachment-1", data: { file_name: "evidence.pdf", content_type: "application/pdf", size_bytes: 1024 } }], total: 1 }
      : table === "docs-relationships"
        ? { documents: [{ id: "relationship-1", data: { target_type: "documents", target_source_id: "related-1", relationship_type: "related" } }], total: 1 }
        : { documents: [], total: 0 });
    renderApp("/documents/document-1");

    await screen.findByRole("heading", { name: "Draft runbook" });
    await screen.findByText("documents · related-1");

    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add related item" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Attachments" })).toBeInTheDocument();
  });

  it("lists migrated attachments on non-document records without upload controls", async () => {
    mocks.viewer = { is_superuser: false, roles: ["Bifrost Docs Editor"] };
    mocks.get.mockResolvedValue({ id: "config-1", data: { name: "NETBIRD", source_system: "itglue", organization_id: "org-1", restricted: false } });
    mocks.query.mockImplementation(async (table: string) => table === "docs-attachments"
      ? { documents: [{ id: "attachment-9", data: { file_name: "example.pem", content_type: "application/x-pem", size_bytes: 19419 } }], total: 1 }
      : { documents: [], total: 0 });
    renderApp("/configurations/config-1");

    await screen.findByRole("heading", { name: "NETBIRD" });
    expect(await screen.findByText("example.pem")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /upload attachment/i })).not.toBeInTheDocument();
  });

  it("hides catalog creation from readers", async () => {
    renderApp("/browse?type=documents");

    await screen.findByRole("heading", { name: "Browse and manage records" });
    expect(screen.queryByRole("button", { name: "New Document" })).not.toBeInTheDocument();
  });

  it("renders the dashboard with quick links and counts", async () => {    mocks.query.mockImplementation(async () => ({ documents: [], total: 7 }));
    renderApp("/");

    await screen.findByRole("heading", { name: "Dashboard" });
    const main = screen.getByRole("main");
    const { getByRole, getAllByText } = within(main);
    expect(getByRole("link", { name: /Documents/ })).toHaveAttribute("href", "/browse?type=documents");
    expect(getAllByText("7")[0]).toBeInTheDocument();
  });

  it("filters documents by folder from the folder tree", async () => {    mocks.query.mockImplementation(async (table: string) => {
      if (table === "docs-document-folders") {
        return { documents: [{ id: "folder-1", data: { name: "Runbooks", parent_id: "" } }], total: 1 };
      }
      return { documents: [{ id: "doc-1", data: { name: "Network runbook", folder_id: "folder-1", source_system: "itglue" } }], total: 1 };
    });
    renderApp("/browse?type=documents");

    await screen.findByText("Runbooks");
    expect(screen.getByRole("button", { name: "All documents" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Runbooks" }));
    await waitFor(() => {
      expect(mocks.query).toHaveBeenCalledWith(
        "docs-documents",
        expect.objectContaining({ where: expect.objectContaining({ folder_id: "folder-1" }) }),
      );
    });
  });

  it("shows flexible asset type cards before choosing a type", async () => {
    mocks.query.mockImplementation(async (table: string) => {
      if (table === "docs-flexible-asset-types") {
        return { documents: [{ id: "type-1", data: { name: "Active Directory", fields: [] } }], total: 1 };
      }
      return { documents: [], total: 0 };
    });
    renderApp("/browse?type=flexible-assets");

    await screen.findByText("Active Directory");
    fireEvent.click(screen.getByRole("button", { name: /Active Directory/ }));
    await waitFor(() => {
      expect(mocks.query).toHaveBeenCalledWith(
        "docs-flexible-assets",
        expect.objectContaining({ where: expect.objectContaining({ flexible_asset_type_id: "type-1" }) }),
      );
    });
  });

  it("confirms a selected document archive before invoking the native-only bulk workflow", async () => {
    mocks.viewer = { is_superuser: false, roles: ["Bifrost Docs Administrator"] };
    mocks.query.mockImplementation(async (table: string) => table === "docs-documents"
      ? { documents: [
        { id: "native-document", data: { name: "Native runbook", source_system: "bifrost", archived: false } },
        { id: "source-document", data: { name: "Imported runbook", source_system: "itglue", archived: false } },
      ], total: 2 }
      : { documents: [], total: 0 });
    renderApp("/browse?type=documents");

    await screen.findByText("Native runbook");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select row native-document" }));
    expect(screen.getByRole("checkbox", { name: "Select row source-document" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Archive selected" }));

    const confirmation = await screen.findByRole("dialog", { name: "Archive selected documents?" });
    expect(mocks.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Archive 1 document" }));
    expect(mocks.mutate).toHaveBeenCalledWith(
      "functions/document_mutations.py::docs_bulk_archive_documents",
      { document_ids: ["native-document"] },
    );
  });

  it("does not expose bulk actions for password metadata", async () => {
    mocks.viewer = { is_superuser: false, roles: ["Bifrost Docs Administrator"] };
    mocks.query.mockImplementation(async (table: string) => table === "docs-passwords"
      ? { documents: [
        { id: "password-metadata", data: { name: "VPN account", username: "operator" } },
      ], total: 1 }
      : { documents: [], total: 0 });
    renderApp("/browse?type=passwords");

    await screen.findByText("VPN account");
    expect(screen.queryByRole("button", { name: "Archive selected" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Select row password-metadata" })).not.toBeInTheDocument();
  });

  it("requires an explicit confirmation before publishing a native draft", async () => {
    mocks.viewer = { is_superuser: false, roles: ["Bifrost Docs Administrator"] };
    renderApp("/documents/document-1");

    await screen.findByRole("button", { name: "Publish draft" });
    fireEvent.click(screen.getByRole("button", { name: "Publish draft" }));

    const confirmation = await screen.findByRole("dialog", { name: "Publish draft?" });
    expect(mocks.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Publish draft" }));
    expect(mocks.mutate).toHaveBeenCalledWith("functions/authoring.py::docs_publish_draft", { document_id: "document-1", confirmed: true });
  });

  it("confirms attachment deletion before invoking its cleanup workflow", async () => {
    mocks.viewer = { is_superuser: false, roles: ["Bifrost Docs Editor"] };
    mocks.query.mockImplementation(async (table: string) => table === "docs-attachments"
      ? { documents: [{ id: "attachment-1", data: { file_name: "evidence.pdf", content_type: "application/pdf", size_bytes: 1024 } }], total: 1 }
      : { documents: [], total: 0 });
    renderApp("/documents/document-1");

    const attachment = (await screen.findByText("evidence.pdf")).closest("li");
    expect(attachment).not.toBeNull();
    fireEvent.click(within(attachment!).getByRole("button", { name: "Delete" }));

    const confirmation = await screen.findByRole("dialog", { name: "Delete attachment?" });
    expect(mocks.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Delete attachment" }));
    expect(mocks.mutate).toHaveBeenCalledWith("functions/attachments.py::docs_delete_attachment", { attachment_id: "attachment-1" });
  });

  it("confirms relationship removal before deleting the mapping", async () => {
    mocks.viewer = { is_superuser: false, roles: ["Bifrost Docs Editor"] };
    mocks.query.mockImplementation(async (table: string) => table === "docs-relationships"
      ? { documents: [{ id: "relationship-1", data: { target_type: "documents", target_source_id: "related-1", relationship_type: "related" } }], total: 1 }
      : { documents: [], total: 0 });
    renderApp("/documents/document-1");

    const relationship = (await screen.findByText("documents · related-1")).closest("li");
    expect(relationship).not.toBeNull();
    fireEvent.click(within(relationship!).getByRole("button", { name: "Remove" }));

    const confirmation = await screen.findByRole("dialog", { name: "Remove related item?" });
    expect(mocks.delete).not.toHaveBeenCalled();
    fireEvent.click(within(confirmation).getByRole("button", { name: "Remove relationship" }));
    expect(mocks.delete).toHaveBeenCalledWith("docs-relationships", "relationship-1");
  });

  it("renders the global view with cross-organization cards", async () => {
    mocks.query.mockImplementation(async () => ({ documents: [], total: 4 }));
    renderApp("/global");

    await screen.findByRole("heading", { name: "Global view" });
    expect(screen.getAllByText("4")[0]).toBeInTheDocument();
  });

  it("renders the organization directory", async () => {
    renderApp("/organizations");

    await screen.findByRole("heading", { name: "Organizations" });
    expect(screen.getByPlaceholderText("Search organizations...")).toBeInTheDocument();
  });

  it("renders settings sections for administrators", async () => {
    mocks.viewer = { is_superuser: false, roles: ["Bifrost Docs Administrator"] };
    renderApp("/settings");

    await screen.findByRole("heading", { name: "Settings" });
    expect(screen.getByRole("link", { name: "Knowledge & agent" })).toHaveAttribute("href", "/settings/knowledge");
  });
});
