import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ mutate: new Map<string, ReturnType<typeof vi.fn>>() }));
vi.mock("bifrost", () => ({
  tables: { query: vi.fn().mockResolvedValue({ documents: [] }) },
  useWorkflowMutation: (reference: string) => ({ loading: false, mutate: mocks.mutate.get(reference) ?? vi.fn() }),
}));
vi.mock("@/components/layout/useDocsOrganizations", () => ({
  useDocsOrganizations: () => ({ organizations: [{ id: "org-a", name: "Alpha" }, { id: "org-b", name: "Beta" }] }),
}));

import { STAFF_WORKFLOWS, StaffAccessSettings, type StaffMember } from "./StaffAccessSettings";

const staff: StaffMember[] = [
  { id: "admin-1", name: "Avery Admin", role: "Bifrost Docs Administrator", unlimited: true, type_keys: null, organization_ids: null },
  { id: "tech-1", name: "Taylor Tech", role: "Bifrost Docs Editor", unlimited: false, type_keys: null, organization_ids: null },
  { id: "reader-1", name: "Riley Reader", role: "Bifrost Docs Reader", unlimited: false, type_keys: ["documents"], organization_ids: ["org-a"] },
];

beforeEach(() => {
  mocks.mutate.clear();
  mocks.mutate.set(STAFF_WORKFLOWS.overview, vi.fn().mockResolvedValue({ staff }));
  mocks.mutate.set(STAFF_WORKFLOWS.set, vi.fn().mockResolvedValue({}));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Staff access settings", () => {
  it("shows administrators as unlimited and summarises limits", async () => {
    render(<StaffAccessSettings />);
    const admin = (await screen.findByText("Avery Admin")).closest("li")!;
    expect(within(admin).getByText("Everything")).toBeInTheDocument();
    expect(within(admin).queryByRole("button", { name: /Edit access/ })).not.toBeInTheDocument();
    expect(within(screen.getByText("Taylor Tech").closest("li")!).getByText("All record types · All organizations")).toBeInTheDocument();
    expect(within(screen.getByText("Riley Reader").closest("li")!).getByText("Documents · Alpha")).toBeInTheDocument();
  });

  it("saves a record-type limit and leaves organizations unlimited", async () => {
    render(<StaffAccessSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit access for Taylor Tech" }));
    fireEvent.click(screen.getByRole("switch", { name: "Limit record types" }));
    fireEvent.click(screen.getByLabelText("Documents"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mocks.mutate.get(STAFF_WORKFLOWS.set)).toHaveBeenCalledWith({ user_id: "tech-1", type_keys: ["documents"], organization_ids: null }));
    expect(await screen.findByText("Access saved for Taylor Tech.")).toBeInTheDocument();
  });
});
