import { CHANNEL_PAID_SOURCES } from "@/lib/labels";

/**
 * What the desk still has to take from a guest for one booking.
 *
 * The same rule reconciliation uses for "received", read from the other side:
 * `paid`, `cash` and `complimentary` are settled; `pending` on an OTA booking
 * means the guest paid the channel — *unless* it is pay-at-hotel, in which case
 * nobody has paid yet (B-35, B-83). Anything else at `pending` is owed, less
 * whatever part payments the desk has already recorded against it (a walk-in
 * can leave a deposit).
 *
 * Never negative. A rate override or a refund can leave recorded payments above
 * the total, and "collect −₹500" is not an instruction anyone can follow.
 */
export function amountToCollect(b: {
  totalAmount: number;
  paymentStatus: string;
  source: string;
  payAtHotel: boolean;
  /** Completed payments only. */
  paidSoFar?: number;
}): number {
  if (b.paymentStatus !== "pending") return 0;
  const channelPaid = (CHANNEL_PAID_SOURCES as readonly string[]).includes(b.source) && !b.payAtHotel;
  if (channelPaid) return 0;
  return Math.max(0, Math.round((b.totalAmount - (b.paidSoFar ?? 0)) * 100) / 100);
}
