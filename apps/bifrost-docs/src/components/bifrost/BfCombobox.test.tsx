import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BfCombobox } from "./BfCombobox";

describe("BfCombobox modal positioning", () => {
  it("keeps an opened listbox in its native dialog top layer", () => {
    render(
      <dialog open>
        <BfCombobox
          label="Destination folder"
          options={[{ value: "folder-1", label: "Destination" }]}
          onValueChange={vi.fn()}
        />
      </dialog>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Destination folder" }));

    expect(screen.getByRole("option", { name: "Destination" }).closest("dialog")).toBe(screen.getByRole("dialog"));
  });
});
