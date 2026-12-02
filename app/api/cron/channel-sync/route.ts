import { NextRequest } from "next/server";
import { ok } from "@/lib/api-response";
import { denyIfNotCron } from "@/lib/cron-auth";
import { aiosellConfig, syncAllInventory, catchUpReservations } from "@/lib/aiosell";

// Vercel Cron: 0 1 * * * UTC (06:30 IST) — see vercel.json. After the night
// audit and the hold sweep, so the counts it publishes reflect the no-shows
// and expired holds those just released.
//
// Two backstops for the AioSell integration, both idempotent:
//
//  1. Re-publish free rooms for the whole horizon. Every booking change pushes
//     its own nights as it happens; this repairs any push that failed, and
//     moves the horizon forward a day so the newest night goes on sale.
//  2. Re-read reservations and apply any whose webhook we missed. AioSell gives
//     up on a webhook after three tries fifteen seconds apart.
//
// Daily because that is what the Hobby plan allows. On Pro, hourly
// ("0 * * * *") would narrow both windows and needs no other change.
//
// Does nothing until AioSell is configured, so scheduling it is harmless on a
// deployment that does not use a channel manager.
export async function GET(req: NextRequest) {
  const denied = denyIfNotCron(req);
  if (denied) return denied;

  if (!aiosellConfig()) {
    return ok({ skipped: true, reason: "AioSell is not configured" });
  }

  const inventory = await syncAllInventory();
  let reservations;
  try {
    reservations = await catchUpReservations();
  } catch (err) {
    console.error("[cron/channel-sync] reservation catch-up failed:", err);
    reservations = { fetched: 0, applied: 0, skipped: 0, error: (err as Error).message };
  }

  return ok({ inventory, reservations, timestamp: new Date().toISOString() });
}
