/**
 * `freeRoomsByTypePerNight` is what the channel manager is told it may sell.
 *
 * It reads through the same occupancy loader as the wizard and /rooms, so it
 * has to agree with them about what holds a room: a booking holds its check-in
 * night through the night before check-out, a cancelled one is not asked for at
 * all (the query excludes it), and a property-wide block closes every room. An
 * OTA offered a room the website would refuse is an overbooking; one denied a
 * room the website would sell is lost revenue.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  roomFindMany: vi.fn(),
  bookingFindMany: vi.fn(),
  blockedFindMany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    room: { findMany: h.roomFindMany },
    booking: { findMany: h.bookingFindMany },
    blockedDate: { findMany: h.blockedFindMany },
  },
}));
vi.mock("@/lib/razorpay", () => ({ fetchOrderPaymentState: vi.fn() }));

import { freeRoomsByTypePerNight } from "@/lib/booking-service";
import { dateOnly } from "@/lib/dates";

const day = (s: string) => dateOnly(s);

beforeEach(() => {
  vi.clearAllMocks();
  h.roomFindMany.mockResolvedValue([
    { id: "r101", roomType: "standard" },
    { id: "r102", roomType: "standard" },
    { id: "r105", roomType: "family" },
  ]);
  h.bookingFindMany.mockResolvedValue([]);
  h.blockedFindMany.mockResolvedValue([]);
});

describe("freeRoomsByTypePerNight", () => {
  it("counts every active room as free on an empty calendar", async () => {
    const nights = await freeRoomsByTypePerNight(day("2099-06-01"), day("2099-06-03"));
    expect(nights).toEqual([
      { day: "2099-06-01", free: { standard: 2, family: 1 } },
      { day: "2099-06-02", free: { standard: 2, family: 1 } },
    ]);
  });

  it("takes a room for its nights, and gives it back on the check-out day", async () => {
    h.bookingFindMany.mockResolvedValue([
      { roomId: "r105", checkIn: day("2099-06-01"), checkOut: day("2099-06-02") },
    ]);
    const nights = await freeRoomsByTypePerNight(day("2099-06-01"), day("2099-06-03"));
    expect(nights[0].free.family).toBe(0);
    expect(nights[1].free.family).toBe(1);
  });

  it("reports a sold-out type as 0, not by leaving it out", async () => {
    h.bookingFindMany.mockResolvedValue([
      { roomId: "r101", checkIn: day("2099-06-01"), checkOut: day("2099-06-02") },
      { roomId: "r102", checkIn: day("2099-06-01"), checkOut: day("2099-06-02") },
    ]);
    const [first] = await freeRoomsByTypePerNight(day("2099-06-01"), day("2099-06-02"));
    expect(first.free).toEqual({ standard: 0, family: 1 });
  });

  it("closes every room on a property-wide blocked date", async () => {
    h.blockedFindMany.mockResolvedValue([{ roomId: null, blockDate: day("2099-06-02") }]);
    const nights = await freeRoomsByTypePerNight(day("2099-06-01"), day("2099-06-03"));
    expect(nights[1].free).toEqual({ standard: 0, family: 0 });
    expect(nights[0].free).toEqual({ standard: 2, family: 1 });
  });

  it("asks for the same bookings the website's availability does — held, not cancelled", async () => {
    await freeRoomsByTypePerNight(day("2099-06-01"), day("2099-06-03"));
    const where = h.bookingFindMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ notIn: ["cancelled", "no_show"] });
    expect(where.paymentStatus).toEqual({ notIn: ["failed"] });
    // An unpaid website hold is NOT excluded: the room is held while the guest
    // pays, so the OTAs must not sell it in the meantime.
    expect(where.paymentStatus).not.toEqual({ notIn: ["failed", "pending"] });
  });
});
