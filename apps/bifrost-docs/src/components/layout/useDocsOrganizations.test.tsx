import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocsOrganizationsProvider, useDocsOrganizations, type DocsOrganizationViewer } from "./useDocsOrganizations";
const mocks = vi.hoisted(() => ({ scope: null as string | null, fetch: vi.fn() }));
vi.mock("bifrost", () => ({ useBifrostContext: () => ({ orgScope: mocks.scope, authedFetch: mocks.fetch }) }));
function Consumer({ name }: { name: string }) {
 const state = useDocsOrganizations(); const navigate = useNavigate();
 return <div><output aria-label={name}>{state.organizationId}:{state.selected?.name ?? "none"}</output><output aria-label={`${name} load`}>{state.loading ? "loading" : "settled"}:{state.error}</output><button onClick={() => state.setOrganizationId("org-2")}>Select {name}</button><button onClick={() => navigate("/org/org-1/documents")}>Route {name}</button><button onClick={() => navigate("/global/documents")}>Global {name}</button></div>;
}
function app(path = "/", viewer?: DocsOrganizationViewer | null) { return render(<MemoryRouter initialEntries={[path]}><DocsOrganizationsProvider viewer={viewer}><Consumer name="header" /><Consumer name="catalog" /></DocsOrganizationsProvider></MemoryRouter>); }
afterEach(cleanup);
beforeEach(() => { localStorage.clear(); mocks.scope = null; mocks.fetch.mockReset().mockResolvedValue({ ok: true, json: async () => [{ id: "org-1", name: "Contoso" }, { id: "org-2", name: "Other" }] }); });
describe("shared Docs organization state", () => {
 it("waits for authenticated identity before requesting the administrator directory", () => {
  app("/", null);
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(screen.getByLabelText("header load")).toHaveTextContent("loading:");
 });
 it("uses the authenticated customer organization when the SDK scope is null", () => {
  app("/org/org-2/documents", { is_superuser: false, organization_id: "org-1" });
  expect(screen.getByLabelText("header")).toHaveTextContent("org-1:Your organization");
  expect(mocks.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Select header"));
  expect(screen.getByLabelText("catalog")).toHaveTextContent("org-1:Your organization");
 });
 it("does not request the administrator directory for an account without an organization", () => {
  app("/", { is_superuser: false, organization_id: null });
  expect(mocks.fetch).not.toHaveBeenCalled();
  expect(screen.getByLabelText("header load")).toHaveTextContent("no assigned organization");
 });
 it("loads once for all consumers and shares selection, route scope, and global scope", async () => {
  app(); await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(1));
  expect(mocks.fetch).toHaveBeenCalledWith("/api/organizations");
  fireEvent.click(screen.getByText("Select header"));
  await waitFor(() => expect(screen.getByLabelText("catalog")).toHaveTextContent("org-2:Other"));
  fireEvent.click(screen.getByText("Route catalog"));
  expect(screen.getByLabelText("header")).toHaveTextContent("org-1:Contoso");
  fireEvent.click(screen.getByText("Global header"));
  expect(screen.getByLabelText("catalog")).toHaveTextContent(":none");
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
 });
 it("uses the fixed customer scope without listing organizations and guards switching", () => {
  mocks.scope = "org-1"; app("/org/org-2/documents");
  expect(screen.getByLabelText("header")).toHaveTextContent("org-1:Your organization");
  expect(screen.getByLabelText("header load")).toHaveTextContent("settled:");
  expect(mocks.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Select header"));
  fireEvent.click(screen.getByText("Global header"));
  expect(screen.getByLabelText("catalog")).toHaveTextContent("org-1:Your organization");
  expect(mocks.fetch).not.toHaveBeenCalled();
 });
});
