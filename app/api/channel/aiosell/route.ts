import { NextRequest } from "next/server";
import { okMessage, fail, failValidation } from "@/lib/api-response";
import {
  aiosellConfig,
  webhookCredentials,
  basicAuthMatches,
  handleReservation,
  ReservationSchema,
} from "@/lib/aiosell";

// AioSell → us: an OTA reservation was booked, modified or cancelled.
// Registered in AioSell as https://<domain>/api/channel/aiosell — see the
// "AioSell channel manager" section of CLAUDE.md.
//
// **Fails shut**, like JWT_SECRET, CRON_SECRET and RAZORPAY_WEBHOOK_SECRET: with
// the credentials unset this answers 503 to everything rather than accepting
// unauthenticated bookings. A booking accepted from anyone holds a real room.
//
// **A 2xx means "decided, stop retrying".** AioSell retries a non-2xx three
// times, fifteen seconds apart. So every decided outcome answers 200 —
// including a reservation recorded for staff to place by hand, which no
// redelivery will change. Only a transient failure (the database is down)
// escapes as a 5xx, because there a retry is exactly what we want.
export async function POST(req: NextRequest) {
  const creds = webhookCredentials();
  const cfg = aiosellConfig();
  if (!creds || !cfg) {
    console.error("[aiosell] webhook called but AioSell is not configured — refusing");
    return fail("Channel manager is not configured on this deployment", 503);
  }

  if (!basicAuthMatches(req.headers.get("authorization"), creds)) {
    return fail("Unauthorized", 401);
  }

  const body = await req.json().catch(() => null);
  if (body === null) return fail("Invalid JSON", 400);

  const parsed = ReservationSchema.safeParse(body);
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const outcome = await handleReservation(parsed.data, "webhook", cfg);
    if (outcome.kind === "wrong_hotel") return fail(outcome.message, 400);
    return okMessage(outcome.message);
  } catch (err) {
    console.error("[aiosell] reservation handling failed — AioSell will retry:", err);
    return fail("Temporary failure, please retry", 500);
  }
}
