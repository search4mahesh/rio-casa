/**
 * The wizard used to compute `pricePerNight × nights` client-side and label it
 * "Total Amount". The server prices through `quoteStay` → `applyGst`, adding
 * GST and any weekend markup, so the guest approved one number and
 * Razorpay opened for another. This endpoint is where the summary screen now
 * gets its figures — it has to agree with what the booking will actually cost.
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import { PROPERTY } from "@/lib/property";

// These figures are the registered firm's; see booking-service.test.ts for what
// an unregistered one charges (B-101).
beforeAll(() => { PROPERTY.gstRegistered = true; });
afterAll(() => { PROPERTY.gstRegistered = false; });
import { NextRequest } from "next/server";

// The route prices through `priceRooms`, which reads the rooms with `findMany`
// — a party takes several, and asking for them one at a time would be a pool
// connection each.
const { mockRoomFindMany, mockRoomFindUnique, mockRatePlanFindFirst } = vi.hoisted(() => ({
  mockRoomFindMany: vi.fn(),
  // `resolveSingleRoom` reads the one named room for its capacity (B-89).
  mockRoomFindUnique: vi.fn(),
  mockRatePlanFindFirst: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    room: { findMany: mockRoomFindMany, findUnique: mockRoomFindUnique },
    ratePlan: { findFirst: mockRatePlanFindFirst },
  },
}));

vi.mock("@/lib/razorpay", () => ({
  fetchOrderPaymentState: vi.fn(),
}));

import { GET } from "@/app/api/booking/quote/route";

function get(params: Record<string, string>) {
  const url = new URL("http://localhost/api/booking/quote");
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  return new NextRequest(url.toString());
}

const room = {
  id: "r1",
  name: "Deluxe Room",
  roomType: "deluxe",
  pricePerNight: 5000,
  maxGuests: 2,
  isActive: true,
  extraBed: true,
  // The room's own tariff, used when no rate plan covers the stay. Selecting a
  // room without it prices every rollaway at ₹0 (B-57).
  extraBedRate: 1200,
};

beforeEach(() => {
  mockRoomFindMany.mockReset().mockResolvedValue([room]);
  mockRoomFindUnique.mockReset().mockResolvedValue(room);
  mockRatePlanFindFirst.mockReset().mockResolvedValue(null);
});

describe("GET /api/booking/quote", () => {
  it("returns a total that includes GST, not the bare room rate", async () => {
    // Mon 17 → Wed 19 Aug 2026: two weeknights, no rate plan.
    const res = await GET(get({ roomId: "r1", checkIn: "2026-08-17", checkOut: "2026-08-19" }));
    expect(res.status).toBe(200);

    const { data } = await res.json();
    expect(data.nights).toBe(2);
    expect(data.subtotal).toBe(10000);
    // avg nightly 5000 ≤ 7500 → 5% (CGST 2.5 + SGST 2.5)
    expect(data.cgstAmount).toBe(250);
    expect(data.sgstAmount).toBe(250);
    expect(data.taxAmount).toBe(500);
    expect(data.totalAmount).toBe(10500);

    // The bug in one assertion: the old client-side figure was the subtotal.
    expect(data.totalAmount).not.toBe(data.subtotal);
  });

  it("applies the 18% slab above ₹7,500 a night", async () => {
    mockRoomFindMany.mockResolvedValueOnce([{ ...room, pricePerNight: 9000 }]);

    const res = await GET(get({ roomId: "r1", checkIn: "2026-08-17", checkOut: "2026-08-18" }));
    const { data } = await res.json();

    expect(data.subtotal).toBe(9000);
    expect(data.cgstAmount).toBe(810);
    expect(data.totalAmount).toBe(10620);
  });

  it("includes the rate plan's weekend markup", async () => {
    mockRatePlanFindFirst.mockResolvedValueOnce({
      id: "rp1",
      baseRate: 5000,
      extraBedRate: 800,
      weekendMarkup: 20,
      priority: 1,
    });

    // Fri 21 → Sun 23 Aug 2026: Friday and Saturday nights, both marked up.
    const res = await GET(get({ roomId: "r1", checkIn: "2026-08-21", checkOut: "2026-08-23" }));
    const { data } = await res.json();

    expect(data.nights).toBe(2);
    expect(data.subtotal).toBe(12000); // 5000 × 1.2 × 2
  });

  it("charges the extra bed from the rate plan when asked", async () => {
    mockRatePlanFindFirst.mockResolvedValueOnce({
      id: "rp1",
      baseRate: 5000,
      extraBedRate: 800,
      weekendMarkup: 0,
      priority: 1,
    });

    const res = await GET(
      get({ roomId: "r1", checkIn: "2026-08-17", checkOut: "2026-08-18", extraBed: "true" })
    );
    const { data } = await res.json();

    expect(data.subtotal).toBe(5800);
  });

  it("rejects a checkout on or before the checkin", async () => {
    const res = await GET(get({ roomId: "r1", checkIn: "2026-08-19", checkOut: "2026-08-17" }));
    expect(res.status).toBe(400);
  });

  it("rejects a malformed date rather than pricing a NaN stay", async () => {
    const res = await GET(get({ roomId: "r1", checkIn: "17-08-2026", checkOut: "2026-08-19" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/YYYY-MM-DD/);
  });

  it("returns 404 for an unknown room", async () => {
    mockRoomFindUnique.mockResolvedValueOnce(null);
    const res = await GET(get({ roomId: "nope", checkIn: "2026-08-17", checkOut: "2026-08-19" }));
    expect(res.status).toBe(404);
  });

  it("returns 404 for a deactivated room", async () => {
    // `priceRooms` filters on isActive in the query, so a deactivated room simply
    // is not returned.
    mockRoomFindUnique.mockResolvedValueOnce({ ...room, isActive: false });
    const res = await GET(get({ roomId: "r1", checkIn: "2026-08-17", checkOut: "2026-08-19" }));
    expect(res.status).toBe(404);
  });

  // B-89: the `roomId` form skipped the capacity check the `rooms` form makes,
  // so a two-bed room was quoted for 40 with `capacity: null`.
  it("refuses a party the one room cannot sleep", async () => {
    const res = await GET(
      get({ roomId: "r1", checkIn: "2026-08-17", checkOut: "2026-08-18", guests: "40" })
    );
    expect(res.status).toBe(400);
    expect(mockRoomFindMany).not.toHaveBeenCalled();
  });

  it("adds the extra bed the headcount needs and reports the capacity", async () => {
    // Sleeps 2, +1 with the rollaway: a party of 3 needs it, unasked.
    const res = await GET(
      get({ roomId: "r1", checkIn: "2026-08-17", checkOut: "2026-08-18", guests: "3" })
    );
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.capacity).toBe(3);
    expect(data.extraBeds).toBe(1);
    expect(data.subtotal).toBe(5000 + 1200);
  });
});
