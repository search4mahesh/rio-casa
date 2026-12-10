/**
 * What the desk still has to take — the Today screen's "Collect ₹…" chip and
 * the month's in-hand / to-collect split both read this one rule.
 */
import { describe, it, expect } from "vitest";
import { amountToCollect } from "@/lib/booking-balance";

const base = { totalAmount: 7500, paymentStatus: "pending", source: "website", payAtHotel: false };

describe("amountToCollect", () => {
  it("is the whole total for an unpaid direct booking", () => {
    expect(amountToCollect(base)).toBe(7500);
  });

  it("is nothing once paid, by card, cash or on the house", () => {
    for (const paymentStatus of ["paid", "cash", "complimentary"]) {
      expect(amountToCollect({ ...base, paymentStatus })).toBe(0);
    }
  });

  it("is nothing for a prepaid OTA booking — the guest paid the channel (B-35)", () => {
    expect(amountToCollect({ ...base, source: "booking_com" })).toBe(0);
  });

  it("is the total for a pay-at-hotel OTA booking — nobody has paid yet (B-83)", () => {
    expect(amountToCollect({ ...base, source: "booking_com", payAtHotel: true })).toBe(7500);
  });

  it("takes off a deposit already recorded, and never goes negative", () => {
    expect(amountToCollect({ ...base, source: "walkin", paidSoFar: 2000 })).toBe(5500);
    expect(amountToCollect({ ...base, source: "walkin", paidSoFar: 9000 })).toBe(0);
  });
});
