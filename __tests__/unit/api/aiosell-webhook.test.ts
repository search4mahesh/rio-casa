/**
 * POST /api/channel/aiosell — OTA reservations arriving from AioSell.
 *
 * What a guest who booked on Booking.com, and the desk that has to receive
 * them, actually get: a room on our calendar exactly once, a cancellation that
 * frees it, and — when no room can be found — a recorded problem in front of
 * staff rather than a log line or a refusal AioSell would give up retrying.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  findGroup: vi.fn(),
  groupUpdate: vi.fn(),
  logCreate: vi.fn(),
  logFindFirst: vi.fn(),
  logUpdateMany: vi.fn(),
  bookingUpdateMany: vi.fn(),
  bookingUpdate: vi.fn(),
  auditCreate: vi.fn(),
  getAvailableRooms: vi.fn(),
  createGroupBooking: vi.fn(),
  releaseRoomsHolding: vi.fn(),
  recalcGuestTotals: vi.fn(),
  announce: vi.fn(),
}));

vi.mock("@/lib/prisma", () => {
  const client = {
    bookingGroup: { findUnique: m.findGroup, update: m.groupUpdate },
    channelSyncLog: { create: m.logCreate, findFirst: m.logFindFirst, updateMany: m.logUpdateMany },
    booking: { updateMany: m.bookingUpdateMany, update: m.bookingUpdate },
    auditLog: { create: m.auditCreate },
    $transaction: vi.fn(async (arg: unknown) =>
      typeof arg === "function" ? (arg as (tx: unknown) => unknown)(client) : Promise.all(arg as unknown[])
    ),
  };
  return { prisma: client };
});

vi.mock("@/lib/booking-service", () => ({
  getAvailableRooms: m.getAvailableRooms,
  createGroupBooking: m.createGroupBooking,
  releaseRoomsHolding: m.releaseRoomsHolding,
  recalcGuestTotals: m.recalcGuestTotals,
  announceInventoryChange: m.announce,
  freeRoomsByTypePerNight: vi.fn().mockResolvedValue([]),
}));

import { POST } from "@/app/api/channel/aiosell/route";
import { dateOnly, addDays, today, toDayString } from "@/lib/dates";

const ENV = {
  AIOSELL_PARTNER_ID: "rio-pms",
  AIOSELL_HOTEL_CODE: "rio-casa",
  AIOSELL_API_USER: "api-user",
  AIOSELL_API_PASSWORD: "api-pass",
  AIOSELL_ROOM_CODES: "standard=STD,family=FAM",
  AIOSELL_WEBHOOK_USER: "aiosell",
  AIOSELL_WEBHOOK_PASSWORD: "hook-secret",
};
const AUTH = `Basic ${Buffer.from("aiosell:hook-secret").toString("base64")}`;

const CHECKIN = toDayString(addDays(today(), 30));
const CHECKOUT = toDayString(addDays(today(), 32));

function req(body: unknown, auth: string | null = AUTH) {
  return new NextRequest("http://localhost/api/channel/aiosell", {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify(body),
  });
}

function bookPayload(overrides: Record<string, unknown> = {}) {
  return {
    action: "book",
    hotelCode: "rio-casa",
    channel: "Booking.com",
    bookingId: "BDC-555",
    cmBookingId: "AIO-1",
    bookedOn: "2026-12-01 10:00:00",
    checkin: CHECKIN,
    checkout: CHECKOUT,
    segment: "OTA",
    specialRequests: "Late arrival",
    pah: false,
    amount: { amountAfterTax: 10080, amountBeforeTax: 9000, tax: 1080, currency: "INR" },
    guest: { firstName: "Asha", lastName: "Rao", email: "asha@example.com", phone: "9988776655" },
    rooms: [{ roomCode: "STD", occupancy: { adults: 2, children: 0 }, prices: [{ date: CHECKIN, sellRate: 4500 }] }],
    creditCard: { cardNumber: "ENCRYPTED-4111111111111111", cvv: "ENCRYPTED-123" },
    ...overrides,
  };
}

const room = (id: string, roomType: string, maxGuests = 2, extraBed = true) => ({ id, roomType, maxGuests, extraBed });

beforeEach(() => {
  Object.assign(process.env, ENV);
  for (const fn of Object.values(m)) fn.mockReset();
  m.findGroup.mockResolvedValue(null);
  m.logCreate.mockResolvedValue({});
  m.logFindFirst.mockResolvedValue(null);
  m.logUpdateMany.mockResolvedValue({ count: 0 });
  m.auditCreate.mockResolvedValue({});
  m.bookingUpdateMany.mockResolvedValue({ count: 1 });
  m.groupUpdate.mockResolvedValue({});
  m.getAvailableRooms.mockResolvedValue([room("r101", "standard"), room("r105", "family", 4)]);
  m.createGroupBooking.mockResolvedValue({ success: true, group: { id: "g1", groupNumber: "BK-1" } });
});

afterEach(() => {
  for (const key of Object.keys(ENV)) delete process.env[key];
});

describe("who may call it", () => {
  it("fails shut with 503 when the webhook credentials are not set", async () => {
    delete process.env.AIOSELL_WEBHOOK_PASSWORD;
    const res = await POST(req(bookPayload()));
    expect(res.status).toBe(503);
    expect(m.createGroupBooking).not.toHaveBeenCalled();
  });

  it("refuses a wrong or missing password", async () => {
    const wrong = `Basic ${Buffer.from("aiosell:guess").toString("base64")}`;
    expect((await POST(req(bookPayload(), wrong))).status).toBe(401);
    expect((await POST(req(bookPayload(), null))).status).toBe(401);
    expect(m.createGroupBooking).not.toHaveBeenCalled();
  });

  it("refuses a reservation for a different hotel", async () => {
    const res = await POST(req(bookPayload({ hotelCode: "someone-else" })));
    expect(res.status).toBe(400);
    expect(m.createGroupBooking).not.toHaveBeenCalled();
  });

  it("rejects a malformed reservation with a 400 and a readable message", async () => {
    const res = await POST(req(bookPayload({ checkin: "2027-02-30" })));
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
  });
});

describe("a new OTA booking", () => {
  it("books a room of the mapped type at the OTA's price, through createGroupBooking", async () => {
    const res = await POST(req(bookPayload()));
    expect(res.status).toBe(200);
    // AioSell's documented reply to a book is "Reservation Updated Successfully".
    expect(await res.json()).toEqual({ success: true, message: "Reservation Updated Successfully" });

    const input = m.createGroupBooking.mock.calls[0][0];
    expect(input.rooms).toEqual([{ roomId: "r101", extraBed: false }]);
    expect(input.checkIn).toEqual(dateOnly(CHECKIN));
    expect(input.checkOut).toEqual(dateOnly(CHECKOUT));
    expect(input.source).toBe("booking_com");
    expect(input.sourceBookingId).toBe("BDC-555");
    expect(input.groupSourceBookingId).toBe("BDC-555");
    // What the guest paid the OTA, not our tariff.
    expect(input.channelPricing).toEqual([{ totalAmount: 10080, taxAmount: 1080 }]);
    expect(input.guestName).toBe("Asha Rao");
    expect(input.specialRequests).toContain("Booking.com booking BDC-555");
    expect(input.specialRequests).toContain("Late arrival");
  });

  it("puts a party of three in a room that takes an extra bed", async () => {
    await POST(req(bookPayload({ rooms: [{ roomCode: "STD", occupancy: { adults: 3, children: 0 } }] })));
    expect(m.createGroupBooking.mock.calls[0][0].rooms).toEqual([{ roomId: "r101", extraBed: true }]);
  });

  it("does not merge OTA guests with a masked phone into one directory entry", async () => {
    await POST(req(bookPayload({ guest: { firstName: "Asha", phone: "XXXXXX" } })));
    expect(m.createGroupBooking.mock.calls[0][0].guestPhone).toBe("ota:booking_com:BDC-555");
  });

  it("tells the desk who collects: pah true = at the hotel, false = prepaid to the OTA", async () => {
    await POST(req(bookPayload({ pah: true })));
    expect(m.createGroupBooking.mock.calls[0][0].specialRequests).toContain("PAY AT HOTEL");
    // …and recorded, so reconciliation leaves it out until the desk collects (B-83).
    expect(m.createGroupBooking.mock.calls[0][0].payAtHotel).toBe(true);
    m.createGroupBooking.mockClear();
    m.findGroup.mockResolvedValue(null);
    await POST(req(bookPayload({ bookingId: "BDC-556", pah: false })));
    const notes = m.createGroupBooking.mock.calls[0][0].specialRequests;
    expect(notes).not.toContain("PAY AT HOTEL");
    expect(notes).toContain("Prepaid to Booking.com");
    expect(m.createGroupBooking.mock.calls[0][0].payAtHotel).toBe(false);
  });

  it("says nothing about payment when pah is missing, rather than guessing", async () => {
    const { pah: _omit, ...withoutPah } = bookPayload();
    await POST(req(withoutPah));
    const notes = m.createGroupBooking.mock.calls[0][0].specialRequests;
    expect(notes).not.toMatch(/PAY AT HOTEL|Prepaid/);
  });

  it("accepts a booking whose OTA withheld every guest detail", async () => {
    // AioSell: every guest.* field is optional; never reject a booking for it.
    const res = await POST(req(bookPayload({ guest: null, rooms: [{ roomCode: "STD", rateplanCode: "executive-d-ep", occupancy: { adults: 2, children: 0 } }] })));
    expect(res.status).toBe(200);
    const input = m.createGroupBooking.mock.calls[0][0];
    expect(input.guestName).toBe("OTA guest");
    expect(input.guestEmail).toBe("");
    expect(input.guestPhone).toBe("ota:booking_com:BDC-555");
  });

  it("never writes card details anywhere", async () => {
    await POST(req(bookPayload()));
    const written = JSON.stringify([
      ...m.logCreate.mock.calls,
      ...m.createGroupBooking.mock.calls,
      ...m.auditCreate.mock.calls,
    ]);
    expect(written).not.toMatch(/4111|cvv|creditCard/i);
  });
});

describe("the same booking delivered twice", () => {
  it("does not book a second room when the reservation is already recorded", async () => {
    m.findGroup.mockResolvedValue({ id: "g1", groupNumber: "BK-1", bookings: [] });
    const res = await POST(req(bookPayload()));
    expect(res.status).toBe(200);
    expect(m.createGroupBooking).not.toHaveBeenCalled();
  });

  it("treats losing the unique index to a concurrent delivery as a duplicate, not a failure", async () => {
    m.createGroupBooking.mockResolvedValue({ success: false, error: "taken", errorCode: "ROOM_NOT_AVAILABLE" });
    m.findGroup
      .mockResolvedValueOnce(null) // before booking
      .mockResolvedValue({ id: "g1", groupNumber: "BK-1", bookings: [] }); // the other delivery won
    const res = await POST(req(bookPayload()));
    expect(res.status).toBe(200);
    expect(m.logCreate.mock.calls.some(([a]) => a.data.status === "needs_attention")).toBe(false);
  });
});

describe("an OTA booking with no room to put it in", () => {
  it("is accepted (200, so AioSell stops retrying) and recorded for staff", async () => {
    m.getAvailableRooms.mockResolvedValue([room("r105", "family", 4)]); // no standard free
    const res = await POST(req(bookPayload()));
    expect(res.status).toBe(200);
    expect(m.createGroupBooking).not.toHaveBeenCalled();

    const attention = m.logCreate.mock.calls.find(([a]) => a.data.status === "needs_attention")![0].data;
    expect(attention.errorMessage).toContain("No standard room is free");
    expect(attention.payload.bookingId).toBe("BDC-555");
  });

  it("is recorded once, however many times it is re-read", async () => {
    m.getAvailableRooms.mockResolvedValue([]);
    m.logFindFirst.mockResolvedValue({ id: "already-there" });
    await POST(req(bookPayload()));
    expect(m.logCreate.mock.calls.some(([a]) => a.data.status === "needs_attention")).toBe(false);
  });

  it("records a room code nobody mapped instead of guessing a room", async () => {
    await POST(req(bookPayload({ rooms: [{ roomCode: "PENTHOUSE", occupancy: { adults: 2 } }] })));
    expect(m.createGroupBooking).not.toHaveBeenCalled();
    const attention = m.logCreate.mock.calls.find(([a]) => a.data.status === "needs_attention")![0].data;
    expect(attention.errorMessage).toContain("PENTHOUSE");
  });

  it("retries once when a website guest wins the room in the meantime", async () => {
    m.createGroupBooking
      .mockResolvedValueOnce({ success: false, error: "taken", errorCode: "ROOM_NOT_AVAILABLE" })
      .mockResolvedValueOnce({ success: true, group: { id: "g1", groupNumber: "BK-1" } });
    const res = await POST(req(bookPayload()));
    expect(res.status).toBe(200);
    expect(m.createGroupBooking).toHaveBeenCalledTimes(2);
    expect(m.getAvailableRooms).toHaveBeenCalledTimes(2);
  });
});

const existingGroup = (status = "confirmed") => ({
  id: "g1",
  groupNumber: "BK-1",
  bookings: [{
    id: "b1", status, checkIn: dateOnly(CHECKIN), checkOut: dateOnly(CHECKOUT),
    guestId: "guest1", room: { roomType: "standard" },
  }],
});

describe("a cancellation", () => {
  it("cancels the stay, frees the room and tells the channels", async () => {
    m.findGroup.mockResolvedValue(existingGroup());
    const res = await POST(req({ action: "cancel", hotelCode: "rio-casa", channel: "Booking.com", bookingId: "BDC-555" }));
    expect(res.status).toBe(200);

    const update = m.bookingUpdateMany.mock.calls[0][0];
    expect(update.where).toEqual({ id: { in: ["b1"] }, status: "confirmed" });
    expect(update.data.status).toBe("cancelled");
    expect(m.releaseRoomsHolding).toHaveBeenCalledWith(["b1"]);
    expect(m.recalcGuestTotals).toHaveBeenCalled();
    expect(m.announce).toHaveBeenCalledWith(dateOnly(CHECKIN), dateOnly(CHECKOUT));
  });

  it("does not cancel a guest who is already checked in — it asks a person", async () => {
    m.findGroup.mockResolvedValue(existingGroup("checked_in"));
    await POST(req({ action: "cancel", hotelCode: "rio-casa", channel: "Booking.com", bookingId: "BDC-555" }));
    expect(m.bookingUpdateMany).not.toHaveBeenCalled();
    expect(m.logCreate.mock.calls.some(([a]) => a.data.status === "needs_attention")).toBe(true);
  });

  it("answers 200 for a reservation we never had, and settles any open alert for it", async () => {
    const res = await POST(req({ action: "cancel", hotelCode: "rio-casa", channel: "Booking.com", bookingId: "NEVER" }));
    expect(res.status).toBe(200);
    expect(m.logUpdateMany.mock.calls[0][0].data.status).toBe("handled");
  });
});

describe("a modification", () => {
  it("updates in place when only the guest or price changed", async () => {
    m.findGroup.mockResolvedValue(existingGroup());
    const res = await POST(req(bookPayload({ action: "modify", guest: { firstName: "Asha", lastName: "Menon", phone: "9988776655" } })));
    expect(res.status).toBe(200);
    expect(m.createGroupBooking).not.toHaveBeenCalled();
    expect(m.bookingUpdate.mock.calls[0][0].data.guestName).toBe("Asha Menon");
  });

  it("books the new dates first and only then releases the old stay", async () => {
    m.findGroup.mockResolvedValue(existingGroup());
    const newIn = toDayString(addDays(today(), 40));
    const newOut = toDayString(addDays(today(), 42));
    m.createGroupBooking.mockResolvedValue({ success: true, group: { id: "g2", groupNumber: "BK-2" } });

    const res = await POST(req(bookPayload({ action: "modify", checkin: newIn, checkout: newOut })));
    expect(res.status).toBe(200);
    // Created without the reference — the old group still holds it until released.
    expect(m.createGroupBooking.mock.calls[0][0].groupSourceBookingId).toBeUndefined();
    expect(m.bookingUpdateMany.mock.calls[0][0].data.cancellationReason).toContain("replaced by BK-2");
    // Reference handed over: off the old group, onto the new.
    expect(m.groupUpdate.mock.calls.map(([a]) => [a.where.id, a.data.sourceBookingId])).toEqual([
      ["g1", null],
      ["g2", "BDC-555"],
    ]);
  });

  it("keeps the original stay when the new dates cannot be had", async () => {
    m.findGroup.mockResolvedValue(existingGroup());
    m.getAvailableRooms.mockResolvedValue([]);
    const res = await POST(req(bookPayload({
      action: "modify",
      checkin: toDayString(addDays(today(), 40)),
      checkout: toDayString(addDays(today(), 42)),
    })));
    expect(res.status).toBe(200);
    expect(m.bookingUpdateMany).not.toHaveBeenCalled();
    const attention = m.logCreate.mock.calls.find(([a]) => a.data.status === "needs_attention")![0].data;
    expect(attention.errorMessage).toContain("BK-1 is unchanged");
  });
});

describe("a transient failure", () => {
  it("answers 5xx so AioSell retries", async () => {
    m.findGroup.mockRejectedValue(new Error("Can't reach database server"));
    const res = await POST(req(bookPayload()));
    expect(res.status).toBe(500);
  });
});
