/**
 * Two desk actions for OTA bookings that arrive through AioSell.
 *
 * - Collect payment (B-83). A pay-at-hotel OTA booking is not money received
 *   until the guest pays at the desk. Recording it must move the booking to
 *   `cash` exactly once and write one payment row — the only way the money
 *   reaches reconciliation and the check-out invoice.
 * - Report no-show to the OTA. It can cost the guest a no-show fee, so it is a
 *   manager pressing a button on a booking already marked no-show — never the
 *   night audit — and it is sent once per OTA booking.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  role: "manager" as string,
  findUnique: vi.fn(),
  updateMany: vi.fn(),
  paymentCreate: vi.fn(),
  auditCreate: vi.fn(),
  logFindFirst: vi.fn(),
  logCreate: vi.fn(),
  recalc: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({
  verifyAdminToken: vi.fn(async () => ({ staffId: "s1", role: m.role, name: "Desk", email: "d@x.com" })),
  resolveActiveStaff: vi.fn(async () => ({ staffId: "s1", role: m.role, name: "Desk", email: "d@x.com" })),
  ADMIN_COOKIE: "admin_token",
}));

vi.mock("@/lib/prisma", () => {
  const client = {
    booking: { findUnique: m.findUnique, updateMany: m.updateMany },
    payment: { create: m.paymentCreate },
    auditLog: { create: m.auditCreate },
    channelSyncLog: { findFirst: m.logFindFirst, create: m.logCreate },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(client)),
  };
  return { prisma: client };
});

vi.mock("@/lib/booking-service", () => ({
  recalcGuestTotals: m.recalc,
  // lib/aiosell.ts imports these; unused on these paths.
  freeRoomsByTypePerNight: vi.fn(), getAvailableRooms: vi.fn(), createGroupBooking: vi.fn(),
  releaseRoomsHolding: vi.fn(), announceInventoryChange: vi.fn(),
}));

import { POST as collect } from "@/app/api/admin/bookings/[id]/collect-payment/route";
import { POST as reportNoShow } from "@/app/api/admin/bookings/[id]/ota-no-show/route";

const ENV = {
  AIOSELL_PARTNER_ID: "rio-pms", AIOSELL_HOTEL_CODE: "rio-casa",
  AIOSELL_API_USER: "u", AIOSELL_API_PASSWORD: "p", AIOSELL_ROOM_CODES: "standard=STD",
};

function req(path: string, body?: unknown) {
  const r = new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  r.cookies.set("admin_token", "t");
  return r;
}
const params = { params: { id: "bk1" } };

const fetchMock = vi.fn();
beforeEach(() => {
  for (const fn of Object.values(m)) if (typeof fn === "function") (fn as ReturnType<typeof vi.fn>).mockReset();
  m.role = "manager";
  m.updateMany.mockResolvedValue({ count: 1 });
  m.paymentCreate.mockResolvedValue({});
  m.auditCreate.mockResolvedValue({});
  m.logFindFirst.mockResolvedValue(null);
  m.logCreate.mockResolvedValue({});
  Object.assign(process.env, ENV);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const payAtHotel = (over: Record<string, unknown> = {}) => ({
  id: "bk1", bookingNumber: "BK-1", guestId: "g1", totalAmount: 10080,
  status: "confirmed", paymentStatus: "pending", payAtHotel: true, source: "agoda", ...over,
});

describe("recording a pay-at-hotel payment", () => {
  it("moves the booking to cash and writes one payment row for the full amount", async () => {
    m.findUnique.mockResolvedValue(payAtHotel());
    m.role = "frontdesk";
    const res = await collect(req("/api/admin/bookings/bk1/collect-payment", { method: "upi" }), params);
    expect(res.status).toBe(200);

    const swap = m.updateMany.mock.calls[0][0];
    expect(swap.where).toEqual({ id: "bk1", paymentStatus: "pending", payAtHotel: true });
    expect(swap.data).toEqual({ paymentStatus: "cash" });
    expect(m.paymentCreate.mock.calls[0][0].data).toMatchObject({
      bookingId: "bk1", amount: 10080, paymentMethod: "upi", status: "completed", receivedBy: "Desk",
    });
    expect(m.auditCreate.mock.calls[0][0].data.action).toBe("pay_at_hotel_collected");
    expect(m.recalc).toHaveBeenCalled();
  });

  it("records the money once when two people press the button together", async () => {
    m.findUnique.mockResolvedValue(payAtHotel());
    m.updateMany.mockResolvedValue({ count: 0 }); // the other press won
    const res = await collect(req("/api/admin/bookings/bk1/collect-payment", { method: "cash" }), params);
    expect(res.status).toBe(409);
    expect(m.paymentCreate).not.toHaveBeenCalled();
  });

  it("refuses a booking the channel did not mark pay-at-hotel", async () => {
    m.findUnique.mockResolvedValue(payAtHotel({ payAtHotel: false }));
    const res = await collect(req("/api/admin/bookings/bk1/collect-payment", { method: "cash" }), params);
    expect(res.status).toBe(400);
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a cancelled stay, and one already paid", async () => {
    m.findUnique.mockResolvedValue(payAtHotel({ status: "cancelled" }));
    expect((await collect(req("/x", { method: "cash" }), params)).status).toBe(400);
    m.findUnique.mockResolvedValue(payAtHotel({ paymentStatus: "cash" }));
    expect((await collect(req("/x", { method: "cash" }), params)).status).toBe(409);
    expect(m.paymentCreate).not.toHaveBeenCalled();
  });

  it("rejects an unknown payment method", async () => {
    m.findUnique.mockResolvedValue(payAtHotel());
    expect((await collect(req("/x", { method: "cheque" }), params)).status).toBe(400);
  });
});

const noShowBooking = (over: Record<string, unknown> = {}) => ({
  id: "bk1", bookingNumber: "BK-1", status: "no_show", source: "booking_com", sourceBookingId: "BDC-555", ...over,
});

describe("reporting a no-show to the OTA", () => {
  it("sends Booking.com's no-show to AioSell with the OTA booking id", async () => {
    m.findUnique.mockResolvedValue(noShowBooking());
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, message: "Noshow Marked Successfully" })));
    const res = await reportNoShow(req("/api/admin/bookings/bk1/ota-no-show"), params);
    expect(res.status).toBe(200);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://live.aiosell.com/api/v2/cm/marknoshow/rio-pms");
    expect(JSON.parse(init.body)).toEqual({ hotelCode: "rio-casa", bookingId: "BDC-555", channel: "booking.com" });
    expect(m.logCreate.mock.calls[0][0].data).toMatchObject({ action: "noshow", status: "success" });
    expect(m.auditCreate.mock.calls[0][0].data.action).toBe("ota_no_show_reported");
  });

  it("uses gommt for MakeMyTrip and Goibibo", async () => {
    for (const source of ["mmt", "goibibo"]) {
      fetchMock.mockReset();
      m.findUnique.mockResolvedValue(noShowBooking({ source }));
      fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
      await reportNoShow(req("/x"), params);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).channel).toBe("gommt");
    }
  });

  it("is a manager's call — front desk is refused", async () => {
    m.role = "frontdesk";
    m.findUnique.mockResolvedValue(noShowBooking());
    expect((await reportNoShow(req("/x"), params)).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("only for a booking already marked no-show", async () => {
    m.findUnique.mockResolvedValue(noShowBooking({ status: "confirmed" }));
    expect((await reportNoShow(req("/x"), params)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is sent once — a second press is refused without calling AioSell", async () => {
    m.findUnique.mockResolvedValue(noShowBooking());
    m.logFindFirst.mockResolvedValue({ createdAt: new Date() });
    expect((await reportNoShow(req("/x"), params)).status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses channels AioSell has no no-show API for", async () => {
    m.findUnique.mockResolvedValue(noShowBooking({ source: "agoda" }));
    expect((await reportNoShow(req("/x"), params)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports AioSell's refusal and records it as failed, so it can be tried again", async () => {
    m.findUnique.mockResolvedValue(noShowBooking());
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, message: "Booking not found" }), { status: 400 }));
    const res = await reportNoShow(req("/x"), params);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain("Booking not found");
    expect(m.logCreate.mock.calls[0][0].data.status).toBe("failed");
    expect(m.auditCreate).not.toHaveBeenCalled();
  });
});
