/**
 * What check-out puts on an invoice, with and without a GSTIN (B-101).
 *
 * Before the firm registers, `generateInvoice` threw in production for want of
 * a GSTIN, so a guest would have left with no invoice at all.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const h = vi.hoisted(() => ({ create: vi.fn(), findBooking: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    invoice: { findFirst: vi.fn().mockResolvedValue(null), create: h.create },
    booking: { findUniqueOrThrow: h.findBooking },
  },
}));
vi.mock("@/lib/document-numbers", () => ({ nextDailyNumber: async () => "INV-20261216-001" }));

import { generateInvoice } from "@/lib/invoice-service";
import { PROPERTY } from "@/lib/property";

const booking = {
  id: "b1", bookingNumber: "BK-20261216-001", guestId: "g1", guestName: "A Guest",
  nights: 1, discountAmount: 500, cgstAmount: 0, sgstAmount: 0, totalAmount: 4000,
  room: { name: "Standard Room" },
  guest: { gstin: null, address: null, city: null, state: null, pincode: null },
};

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("HOTEL_GSTIN", "");
  h.create.mockReset().mockResolvedValue({ id: "i1", invoiceNumber: "INV-20261216-001" });
  h.findBooking.mockReset().mockResolvedValue(booking);
});
afterEach(() => {
  PROPERTY.gstRegistered = false;
  vi.unstubAllEnvs();
});

const written = () => h.create.mock.calls[0][0].data;

describe("generateInvoice", () => {
  it("issues one with no GSTIN and no tax while unregistered", async () => {
    await generateInvoice("b1");
    expect(written()).toMatchObject({
      hotelGstin: "", cgstAmount: 0, sgstAmount: 0, subtotal: 4500, discount: 500, totalAmount: 4000,
    });
  });

  it("shows no tax even for a booking that carries some, and still adds up", async () => {
    h.findBooking.mockResolvedValue({ ...booking, discountAmount: 0, cgstAmount: 270, sgstAmount: 270, totalAmount: 5040 });
    await generateInvoice("b1");
    expect(written()).toMatchObject({
      cgstAmount: 0, sgstAmount: 0, subtotal: 5040, taxableAmount: 5040, totalAmount: 5040,
    });
  });

  it("still refuses without a GSTIN once registered (B-62)", async () => {
    PROPERTY.gstRegistered = true;
    await expect(generateInvoice("b1")).rejects.toThrow(/refusing to write a tax invoice/i);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("splits the tax out again once registered with a real GSTIN", async () => {
    PROPERTY.gstRegistered = true;
    vi.stubEnv("HOTEL_GSTIN", "27AABCU9603R1ZM");
    h.findBooking.mockResolvedValue({ ...booking, discountAmount: 0, cgstAmount: 112.5, sgstAmount: 112.5, totalAmount: 4725 });
    await generateInvoice("b1");
    expect(written()).toMatchObject({
      hotelGstin: "27AABCU9603R1ZM", taxableAmount: 4500, cgstRate: 2.5, sgstRate: 2.5, totalAmount: 4725,
    });
  });
});
