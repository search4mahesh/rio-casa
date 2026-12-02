import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/api-auth";
import { okMessage, fail, failValidation } from "@/lib/api-response";
import { recalcGuestTotals } from "@/lib/booking-service";

// POST /api/admin/bookings/[id]/collect-payment
//
// The desk took payment for a pay-at-hotel OTA booking (B-83). Until this runs
// the booking sits at `pending` with `payAtHotel`, and reconciliation leaves it
// out — nobody has paid. Recording it writes the payment row and moves the
// booking to `cash`, the status desk-collected money carries everywhere else
// (walk-ins use it whatever the method), so reconciliation, the invoice at
// check-out and the guest's totals all pick it up through paths that exist.
//
// Deliberately narrow: only a pay-at-hotel booking still pending. A general
// "record any payment" screen is a bigger decision — part payments, refunds,
// a booking already settled online — and is not what this fixes.
//
// Frontdesk, like taking cash for a walk-in.

const Body = z.object({
  method: z.enum(["cash", "upi", "card"]),
});

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireRole(req, "frontdesk");
  if (!auth.ok) return auth.response;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return failValidation(parsed.error);

  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: {
      id: true, bookingNumber: true, guestId: true, totalAmount: true,
      status: true, paymentStatus: true, payAtHotel: true, source: true,
    },
  });
  if (!booking) return fail("Booking not found", 404);
  if (!booking.payAtHotel) return fail("This booking was not marked pay-at-hotel by the channel", 400);
  if (booking.status === "cancelled" || booking.status === "no_show") {
    return fail(`Cannot collect payment for a booking with status: ${booking.status}`, 400);
  }
  if (booking.paymentStatus !== "pending") return fail("Payment has already been recorded", 409);

  const recorded = await prisma.$transaction(async (tx) => {
    // Compare-and-swap, so two people pressing the button at once record the
    // money once — the second finds the row no longer pending and writes nothing.
    const { count } = await tx.booking.updateMany({
      where: { id: booking.id, paymentStatus: "pending", payAtHotel: true },
      data: { paymentStatus: "cash" },
    });
    if (count === 0) return false;
    await tx.payment.create({
      data: {
        bookingId: booking.id,
        amount: booking.totalAmount,
        paymentMethod: parsed.data.method,
        paymentType: "full_payment",
        status: "completed",
        receivedBy: auth.staff.name,
        notes: "Pay-at-hotel OTA booking, collected at the desk",
      },
    });
    await tx.auditLog.create({
      data: {
        userId: auth.staff.staffId,
        action: "pay_at_hotel_collected",
        entityType: "booking",
        entityId: booking.id,
        newValue: {
          bookingNumber: booking.bookingNumber,
          amount: booking.totalAmount,
          method: parsed.data.method,
          source: booking.source,
          by: auth.staff.name,
        },
      },
    });
    return true;
  });
  if (!recorded) return fail("Payment has already been recorded", 409);

  await recalcGuestTotals(prisma, booking.guestId);
  return okMessage(`Payment of ₹${booking.totalAmount.toLocaleString("en-IN")} recorded`);
}
