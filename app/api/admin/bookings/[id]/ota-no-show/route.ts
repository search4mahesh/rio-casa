import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/api-auth";
import { okMessage, fail } from "@/lib/api-response";
import { markNoShowAtChannel } from "@/lib/aiosell";
import { BOOKING_SOURCE_LABEL } from "@/lib/labels";

// POST /api/admin/bookings/[id]/ota-no-show
//
// Tell the OTA (through AioSell) that this guest did not arrive. A person's
// decision, never the night audit's: the channel may charge the guest a
// no-show fee, nothing here can take it back, and the audit marks no-shows the
// morning after the arrival day — while a late arrival may still be on the
// road. So the booking must already be `no_show` here, and the screen asks for
// confirmation before calling this.
//
// Manager, like cancelling: it has consequences for the guest's money.

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireRole(req, "manager");
  if (!auth.ok) return auth.response;

  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    select: { id: true, bookingNumber: true, status: true, source: true, sourceBookingId: true },
  });
  if (!booking) return fail("Booking not found", 404);
  if (booking.status !== "no_show") {
    return fail("Only a booking already marked no-show can be reported to the channel", 400);
  }
  if (!booking.sourceBookingId) return fail("This booking did not come from an OTA", 400);

  const result = await markNoShowAtChannel(booking.source, booking.sourceBookingId);
  if (!result.ok) {
    const status =
      result.reason === "already_reported" ? 409
      : result.reason === "not_configured" ? 503
      : result.reason === "unsupported_channel" ? 400
      : 502;
    return fail(result.message, status);
  }

  await prisma.auditLog.create({
    data: {
      userId: auth.staff.staffId,
      action: "ota_no_show_reported",
      entityType: "booking",
      entityId: booking.id,
      newValue: {
        bookingNumber: booking.bookingNumber,
        source: booking.source,
        otaBookingId: booking.sourceBookingId,
        by: auth.staff.name,
      },
    },
  }).catch((err) => console.error("[ota-no-show] audit write failed:", err));

  const channel = BOOKING_SOURCE_LABEL[booking.source] ?? booking.source;
  return okMessage(`No-show reported to ${channel}`);
}
