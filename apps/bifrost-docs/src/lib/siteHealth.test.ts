import { describe, expect, it } from "vitest";
import { ago, compareChecks, daysPhrase, daysUntil, expiryLevel, isStale, type SiteCheck } from "./siteHealth";

const now = Date.parse("2026-12-01T12:00:00Z");
const check = (over: Partial<SiteCheck>): SiteCheck => ({ id: "x", organization_id: "o", type_key: "domains", target_id: "x", status: "ok", ...over });

describe("site health helpers", () => {
  it("counts days and phrases them", () => {
    expect(daysUntil("2026-12-11T12:00:00Z", now)).toBe(10);
    expect(daysPhrase(10)).toBe("in 10 days");
    expect(daysPhrase(-1)).toBe("1 day ago");
    expect(daysPhrase(0)).toBe("today");
    expect(daysUntil(null, now)).toBeNull();
  });
  it("grades expiries like the backend", () => {
    expect(expiryLevel(5, 30, 7)).toBe("critical");
    expect(expiryLevel(20, 30, 7)).toBe("warning");
    expect(expiryLevel(200, 30, 7)).toBe("ok");
    expect(expiryLevel(null, 30, 7)).toBe("unknown");
  });
  it("orders urgent and soon-expiring first", () => {
    const list = [
      check({ id: "ok-late", target_name: "b", cert_expires_at: "2027-06-01T00:00:00Z" }),
      check({ id: "warn", status: "warning", target_name: "z" }),
      check({ id: "ok-soon", target_name: "a", cert_expires_at: "2027-01-01T00:00:00Z" }),
      check({ id: "crit", status: "critical", target_name: "y" }),
      check({ id: "unknown", status: "unknown", target_name: "c" }),
    ].sort(compareChecks);
    expect(list.map((item) => item.id)).toEqual(["crit", "warn", "unknown", "ok-soon", "ok-late"]);
  });
  it("marks tiles stale and describes ages", () => {
    expect(isStale({ updated_at: "2026-11-29T12:00:00Z", stale_after_hours: 36 }, now)).toBe(true);
    expect(isStale({ updated_at: "2026-12-01T06:00:00Z", stale_after_hours: 36 }, now)).toBe(false);
    expect(ago("2026-12-01T09:00:00Z", now)).toBe("3 hours ago");
    expect(ago(undefined, now)).toBe("never");
  });
});
