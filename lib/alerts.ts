import { prisma } from "@/lib/prisma";
import { today } from "@/lib/dates";

/**
 * The things that need a person, and that nothing was showing anyone.
 *
 * Seventeen paths write `audit_log` and three write alarming `console.error`
 * lines — "PAYMENT RECEIVED FOR A CANCELLED BOOKING", among others — and the
 * only reader for any of it is `/admin/setup?tab=audit`, which an owner has to
 * think to open. On a property this size nobody is watching a log stream, so a
 * guest's money can sit unrefunded for as long as it takes someone to wonder.
 *
 * This is deliberately not a general error feed. Three things qualify: money
 * the property is holding that is not its own, a stay the system still believes
 * is in progress, and an OTA booking that arrived without a room to put it in.
 * Each needs a human decision, and none shows up anywhere else in the panel. An alert nobody can act on trains people to ignore the
 * ones they can.
 */

export type RefundDue = {
  id: string;
  bookingNumber: string;
  guestName: string;
  guestPhone: string | null;
  amount: number;
  razorpayPaymentId: string;
  cancelledAt: Date | null;
};

export type OverdueCheckout = {
  id: string;
  bookingNumber: string;
  guestName: string;
  roomName: string;
  checkOut: Date;
};

export type ChannelBookingAlert = {
  id: string;
  channel: string;
  otaBookingId: string;
  guestName: string | null;
  checkin: string | null;
  reason: string;
};

export type OperationalAlerts = {
  refundsDue: RefundDue[];
  overdueCheckouts: OverdueCheckout[];
  channelBookings: ChannelBookingAlert[];
};

/**
 * Money taken for a stay that did not happen.
 *
 * Written by `recordUnmatchedPayment` in `lib/payment-settlement.ts`: the guest
 * paid after their hold expired, the room could not be given back, so the
 * booking stays `cancelled` and the payment is recorded for refund. That path
 * logs loudly and audits with `needsRefund: true` — and until now, that was the
 * whole of it.
 *
 * Matched on the booking rather than by reading JSON out of `audit_log`,
 * because the booking columns are the durable fact: a cancelled stay holding a
 * Razorpay payment id with nothing refunded against it. `refundAmount` being
 * set is what marks it handled, since there is no `refunded` payment status.
 */
async function refundsDue(): Promise<RefundDue[]> {
  const rows = await prisma.booking.findMany({
    where: {
      razorpayPaymentId: { not: null },
      AND: [
        { OR: [{ refundAmount: null }, { refundAmount: 0 }] },
        {
          OR: [
            { status: "cancelled" },
            // A no-show is only owed money back when the payment landed after
            // the stay was released. Settlement stamps the payment id on such
            // a booking but never marks it paid; a guest who prepaid and did
            // not turn up is `paid`, and that money is the no-show policy's
            // to decide, not a refund the banner should demand.
            { status: "no_show", paymentStatus: { not: "paid" } },
          ],
        },
      ],
    },
    select: {
      id: true, bookingNumber: true, guestName: true, guestPhone: true,
      totalAmount: true, razorpayPaymentId: true, cancelledAt: true,
    },
    orderBy: { cancelledAt: "desc" },
    take: 50,
  });

  return rows.map((b) => ({
    id: b.id,
    bookingNumber: b.bookingNumber,
    guestName: b.guestName,
    guestPhone: b.guestPhone,
    amount: b.totalAmount,
    razorpayPaymentId: b.razorpayPaymentId!,
    cancelledAt: b.cancelledAt,
  }));
}

/**
 * Stays the system still believes are in progress after their departure day.
 *
 * The night audit *flags* these and deliberately does not close them (a guest
 * may still be in the room, and checking out issues a GST invoice), so they
 * accumulate until someone presses the button. Six of them once sat up to 91
 * days past departure, holding their rooms and with no invoice raised (B-51).
 * The audit's own screen shows them; this puts them where staff already look.
 */
async function overdueCheckouts(): Promise<OverdueCheckout[]> {
  const rows = await prisma.booking.findMany({
    where: { status: "checked_in", checkOut: { lt: today() } },
    select: {
      id: true, bookingNumber: true, guestName: true, checkOut: true,
      room: { select: { name: true } },
    },
    orderBy: { checkOut: "asc" },
    take: 50,
  });

  return rows.map((b) => ({
    id: b.id,
    bookingNumber: b.bookingNumber,
    guestName: b.guestName,
    roomName: b.room.name,
    checkOut: b.checkOut,
  }));
}

/**
 * OTA reservations AioSell delivered that could not be placed automatically —
 * no free room of the type sold, a room code nobody mapped, a change after
 * check-in. The guest believes they have a booking; until someone acts, the
 * property does not. Logged by `recordAttention` in lib/aiosell.ts and cleared
 * from Setup → Channel Manager.
 *
 * Front desk sees these too: placing a guest in a room is their job.
 */
async function channelBookings(): Promise<ChannelBookingAlert[]> {
  const rows = await prisma.channelSyncLog.findMany({
    where: { channel: "aiosell", status: "needs_attention" },
    select: { id: true, payload: true, errorMessage: true },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  return rows.map((r) => {
    const p = (r.payload ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : null);
    return {
      id: r.id,
      channel: str(p.channel) ?? "OTA",
      otaBookingId: str(p.bookingId) ?? "",
      guestName: str(p.guestName),
      checkin: str(p.checkin),
      reason: r.errorMessage ?? "",
    };
  });
}

/**
 * `includeMoney` is false for front desk.
 *
 * An overdue checkout is theirs to chase — they can walk to the room. A refund
 * is a manager's decision and skipping the query for everyone else keeps it off
 * the wire entirely, rather than fetching it and hiding it in the markup.
 */
export async function getOperationalAlerts(includeMoney: boolean): Promise<OperationalAlerts> {
  const [refunds, overdue, channel] = await Promise.all([
    includeMoney ? refundsDue() : Promise.resolve([]),
    overdueCheckouts(),
    channelBookings(),
  ]);
  return { refundsDue: refunds, overdueCheckouts: overdue, channelBookings: channel };
}
