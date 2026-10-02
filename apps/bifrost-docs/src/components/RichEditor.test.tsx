import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

  it("uploads pasted image files through the uploader", async () => {
    const onChange = vi.fn();
    const onImageUpload = vi.fn().mockResolvedValue("bifrost-attachment:pasted-1");
    const createObjectURL = vi.fn(() => "blob:mock-preview");
    const original = URL.createObjectURL;
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    try {
      const { container } = render(
        <RichEditor label="Content" value="<p>Paste target</p>" onChange={onChange} onImageUpload={onImageUpload} />,
      );

      const editable = await screen.findByText("Paste target");
      const file = new File(["fake-png-bytes"], "screenshot.png", { type: "image/png" });
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", {
        value: { files: [file], types: ["Files"], getData: () => "" },
      });
      fireEvent(editable.closest(".tiptap") ?? editable, paste);

      await waitFor(() => expect(onImageUpload).toHaveBeenCalledWith(file));
      expect(container.querySelector('img[src^="blob:"]')).not.toBeNull();
    } finally {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: original });
    }
  });

  it("uploads a dropped image once through the uploader", async () => {
    const onChange = vi.fn();
    const onImageUpload = vi.fn().mockResolvedValue("bifrost-attachment:dropped-1");
    const createObjectURL = vi.fn(() => "blob:dropped-preview");
    const original = URL.createObjectURL;
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    try {
      const { container } = render(<RichEditor label="Content" value="<p>Drop target</p>" onChange={onChange} onImageUpload={onImageUpload} />);
      const target = (await screen.findByText("Drop target")).closest(".tiptap")!;
      const originalElementFromPoint = document.elementFromPoint;
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
      const file = new File(["fake-png-bytes"], "dropped.png", { type: "image/png" });
      const drop = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(drop, "dataTransfer", { value: { files: [file], types: ["Files"], getData: () => "" } });
      fireEvent(target, drop);

      await waitFor(() => expect(onImageUpload).toHaveBeenCalledTimes(1));
      expect(onImageUpload).toHaveBeenCalledWith(file);
      expect(container.querySelectorAll('img[src^="blob:"]')).toHaveLength(1);
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: originalElementFromPoint });
    } finally {
      Object.defineProperty(URL, "createObjectURL", { configurable: true, value: original });
    }
  });

  it("rejects unsafe dropped images before upload", async () => {
    const onImageUpload = vi.fn().mockResolvedValue("bifrost-attachment:svg-1");
    render(<RichEditor label="Content" value="<p>Drop target</p>" onChange={vi.fn()} onImageUpload={onImageUpload} />);
    const target = (await screen.findByText("Drop target")).closest(".tiptap")!;
    const originalElementFromPoint = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
    const file = new File(["<svg />"], "unsafe.svg", { type: "image/svg+xml" });
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { files: [file], types: ["Files"], getData: () => "" } });
    try {
      fireEvent(target, drop);
      expect(await screen.findByRole("alert")).toHaveTextContent("PNG, JPEG, GIF, WebP, or AVIF");
      expect(onImageUpload).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: originalElementFromPoint });
    }
  });

  it("ignores pastes without image files", async () => {
    const onChange = vi.fn();
    const onImageUpload = vi.fn().mockResolvedValue("bifrost-attachment:pasted-1");
    render(<RichEditor label="Content" value="<p>Hi</p>" onChange={onChange} onImageUpload={onImageUpload} />);

    const editable = await screen.findByText("Hi");
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { files: [], types: [], getData: () => "" } });
    fireEvent(editable.closest(".tiptap") ?? editable, paste);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onImageUpload).not.toHaveBeenCalled();
  });
});
