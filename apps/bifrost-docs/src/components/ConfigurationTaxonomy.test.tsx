import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfigurationTaxonomyAdmin } from "./ConfigurationTaxonomy";

const mocks = vi.hoisted(() => ({ query: vi.fn(), subscribe: vi.fn(() => vi.fn()), update: vi.fn(), insert: vi.fn(), delete: vi.fn() }));
vi.mock("bifrost", () => ({ tables: mocks }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => { resolve = next; });
  return { promise, resolve };
}

describe("ConfigurationTaxonomyAdmin", () => {
  it("does not publish a delayed previous-organization response", async () => {
    const organizationA = deferred<{ table_id: string; documents: Array<{ id: string; data: { name: string } }> }>();
    mocks.query.mockImplementationOnce(() => organizationA.promise).mockResolvedValueOnce({ table_id: "table-b", documents: [{ id: "b", data: { name: "Organization B type" } }] });
    const view = render(<ConfigurationTaxonomyAdmin organizationId="org-a" hideHeader />);
    view.rerender(<ConfigurationTaxonomyAdmin organizationId="org-b" hideHeader />);
    expect(await screen.findByText("Organization B type")).toBeTruthy();

    organizationA.resolve({ table_id: "table-a", documents: [{ id: "a", data: { name: "Organization A type" } }] });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByText("Organization A type")).toBeNull();
  });
});
