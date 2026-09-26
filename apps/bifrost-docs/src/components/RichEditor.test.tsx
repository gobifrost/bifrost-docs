import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RichEditor } from "./RichEditor";

describe("RichEditor", () => {
  afterEach(cleanup);

  it("renders the toolbar and initial content", async () => {
    const onChange = vi.fn();
    render(<RichEditor label="Content" value="<p>Hello <strong>world</strong></p>" onChange={onChange} />);

    expect(await screen.findByRole("toolbar", { name: "Formatting" })).toBeInTheDocument();
    expect(await screen.findByText("world")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Insert table" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Insert image" })).not.toBeInTheDocument();
  });

  it("offers image upload only when an uploader is provided", async () => {
    const onChange = vi.fn();
    const onImageUpload = vi.fn().mockResolvedValue("bifrost-attachment:img-1");
    render(<RichEditor label="Content" value="<p>Hi</p>" onChange={onChange} onImageUpload={onImageUpload} />);

    expect(await screen.findByRole("button", { name: "Insert image" })).toBeInTheDocument();
  });
});
