/**
 * Accommodation GST: nothing until the firm is registered, then 5% up to a
 * ₹7,500 average night and 18% above it (B-101).
 *
 * This file used to test a copy of the formula written inside itself, so the
 * real rate stayed at 12% for over a year after the law changed with every
 * test green. It reads the real function now.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { extraBedNightlyCost, gstPercent } from "@/lib/gst";
import { PROPERTY } from "@/lib/property";

afterEach(() => {
  PROPERTY.gstRegistered = false;
});

describe("not registered", () => {
  it("has no GST at any tariff", () => {
    expect([1000, 7500, 7501, 20000].map(gstPercent)).toEqual([0, 0, 0, 0]);
  });

  it("prices an extra bed at its own rate and nothing more", () => {
    expect(extraBedNightlyCost(7500, 1000)).toBe(1000);
  });
});

describe("registered", () => {
  beforeEach(() => {
    PROPERTY.gstRegistered = true;
  });

  it.each([
    [4500, 5],
    [7500, 5],
    [7501, 18],
    [8500, 18],
  ])("taxes a ₹%i night at %i%%", (nightly, percent) => {
    expect(gstPercent(nightly)).toBe(percent);
  });

  it("counts the whole room's extra tax when a bed crosses the slab (B-88)", () => {
    expect(extraBedNightlyCost(4500, 1000)).toBe(1050);
    expect(extraBedNightlyCost(7500, 1000)).toBe(1000 + 8500 * 0.18 - 7500 * 0.05);
  });
});
