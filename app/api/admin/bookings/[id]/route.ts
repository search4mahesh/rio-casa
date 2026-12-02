import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/api-auth";
import { ok, fail } from "@/lib/api-response";
import { noShowChannel, noShowReportedAt } from "@/lib/aiosell";

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireRole(req, "frontdesk");
  if (!auth.ok) return auth.response;

  const booking = await prisma.booking.findUnique({
    where: { id: params.id },
    include: {
      room: true,
      guest: true,
      payments: { orderBy: { createdAt: "desc" } },
      invoices: { orderBy: { createdAt: "desc" } },
    },
  });

  if (!booking) {
    return fail("Booking not found", 404);
  }

  // Whether this booking's no-show can be reported to the OTA, and whether it
  // already was — so the page offers the button once, and only where AioSell
  // has an API for it. One extra read, and only for an OTA booking.
  const otaNoShow =
    booking.sourceBookingId && noShowChannel(booking.source)
      ? { reportable: true, reportedAt: await noShowReportedAt(booking.sourceBookingId) }
      : { reportable: false, reportedAt: null };

  return ok({ ...booking, otaNoShow });
}
