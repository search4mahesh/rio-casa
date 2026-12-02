import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/api-auth";
import { okMessage, fail } from "@/lib/api-response";
import { recalcGuestTotals, announceInventoryChange } from "@/lib/booking-service";

const CancelSchema = z.object({
  reason: z.string().optional(),
  refundAmount: z.number().min(0).optional(),
});

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireRole(req, "manager");
  if (!auth.ok) return auth.response;
  const staff = auth.staff;

  const booking = await prisma.booking.findUnique({ where: { id: params.id } });
  if (!booking) {
    return fail("Booking not found", 404);
  }
  if (["cancelled", "checked_out", "no_show"].includes(booking.status)) {
    return fail(`Cannot cancel a booking with status: ${booking.status}`, 400);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const { reason, refundAmount } = CancelSchema.parse(body);

    // A refund cannot exceed what the stay was worth. Unbounded, a mistyped
    // amount — an extra zero, transposed digits — was stored as-is and shown
    // on the booking page as fact, with nothing anywhere to catch it. Same cap
    // and same reasoning as walk-in `amountPaid` (B-26); this is its twin.
    if (refundAmount != null && refundAmount > booking.totalAmount) {
      return fail(`Refund (₹${refundAmount.toLocaleString("en-IN")}) is more than the booking total (₹${booking.totalAmount.toLocaleString("en-IN")})`, 400);
    }

    await prisma.$transaction([
      prisma.booking.update({
        where: { id: params.id },
        data: {
          status: "cancelled",
          cancelledAt: new Date(),
          cancellationReason: reason,
          refundAmount: refundAmount,
        },
      }),
      // Free the room if it was holding this booking. Gating on `checked_in`
      // missed the common case: a confirmed booking flagged due_checkin leaves
      // the room pointing at a cancelled booking forever.
      prisma.roomStatus.updateMany({
        where: { currentBookingId: booking.id },
        data: {
          occupancy: "vacant",
          ...(booking.status === "checked_in" ? { housekeeping: "dirty" } : {}),
          currentBookingId: null,
          currentGuestId: null,
        },
      }),
      prisma.auditLog.create({
        data: {
          userId: staff.staffId,
          action: "cancel_booking",
          entityType: "booking",
          entityId: booking.id,
          newValue: { reason, refundAmount, by: staff.name },
        },
      }),
    ]);

    // A cancelled booking is no longer a stay, so the guest's lifetime totals
    // have to come back down.
    await recalcGuestTotals(prisma, booking.guestId);

    // The room is sellable again — on the channels too.
    await announceInventoryChange(booking.checkIn, booking.checkOut);

    return okMessage(`Booking ${booking.bookingNumber} cancelled`);
  } catch (err) {
    if (err instanceof z.ZodError) {
      return fail("Invalid input", 400);
    }
    console.error(err);
    return fail("Server error", 500);
  }
}
