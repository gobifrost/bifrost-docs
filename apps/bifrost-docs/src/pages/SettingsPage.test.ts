import { describe, expect, it } from "vitest";
import { normalizeSettingsPath } from "./SettingsPage";

describe("settings path aliases", () => {
  it("keeps legacy AI and exports routes available through current settings sections", () => {
    expect(normalizeSettingsPath("/settings/ai")).toBe("/settings/knowledge");
    expect(normalizeSettingsPath("/settings/exports")).toBe("/settings/backup");
    expect(normalizeSettingsPath("/settings/unknown")).toBe("/settings/unknown");
  });
});
