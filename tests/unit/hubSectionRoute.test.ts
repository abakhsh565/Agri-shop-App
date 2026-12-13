import { describe, expect, it } from "vitest";
import { hubSectionFromPath } from "@/lib/settingsHub";

/**
 * A hub address that exists must resolve its section.
 *
 * Finance has its own literal route (`/settings/hub/finance`) and therefore no `:sectionId`
 * parameter. The web screen read the missing parameter as "no section" and drew an empty page —
 * the Finance hub on a laptop said "That section does not exist". This guard reads the address
 * instead, so a second literal hub cannot repeat it.
 */
describe("hubSectionFromPath", () => {
  it("finds the section behind the generic parameter route", () => {
    expect(hubSectionFromPath("/admin/settings/hub/whatsapp-orders", "sales")?.id).toBe("sales");
  });

  it("finds a section whose route is literal and carries no parameter", () => {
    expect(hubSectionFromPath("/admin/settings/hub/finance")?.id).toBe("finance");
  });

  it("returns null for an address that names no section", () => {
    expect(hubSectionFromPath("/admin/settings/hub")).toBeNull();
    expect(hubSectionFromPath("/admin/settings", "")).toBeNull();
  });
});
