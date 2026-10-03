import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";

const scope = vi.hoisted(() => ({ organizationId: "" }));
vi.mock("./layout/useDocsOrganizations", () => ({ useDocsOrganizations: () => scope }));
vi.mock("./DocumentSidebar", () => ({ DocumentSidebar: () => <nav aria-label="Document folders" /> }));
import { DocumentWorkspace } from "./DocumentWorkspace";

function Draft() {
  const [value, setValue] = useState("");
  return <input aria-label="Draft content" value={value} onChange={event => setValue(event.target.value)} />;
}
const workspace = () => <MemoryRouter><DocumentWorkspace canWrite><Draft /></DocumentWorkspace></MemoryRouter>;
afterEach(() => { cleanup(); scope.organizationId = ""; localStorage.clear(); });

describe("document workspace", () => {
  it("preserves an unsaved draft when verified organization navigation becomes available", () => {
    const view = render(workspace());
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Unsaved runbook" } });
    scope.organizationId = "org-1";
    view.rerender(workspace());
    expect(screen.getByRole("navigation", { name: "Document folders" })).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("Unsaved runbook");
  });

  it("resizes with the keyboard within readable bounds and retains the chosen width on return", () => {
    scope.organizationId = "org-1";
    const view = render(workspace());
    const resize = screen.getByRole("separator", { name: "Resize document navigation" });
    fireEvent.keyDown(resize, { key: "End" });
    fireEvent.keyDown(resize, { key: "ArrowRight" });
    expect(resize).toHaveAttribute("aria-valuenow", "480");
    fireEvent.keyDown(resize, { key: "Home" });
    fireEvent.keyDown(resize, { key: "ArrowLeft" });
    expect(resize).toHaveAttribute("aria-valuenow", "180");
    fireEvent.keyDown(resize, { key: "ArrowRight" });
    view.unmount();
    render(workspace());
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "200");
  });
});
