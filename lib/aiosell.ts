import { timingSafeEqual } from "crypto";
import { z } from "zod";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { today, addDays, dateOnly, isDayString, toDayString } from "@/lib/dates";
import {
  freeRoomsByTypePerNight,
  getAvailableRooms,
  createGroupBooking,
  releaseRoomsHolding,
  recalcGuestTotals,
  announceInventoryChange,
  type BookingSource,
  type GroupRoomRequest,
} from "@/lib/booking-service";
import { SYSTEM_ACTOR, BOOKING_SOURCE_LABEL } from "@/lib/labels";

// ─────────────────────────────────────────────────────────────
// AioSell channel manager — https://apidocs.aiosell.com
//
// AioSell holds the connections to Booking.com, MakeMyTrip, Goibibo, Agoda,
// Airbnb and the rest; this application talks only to AioSell. Two flows:
//
//   out  free-room counts per room type per night → POST /update/{partner}
//   in   OTA reservations (book / modify / cancel) → POST /api/channel/aiosell
//
// Rates are deliberately NOT pushed. OTA prices are managed in AioSell's own
// dashboard (a decision the owner made, 2026-12-01), so nothing here knows
// about rate plans on the channel side.
//
// **Inert until configured.** Every entry point returns early when the
// variables below are missing, so a deployment without them behaves exactly as
// it did before this module existed. The webhook route is the exception that
// proves the rule: it fails *shut* (503), like JWT_SECRET and CRON_SECRET,
// because accepting unauthenticated bookings is worse than accepting none.
//
// The local calendar is the source of truth. Pushes always send absolute
// counts computed from bookings (`freeRoomsByTypePerNight`), never "one fewer",
// so a failed push is repaired by the next one and the daily full sync, rather
// than leaving a channel permanently out by one.
// ─────────────────────────────────────────────────────────────

export const AIOSELL_DEFAULT_BASE_URL = "https://live.aiosell.com/api/v2/cm";

/** How far ahead availability is published. OTAs sell roughly a year out. */
export const SYNC_HORIZON_DAYS = 365;

/** A push made from inside a guest's request must not hold it up for long. */
const INLINE_PUSH_TIMEOUT_MS = 5000;
const BACKGROUND_TIMEOUT_MS = 30000;

/** The `channel` column every row this module writes to `channel_sync_log` carries. */
export const AIOSELL_CHANNEL = "aiosell";

// ─────────────────────────────────────────────
// Configuration
// ─────────────────────────────────────────────

export type AiosellConfig = {
  baseUrl: string;
  /** The `{pms}` slug AioSell assigned this integration. */
  partnerId: string;
  /** Rio Casa's hotel code at AioSell. */
  hotelCode: string;
  apiUser: string;
  apiPassword: string;
  /** Our `rooms.room_type` → AioSell room code. Unmapped types are not sold on OTAs. */
  roomCodes: Map<string, string>;
};

/**
 * `AIOSELL_ROOM_CODES` — "standard=executive,family=suite".
 *
 * One room type per pair; our type on the left, the `room_id` AioSell's
 * property-details endpoint returns on the right. Returns null when the value
 * is malformed, so a typo cannot silently stop a room type being sold — the
 * whole integration reports itself unconfigured instead.
 */
export function parseRoomCodes(raw: string | undefined): Map<string, string> | null {
  if (!raw?.trim()) return null;
  const map = new Map<string, string>();
  const codes = new Set<string>();
  for (const part of raw.split(",")) {
    const m = /^\s*([a-z_]+)\s*=\s*([A-Za-z0-9_.:-]+)\s*$/.exec(part);
    if (!m) return null;
    const [, type, code] = m;
    // A type named twice, or two types sharing one code, has no single answer
    // to "which of our rooms did the OTA sell?".
    if (map.has(type) || codes.has(code)) return null;
    map.set(type, code);
    codes.add(code);
  }
  return map.size > 0 ? map : null;
}

/** Names of the variables the outbound half needs, for the admin screen. */
export const AIOSELL_REQUIRED_VARS = [
  "AIOSELL_PARTNER_ID",
  "AIOSELL_HOTEL_CODE",
  "AIOSELL_API_USER",
  "AIOSELL_API_PASSWORD",
  "AIOSELL_ROOM_CODES",
] as const;

/**
 * Resolved per call, never at module load — the same reasoning as `secret()`
 * in lib/admin-auth.ts and `HOTEL_GSTIN`: throwing or caching at import time
 * would tie `next build` to the environment (B-79's failure mode).
 */
export function aiosellConfig(env: NodeJS.ProcessEnv = process.env): AiosellConfig | null {
  const roomCodes = parseRoomCodes(env.AIOSELL_ROOM_CODES);
  if (
    !env.AIOSELL_PARTNER_ID || !env.AIOSELL_HOTEL_CODE ||
    !env.AIOSELL_API_USER || !env.AIOSELL_API_PASSWORD || !roomCodes
  ) {
    return null;
  }
  return {
    baseUrl: (env.AIOSELL_BASE_URL || AIOSELL_DEFAULT_BASE_URL).replace(/\/+$/, ""),
    partnerId: env.AIOSELL_PARTNER_ID,
    hotelCode: env.AIOSELL_HOTEL_CODE,
    apiUser: env.AIOSELL_API_USER,
    apiPassword: env.AIOSELL_API_PASSWORD,
    roomCodes,
  };
}

/** What AioSell sends in `Authorization: Basic …` when it calls us. */
export function webhookCredentials(
  env: NodeJS.ProcessEnv = process.env
): { user: string; password: string } | null {
  const user = env.AIOSELL_WEBHOOK_USER;
  const password = env.AIOSELL_WEBHOOK_PASSWORD;
  return user && password ? { user, password } : null;
}

/**
 * Constant-time Basic-auth check. Both halves are compared even when the first
 * fails, so the response time does not reveal which one was wrong.
 */
export function basicAuthMatches(
  header: string | null,
  expected: { user: string; password: string }
): boolean {
  if (!header?.startsWith("Basic ")) return false;
  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  } catch {
    return false;
  }
  const sep = decoded.indexOf(":");
  if (sep < 0) return false;
  const same = (a: string, b: string) => {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    // timingSafeEqual throws on a length mismatch; compare against itself so
    // the work done does not depend on whether the lengths agree.
    return x.length === y.length ? timingSafeEqual(x, y) : (timingSafeEqual(x, x), false);
  };
  const userOk = same(decoded.slice(0, sep), expected.user);
  const passOk = same(decoded.slice(sep + 1), expected.password);
  return userOk && passOk;
}

// ─────────────────────────────────────────────
// Channel names
// ─────────────────────────────────────────────

/**
 * AioSell's free-text `channel` ("Booking.com", "Goibibo", "MakeMyTrip",
 * "agoda"…) onto our `source` column. Anything unrecognised is `other_ota`
 * rather than a refusal — an OTA we have not heard of still sold a real room.
 */
export function channelSource(channel: string): BookingSource {
  const c = channel.toLowerCase().replace(/[^a-z]/g, "");
  if (c.startsWith("booking")) return "booking_com";
  if (c.includes("goibibo")) return "goibibo";
  if (c.includes("makemytrip") || c === "mmt" || c.includes("gommt")) return "mmt";
  if (c.includes("agoda")) return "agoda";
  if (c.includes("airbnb")) return "airbnb";
  if (c.includes("expedia") || c.includes("hotelscom")) return "expedia";
  return "other_ota";
}

// ─────────────────────────────────────────────
// Talking to AioSell
// ─────────────────────────────────────────────

type AiosellResponse = { ok: boolean; status: number; body: unknown };

async function aiosellPost(
  cfg: AiosellConfig,
  path: string,
  body: unknown,
  timeoutMs: number
): Promise<AiosellResponse> {
  const auth = Buffer.from(`${cfg.apiUser}:${cfg.apiPassword}`).toString("base64");
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const parsed = await res.json().catch(() => null);
  // AioSell answers some failures with a 2xx and `success: false`, and its
  // auth failure is a 400 with the same shape. Both have to read as failure.
  const declined =
    parsed !== null && typeof parsed === "object" && (parsed as { success?: unknown }).success === false;
  return { ok: res.ok && !declined, status: res.status, body: parsed };
}

/**
 * AioSell's guidance: on failure, surface the response body. Its `message`
 * when there is one; otherwise the body itself, capped so a stray HTML error
 * page does not fill the log row.
 */
function describe(r: AiosellResponse): string {
  const body = r.body;
  const msg =
    body && typeof body === "object" && "message" in body
      ? String((body as { message: unknown }).message)
      : body == null ? "" : JSON.stringify(body).slice(0, 500);
  return `HTTP ${r.status}${msg ? ` — ${msg}` : ""}`;
}

// ─────────────────────────────────────────────
// Inventory: out
// ─────────────────────────────────────────────

export type InventoryUpdate = {
  startDate: string;
  endDate: string;
  rooms: Array<{ roomCode: string; available: number }>;
};

/**
 * Per-night counts → AioSell's update blocks, merging runs of identical nights.
 *
 * AioSell's `endDate` is **inclusive**, unlike every range in this codebase, so
 * a block covering the nights of the 1st and 2nd ends on the 2nd. Room types
 * with no mapped code are left out (not sold on OTAs); a mapped code whose type
 * has no free room that night is sent as 0, never omitted — omission would
 * leave the channel selling whatever it last heard.
 */
export function buildInventoryUpdates(
  nights: Array<{ day: string; free: Record<string, number> }>,
  roomCodes: Map<string, string>
): InventoryUpdate[] {
  const updates: InventoryUpdate[] = [];
  let key = "";
  for (const night of nights) {
    const rooms = [...roomCodes].map(([type, roomCode]) => ({
      roomCode,
      available: Math.max(0, night.free[type] ?? 0),
    }));
    const k = JSON.stringify(rooms);
    const last = updates[updates.length - 1];
    if (last && k === key) {
      last.endDate = night.day;
    } else {
      updates.push({ startDate: night.day, endDate: night.day, rooms });
      key = k;
    }
  }
  return updates;
}

export type PushResult = { pushed: boolean; blocks: number; error?: string };

/** Push absolute free-room counts for the nights `[from, to)`. */
export async function pushInventory(
  from: Date,
  to: Date,
  opts: { timeoutMs?: number; cfg?: AiosellConfig } = {}
): Promise<PushResult> {
  const cfg = opts.cfg ?? aiosellConfig();
  if (!cfg) return { pushed: false, blocks: 0, error: "AioSell is not configured" };
  if (from >= to) return { pushed: true, blocks: 0 };

  const nights = await freeRoomsByTypePerNight(from, to);
  const updates = buildInventoryUpdates(nights, cfg.roomCodes);
  const summary = { from: toDayString(from), to: toDayString(addDays(to, -1)), blocks: updates.length };

  let result: PushResult;
  let response: unknown = null;
  try {
    const r = await aiosellPost(
      cfg,
      `/update/${encodeURIComponent(cfg.partnerId)}`,
      { hotelCode: cfg.hotelCode, updates },
      opts.timeoutMs ?? BACKGROUND_TIMEOUT_MS
    );
    response = r.body;
    result = r.ok
      ? { pushed: true, blocks: updates.length }
      : { pushed: false, blocks: updates.length, error: describe(r) };
  } catch (err) {
    result = { pushed: false, blocks: updates.length, error: (err as Error).message };
  }

  await prisma.channelSyncLog.create({
    data: {
      direction: "push",
      channel: AIOSELL_CHANNEL,
      action: "inventory",
      // The summary, not the blocks: a year of nights is a large row to keep
      // for every booking, and the counts are re-derivable from bookings.
      payload: summary,
      response: response === null ? undefined : (response as object),
      status: result.pushed ? "success" : "failed",
      errorMessage: result.error ?? null,
    },
  }).catch((err) => console.error("[aiosell] could not log inventory push:", err));

  if (!result.pushed) {
    console.error(`[aiosell] inventory push ${summary.from}…${summary.to} failed: ${result.error}`);
  }
  return result;
}

/**
 * Availability changed across `[from, to)` — tell the channels.
 *
 * Called after every booking, cancellation, expired hold, no-show and blocked
 * date (via `announceInventoryChange` in booking-service). Clamped to the
 * nights that can still be sold. Never throws: the daily full sync is the
 * backstop for a push that fails here.
 */
export async function notifyInventoryChange(from: Date, to: Date): Promise<void> {
  const cfg = aiosellConfig();
  if (!cfg) return;
  const start = from < today() ? today() : from;
  const horizon = addDays(today(), SYNC_HORIZON_DAYS);
  const end = to > horizon ? horizon : to;
  if (start >= end) return;
  try {
    await pushInventory(start, end, { cfg, timeoutMs: INLINE_PUSH_TIMEOUT_MS });
  } catch (err) {
    console.error("[aiosell] inventory push threw:", err);
  }
}

/** The whole horizon, from today. The daily cron and the admin "re-sync" button. */
export async function syncAllInventory(): Promise<PushResult> {
  const start = today();
  return pushInventory(start, addDays(start, SYNC_HORIZON_DAYS));
}

// ─────────────────────────────────────────────
// Reservations: in
// ─────────────────────────────────────────────

const nullableNumber = z.union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/).transform(Number)]).nullish();
const idString = z.union([z.string().min(1), z.number()]).transform(String);
const dayString = z.string().refine(isDayString, "Use YYYY-MM-DD");

/**
 * One reservation as AioSell delivers it — by webhook, or in the array the
 * fetch endpoint returns. Lenient where OTAs differ (guest details are often
 * masked or missing) and strict where we cannot proceed without a value.
 *
 * Card details (`creditCard`) and the raw OTA `payload` are accepted and then
 * never read: they are not stored, not logged, and not decrypted. Nothing in
 * this application needs a card number, and holding one would make it a PCI
 * system.
 */
export const ReservationSchema = z
  .object({
    action: z.enum(["book", "modify", "cancel"]),
    hotelCode: z.string().min(1),
    channel: z.string().min(1),
    bookingId: idString,
    cmBookingId: idString.nullish(),
    checkin: dayString.optional(),
    checkout: dayString.optional(),
    specialRequests: z.string().nullish(),
    pah: z.boolean().nullish(),
    amount: z
      .object({ amountAfterTax: nullableNumber, amountBeforeTax: nullableNumber, tax: nullableNumber })
      .passthrough()
      .nullish(),
    guest: z
      .object({
        firstName: z.string().nullish(),
        lastName: z.string().nullish(),
        email: z.string().nullish(),
        phone: z.union([z.string(), z.number()]).transform(String).nullish(),
      })
      .passthrough()
      .nullish(),
    rooms: z
      .array(
        z
          .object({
            roomCode: idString,
            rateplanCode: idString.nullish(),
            guestName: z.string().nullish(),
            occupancy: z
              .object({ adults: z.coerce.number().int().min(0), children: z.coerce.number().int().min(0).nullish() })
              .nullish(),
            prices: z.array(z.object({ date: z.string(), sellRate: nullableNumber }).passthrough()).nullish(),
          })
          .passthrough()
      )
      .nullish(),
  })
  .passthrough()
  .superRefine((r, ctx) => {
    if (r.action === "cancel") return;
    if (!r.checkin || !r.checkout) {
      ctx.addIssue({ code: "custom", message: "checkin and checkout are required" });
    } else if (r.checkout <= r.checkin) {
      ctx.addIssue({ code: "custom", message: "checkout must be after checkin" });
    }
    if (!r.rooms?.length) ctx.addIssue({ code: "custom", message: "rooms must not be empty" });
  });

export type Reservation = z.infer<typeof ReservationSchema>;

export type ReservationOutcome = {
  kind:
    | "created" | "duplicate" | "modified" | "cancelled"
    | "already_cancelled" | "not_found" | "needs_attention" | "wrong_hotel";
  message: string;
  bookingNumber?: string;
};

/**
 * What is kept of a reservation in `channel_sync_log`: the fields a person
 * needs to act on it, and nothing else. Explicitly picked rather than "the
 * payload minus the card" — a new sensitive field AioSell adds tomorrow must
 * not start landing in the database by default.
 */
export function loggableReservation(r: Reservation, via: "webhook" | "catch_up") {
  return {
    via,
    action: r.action,
    channel: r.channel,
    bookingId: r.bookingId,
    cmBookingId: r.cmBookingId ?? null,
    checkin: r.checkin ?? null,
    checkout: r.checkout ?? null,
    pah: r.pah ?? null,
    amountAfterTax: r.amount?.amountAfterTax ?? null,
    guestName: guestName(r),
    rooms: (r.rooms ?? []).map((room) => ({
      roomCode: room.roomCode,
      adults: room.occupancy?.adults ?? null,
      children: room.occupancy?.children ?? null,
    })),
  };
}

function guestName(r: Reservation): string {
  const fromGuest = [r.guest?.firstName, r.guest?.lastName]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join(" ");
  return fromGuest || r.rooms?.[0]?.guestName?.trim() || "OTA guest";
}

/**
 * OTAs routinely mask or withhold the phone number. `resolveGuest` matches the
 * guest directory on phone, so every OTA guest without one would collapse into
 * a single directory entry — one "guest" with every Booking.com stay in it.
 * A reference that is unique per reservation keeps them apart.
 */
function guestPhone(r: Reservation, source: BookingSource): string {
  const phone = r.guest?.phone?.trim() ?? "";
  return phone.replace(/\D/g, "").length >= 7 ? phone : `ota:${source}:${r.bookingId}`;
}

/** What the front desk needs to see on the booking, in the notes it already reads. */
function deskNotes(r: Reservation, source: BookingSource): string {
  const head = [
    `${BOOKING_SOURCE_LABEL[source] ?? r.channel} booking ${r.bookingId}`,
    r.cmBookingId && r.cmBookingId !== r.bookingId ? `(${r.cmBookingId})` : null,
  ].filter(Boolean).join(" ");
  // `pah` is required in AioSell's contract: true = collect at the hotel,
  // false = already prepaid to the channel. It is the only signal — never infer
  // it from the amount. (It is `amount.commission`, not `pah`, that comes back
  // null when a channel such as Booking.com does not report it.) Missing
  // altogether means a malformed delivery, so the desk is told nothing rather
  // than something invented.
  const channelName = BOOKING_SOURCE_LABEL[source] ?? r.channel;
  const pay =
    r.pah === true ? " · PAY AT HOTEL — collect payment at check-in"
    : r.pah === false ? ` · Prepaid to ${channelName}`
    : "";
  const extra = r.specialRequests?.trim();
  return `${head}${pay}${extra ? `\n${extra}` : ""}`;
}

/**
 * Split the channel's total across the rooms by what each room's nights sold
 * for, remainder on the last so the parts sum to the whole exactly.
 */
export function splitChannelAmount(
  r: Reservation
): Array<{ totalAmount: number; taxAmount: number }> {
  const rooms = r.rooms ?? [];
  const weights = rooms.map((room) =>
    (room.prices ?? []).reduce((s, p) => s + (p.sellRate ?? 0), 0)
  );
  const weightSum = weights.reduce((s, w) => s + w, 0);
  const total = r.amount?.amountAfterTax ?? weightSum;
  const tax = r.amount?.tax ?? 0;

  const round2 = (n: number) => Math.round(n * 100) / 100;
  let totalLeft = round2(total);
  let taxLeft = round2(tax);
  return rooms.map((_, i) => {
    if (i === rooms.length - 1) return { totalAmount: totalLeft, taxAmount: taxLeft };
    const share = weightSum > 0 ? weights[i] / weightSum : 1 / rooms.length;
    const t = round2(total * share);
    const x = round2(tax * share);
    totalLeft = round2(totalLeft - t);
    taxLeft = round2(taxLeft - x);
    return { totalAmount: t, taxAmount: x };
  });
}

type GroupWithBookings = {
  id: string;
  groupNumber: string;
  bookings: Array<{
    id: string;
    status: string;
    checkIn: Date;
    checkOut: Date;
    guestId: string | null;
    room: { roomType: string };
  }>;
};

async function findGroup(source: BookingSource, ref: string): Promise<GroupWithBookings | null> {
  return prisma.bookingGroup.findUnique({
    where: { source_sourceBookingId: { source, sourceBookingId: ref } },
    select: {
      id: true,
      groupNumber: true,
      bookings: {
        select: {
          id: true, status: true, checkIn: true, checkOut: true, guestId: true,
          room: { select: { roomType: true } },
        },
      },
    },
  });
}

const ENDED = ["cancelled", "no_show"];

/**
 * Choose real rooms for an OTA reservation and book them.
 *
 * The OTA sold a room *type*; which door it is, is ours to decide — the same
 * split as the website (guests pick types, the server picks rooms). Larger
 * parties are placed first so they get the rooms that fit them. Goes through
 * `createGroupBooking`, so the room lock, the exclusion constraint and the
 * booking-number allocator all apply; nothing here writes `bookings` directly.
 *
 * Tries twice: losing a race for one room to a website guest is routine, and
 * the second attempt allocates from a fresh read.
 */
async function placeReservation(
  r: Reservation,
  cfg: AiosellConfig,
  source: BookingSource,
  groupRef: string | undefined
): Promise<{ ok: true; groupId: string; groupNumber: string } | { ok: false; reason: string }> {
  const typeForCode = new Map([...cfg.roomCodes].map(([type, code]) => [code, type]));
  const requested = (r.rooms ?? []).map((room, index) => ({
    index,
    type: typeForCode.get(room.roomCode),
    roomCode: room.roomCode,
    party: Math.max(1, (room.occupancy?.adults ?? 1) + (room.occupancy?.children ?? 0)),
  }));
  const unmapped = requested.find((q) => !q.type);
  if (unmapped) {
    return { ok: false, reason: `AioSell room code "${unmapped.roomCode}" is not mapped to a room type (AIOSELL_ROOM_CODES)` };
  }

  const checkIn = dateOnly(r.checkin!);
  const checkOut = dateOnly(r.checkout!);
  if (checkIn < today()) {
    return { ok: false, reason: `Check-in ${r.checkin} is in the past, so no room can be allocated automatically` };
  }

  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const free = await getAvailableRooms(checkIn, checkOut);
    const used = new Set<string>();
    const chosen: GroupRoomRequest[] = new Array(requested.length);
    for (const q of [...requested].sort((a, b) => b.party - a.party)) {
      const ofType = free.filter((room) => room.roomType === q.type && !used.has(room.id));
      const pick =
        ofType.find((room) => room.maxGuests >= q.party) ??
        ofType.find((room) => room.extraBed && room.maxGuests + 1 >= q.party) ??
        // The OTA sold it; a party larger than the room is a conversation for
        // the desk, not a reason to leave the guest without a booking.
        ofType[0];
      if (!pick) {
        return { ok: false, reason: `No ${q.type} room is free for ${r.checkin} → ${r.checkout}` };
      }
      used.add(pick.id);
      chosen[q.index] = { roomId: pick.id, extraBed: q.party > pick.maxGuests && pick.extraBed };
    }

    const adults = (r.rooms ?? []).reduce((s, room) => s + (room.occupancy?.adults ?? 1), 0);
    const children = (r.rooms ?? []).reduce((s, room) => s + (room.occupancy?.children ?? 0), 0);

    const result = await createGroupBooking({
      rooms: chosen,
      checkIn,
      checkOut,
      adults: Math.max(1, adults),
      children,
      guestName: guestName(r),
      guestEmail: r.guest?.email?.trim() ?? "",
      guestPhone: guestPhone(r, source),
      source,
      specialRequests: deskNotes(r, source),
      sourceBookingId: r.bookingId,
      groupSourceBookingId: groupRef,
      channelPricing: splitChannelAmount(r),
      // Only an explicit true. A missing flag is a malformed delivery, and
      // treating it as pay-at-hotel would hide a prepaid stay's revenue.
      payAtHotel: r.pah === true,
    });
    if (result.success && result.group) {
      return { ok: true, groupId: result.group.id, groupNumber: result.group.groupNumber };
    }
    lastError = result.error ?? "Booking failed";
    if (result.errorCode !== "ROOM_NOT_AVAILABLE" && result.errorCode !== "BLOCKED_DATE") break;
  }
  return { ok: false, reason: lastError };
}

/**
 * Record a reservation a person has to deal with. Shown in the dashboard's
 * "Needs attention" banner (lib/alerts.ts) until someone marks it handled.
 *
 * Once per OTA booking and action: the daily catch-up re-reads every
 * reservation, and a banner that grows by one copy of the same problem each
 * night stops being read.
 */
async function recordAttention(
  r: Reservation,
  via: "webhook" | "catch_up",
  reason: string
): Promise<void> {
  const existing = await prisma.channelSyncLog.findFirst({
    where: {
      channel: AIOSELL_CHANNEL,
      action: `reservation_${r.action}`,
      status: { in: ["needs_attention", "handled"] },
      payload: { path: ["bookingId"], equals: r.bookingId },
    },
    select: { id: true },
  });
  if (existing) return;
  await prisma.channelSyncLog.create({
    data: {
      direction: "pull",
      channel: AIOSELL_CHANNEL,
      action: `reservation_${r.action}`,
      payload: loggableReservation(r, via),
      status: "needs_attention",
      errorMessage: reason,
    },
  });
  console.error(`[aiosell] ${r.channel} ${r.bookingId} (${r.action}) needs attention: ${reason}`);
}

async function hasAttentionRow(r: Reservation): Promise<boolean> {
  const row = await prisma.channelSyncLog.findFirst({
    where: {
      channel: AIOSELL_CHANNEL,
      status: { in: ["needs_attention", "handled"] },
      payload: { path: ["bookingId"], equals: r.bookingId },
    },
    select: { id: true },
  });
  return row !== null;
}

async function recordHandled(
  r: Reservation,
  via: "webhook" | "catch_up",
  outcome: ReservationOutcome,
  bookingId?: string
): Promise<void> {
  await prisma.channelSyncLog.create({
    data: {
      direction: "pull",
      channel: AIOSELL_CHANNEL,
      action: `reservation_${r.action}`,
      payload: { ...loggableReservation(r, via), outcome: outcome.kind },
      status: "success",
      errorMessage: null,
      bookingId: bookingId ?? null,
    },
  }).catch((err) => console.error("[aiosell] could not log reservation:", err));
}

async function audit(action: string, entityId: string, newValue: Prisma.InputJsonObject) {
  await prisma.auditLog.create({
    data: { userId: SYSTEM_ACTOR, action, entityType: "booking_group", entityId, newValue },
  }).catch((err) => console.error("[aiosell] audit write failed:", err));
}

async function cancelBookings(
  bookings: GroupWithBookings["bookings"],
  reason: string
): Promise<string[]> {
  const ids = bookings.filter((b) => b.status === "confirmed").map((b) => b.id);
  if (ids.length === 0) return [];
  await prisma.booking.updateMany({
    // Compare-and-swap on status, so a check-in landing at the same moment wins.
    where: { id: { in: ids }, status: "confirmed" },
    data: { status: "cancelled", cancelledAt: new Date(), cancellationReason: reason },
  });
  await releaseRoomsHolding(ids);
  for (const guestId of new Set(bookings.map((b) => b.guestId))) {
    await recalcGuestTotals(prisma, guestId);
  }
  return ids;
}

function span(bookings: GroupWithBookings["bookings"]): [Date, Date] | null {
  if (bookings.length === 0) return null;
  let from = bookings[0].checkIn;
  let to = bookings[0].checkOut;
  for (const b of bookings) {
    if (b.checkIn < from) from = b.checkIn;
    if (b.checkOut > to) to = b.checkOut;
  }
  return [from, to];
}

/** Same dates and the same room types (as a multiset) — a change of details, not of stay. */
function sameStay(group: GroupWithBookings, r: Reservation, cfg: AiosellConfig): boolean {
  const live = group.bookings.filter((b) => !ENDED.includes(b.status));
  if (live.length !== (r.rooms ?? []).length) return false;
  if (live.some((b) => toDayString(b.checkIn) !== r.checkin || toDayString(b.checkOut) !== r.checkout)) {
    return false;
  }
  const typeForCode = new Map([...cfg.roomCodes].map(([type, code]) => [code, type]));
  const want = (r.rooms ?? []).map((room) => typeForCode.get(room.roomCode) ?? "?").sort();
  const have = live.map((b) => b.room.roomType).sort();
  return want.join() === have.join();
}

async function book(r: Reservation, cfg: AiosellConfig, source: BookingSource, via: "webhook" | "catch_up") {
  const existing = await findGroup(source, r.bookingId);
  if (existing) {
    return { kind: "duplicate", message: "Reservation already recorded", bookingNumber: existing.groupNumber } as const;
  }

  const placed = await placeReservation(r, cfg, source, r.bookingId);
  if (placed.ok) {
    const outcome: ReservationOutcome = {
      kind: "created", message: "Reservation Updated Successfully", bookingNumber: placed.groupNumber,
    };
    await recordHandled(r, via, outcome);
    return outcome;
  }

  // A concurrent delivery of the same reservation (a retry racing the
  // original) may have won the unique index; that is a duplicate, not a
  // booking we failed to make.
  const winner = await findGroup(source, r.bookingId);
  if (winner) {
    return { kind: "duplicate", message: "Reservation already recorded", bookingNumber: winner.groupNumber } as const;
  }

  await recordAttention(r, via, placed.reason);
  // Accepted, not refused: the reservation is recorded and in front of staff.
  // Refusing would make AioSell retry three times and then give up, and the
  // booking would exist only on the OTA.
  return { kind: "needs_attention", message: "Reservation received; a room will be assigned by staff" } as const;
}

async function modify(r: Reservation, cfg: AiosellConfig, source: BookingSource, via: "webhook" | "catch_up") {
  const existing = await findGroup(source, r.bookingId);
  if (!existing) return book(r, cfg, source, via);

  const live = existing.bookings.filter((b) => !ENDED.includes(b.status));
  if (live.length === 0) {
    await recordAttention(r, via, `Modified on ${r.channel}, but ${existing.groupNumber} is already cancelled here`);
    return { kind: "needs_attention", message: "Reservation received; staff will review the change" } as const;
  }
  if (live.some((b) => b.status !== "confirmed")) {
    await recordAttention(
      r, via,
      `Modified on ${r.channel} after the guest checked in (${existing.groupNumber}) — apply the change by hand`
    );
    return { kind: "needs_attention", message: "Reservation received; staff will review the change" } as const;
  }

  if (sameStay(existing, r, cfg)) {
    // Same nights, same kinds of room: only the guest, the party or the price
    // changed. Updated in place — re-booking would briefly need a second room
    // of each type, and fail on a full night for no reason.
    const split = splitChannelAmount(r);
    const typeForCode = new Map([...cfg.roomCodes].map(([type, code]) => [code, type]));
    const remaining = live.map((b) => ({ ...b }));
    const adults = (r.rooms ?? []).reduce((s, room) => s + (room.occupancy?.adults ?? 1), 0);
    const children = (r.rooms ?? []).reduce((s, room) => s + (room.occupancy?.children ?? 0), 0);

    await prisma.$transaction(async (tx) => {
      for (const [i, room] of (r.rooms ?? []).entries()) {
        const type = typeForCode.get(room.roomCode);
        const target = remaining.findIndex((b) => b.room.roomType === type);
        const [b] = remaining.splice(target, 1);
        const cgst = Math.round((split[i].taxAmount / 2) * 100) / 100;
        await tx.booking.update({
          where: { id: b.id },
          data: {
            guestName: guestName(r),
            guestEmail: r.guest?.email?.trim() ?? "",
            guestPhone: guestPhone(r, source),
            adults: Math.max(1, adults),
            children,
            specialRequests: deskNotes(r, source),
            payAtHotel: r.pah === true,
            totalAmount: split[i].totalAmount,
            cgstAmount: cgst,
            sgstAmount: Math.round((split[i].taxAmount - cgst) * 100) / 100,
          },
        });
      }
      await tx.bookingGroup.update({
        where: { id: existing.id },
        data: {
          totalAmount: split.reduce((s, p) => s + p.totalAmount, 0),
          adults: Math.max(1, adults),
          children,
        },
      });
    });
    for (const guestId of new Set(live.map((b) => b.guestId))) {
      await recalcGuestTotals(prisma, guestId);
    }
    await audit("ota_booking_modified", existing.id, {
      groupNumber: existing.groupNumber, channel: r.channel, otaBookingId: r.bookingId, datesChanged: false,
    });
    const outcome: ReservationOutcome = {
      kind: "modified", message: "Reservation Modified Successfully", bookingNumber: existing.groupNumber,
    };
    await recordHandled(r, via, outcome);
    return outcome;
  }

  // Different nights or different rooms. Book the new stay FIRST and release
  // the old one only once that has committed: if the new dates cannot be had,
  // the guest keeps the stay they had rather than ending up with neither.
  const placed = await placeReservation(r, cfg, source, undefined);
  if (!placed.ok) {
    await recordAttention(
      r, via,
      `Modified on ${r.channel} but could not be moved: ${placed.reason}. ${existing.groupNumber} is unchanged.`
    );
    return { kind: "needs_attention", message: "Reservation received; staff will review the change" } as const;
  }

  const released = await cancelBookings(live, `Modified on ${r.channel} — replaced by ${placed.groupNumber}`);
  // Hand the reference over: off the old group first, or the unique index
  // refuses the second update.
  await prisma.$transaction([
    prisma.bookingGroup.update({ where: { id: existing.id }, data: { sourceBookingId: null } }),
    prisma.bookingGroup.update({ where: { id: placed.groupId }, data: { sourceBookingId: r.bookingId } }),
  ]);
  const oldSpan = span(live);
  if (oldSpan) await announceInventoryChange(oldSpan[0], oldSpan[1]);
  await audit("ota_booking_modified", placed.groupId, {
    groupNumber: placed.groupNumber, replaces: existing.groupNumber, released: released.length,
    channel: r.channel, otaBookingId: r.bookingId, datesChanged: true,
  });
  const outcome: ReservationOutcome = {
    kind: "modified", message: "Reservation Modified Successfully", bookingNumber: placed.groupNumber,
  };
  await recordHandled(r, via, outcome);
  return outcome;
}

async function cancel(r: Reservation, source: BookingSource, via: "webhook" | "catch_up") {
  const existing = await findGroup(source, r.bookingId);
  if (!existing) {
    // Nothing of ours to cancel — most often a reservation that never got a
    // room and is sitting in "needs attention". The cancellation settles it.
    await prisma.channelSyncLog.updateMany({
      where: {
        channel: AIOSELL_CHANNEL,
        status: "needs_attention",
        payload: { path: ["bookingId"], equals: r.bookingId },
      },
      data: { status: "handled", errorMessage: `Cancelled on ${r.channel} before a room was assigned` },
    });
    return { kind: "not_found", message: "No such reservation" } as const;
  }

  const live = existing.bookings.filter((b) => !ENDED.includes(b.status) && b.status !== "checked_out");
  if (live.length === 0) {
    return { kind: "already_cancelled", message: "Reservation Cancelled Successfully", bookingNumber: existing.groupNumber } as const;
  }

  const inHouse = live.filter((b) => b.status === "checked_in");
  const released = await cancelBookings(live, `Cancelled on ${r.channel}`);
  if (inHouse.length > 0) {
    await recordAttention(
      r, via,
      `Cancelled on ${r.channel} while the guest is checked in (${existing.groupNumber}) — not cancelled here`
    );
  }
  const s = span(live);
  if (s) await announceInventoryChange(s[0], s[1]);
  await audit("ota_booking_cancelled", existing.id, {
    groupNumber: existing.groupNumber, channel: r.channel, otaBookingId: r.bookingId, released: released.length,
  });
  const outcome: ReservationOutcome = {
    kind: "cancelled", message: "Reservation Cancelled Successfully", bookingNumber: existing.groupNumber,
  };
  await recordHandled(r, via, outcome);
  return outcome;
}

/**
 * Apply one reservation from AioSell. Idempotent: the same delivery twice
 * leaves the same state as once.
 *
 * Returns an outcome for every *decided* case, including the ones a person
 * must finish (`needs_attention`) — those are recorded, so AioSell should stop
 * retrying. Throws only on a genuinely transient failure (the database is
 * unreachable), where a retry is exactly what we want.
 */
export async function handleReservation(
  r: Reservation,
  via: "webhook" | "catch_up" = "webhook",
  cfg: AiosellConfig | null = aiosellConfig()
): Promise<ReservationOutcome> {
  if (!cfg) throw new Error("AioSell is not configured");
  if (r.hotelCode !== cfg.hotelCode) {
    return { kind: "wrong_hotel", message: `Unknown hotelCode ${r.hotelCode}` };
  }
  const source = channelSource(r.channel);
  if (r.action === "cancel") return cancel(r, source, via);
  if (r.action === "modify") return modify(r, cfg, source, via);
  return book(r, cfg, source, via);
}

// ─────────────────────────────────────────────
// No-show at the channel
// ─────────────────────────────────────────────

/**
 * Our source → the `channel` AioSell's Mark No Show accepts. It supports
 * exactly two: `booking.com`, and `gommt` for MakeMyTrip and Goibibo alike.
 * Anything else has no API and is reported in that OTA's own extranet.
 */
export function noShowChannel(source: string): "booking.com" | "gommt" | null {
  if (source === "booking_com") return "booking.com";
  if (source === "mmt" || source === "goibibo") return "gommt";
  return null;
}

/** When this OTA booking was reported as a no-show, or null if it never was. */
export async function noShowReportedAt(otaBookingId: string): Promise<Date | null> {
  const row = await prisma.channelSyncLog.findFirst({
    where: {
      channel: AIOSELL_CHANNEL,
      action: "noshow",
      status: "success",
      payload: { path: ["bookingId"], equals: otaBookingId },
    },
    select: { createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  return row?.createdAt ?? null;
}

export type NoShowResult =
  | { ok: true }
  | { ok: false; reason: "not_configured" | "unsupported_channel" | "already_reported" | "refused"; message: string };

/**
 * Tell the OTA the guest did not arrive.
 *
 * **Only ever from a person pressing a button**, never from the night audit.
 * It can trigger the channel's no-show charge on the guest, and the audit marks
 * no-shows on the morning after the arrival day, when a late arrival may still
 * be on the road. Reported once per OTA booking — a party of several rooms is
 * one reservation at the channel.
 */
export async function markNoShowAtChannel(
  source: string,
  otaBookingId: string,
  cfg: AiosellConfig | null = aiosellConfig()
): Promise<NoShowResult> {
  if (!cfg) return { ok: false, reason: "not_configured", message: "AioSell is not configured" };
  const channel = noShowChannel(source);
  if (!channel) {
    return {
      ok: false, reason: "unsupported_channel",
      message: "AioSell can report no-shows only for Booking.com, MakeMyTrip and Goibibo",
    };
  }
  if (await noShowReportedAt(otaBookingId)) {
    return { ok: false, reason: "already_reported", message: "Already reported to the channel" };
  }

  let result: NoShowResult;
  let response: unknown = null;
  try {
    const r = await aiosellPost(
      cfg,
      `/marknoshow/${encodeURIComponent(cfg.partnerId)}`,
      { hotelCode: cfg.hotelCode, bookingId: otaBookingId, channel },
      BACKGROUND_TIMEOUT_MS
    );
    response = r.body;
    result = r.ok ? { ok: true } : { ok: false, reason: "refused", message: describe(r) };
  } catch (err) {
    result = { ok: false, reason: "refused", message: (err as Error).message };
  }

  await prisma.channelSyncLog.create({
    data: {
      direction: "push",
      channel: AIOSELL_CHANNEL,
      action: "noshow",
      payload: { bookingId: otaBookingId, channel },
      response: response === null ? undefined : (response as object),
      status: result.ok ? "success" : "failed",
      errorMessage: result.ok ? null : result.message,
    },
  });
  return result;
}

// ─────────────────────────────────────────────
// Daily catch-up
// ─────────────────────────────────────────────

/**
 * Re-read reservations from AioSell and apply what we missed.
 *
 * AioSell retries a failed webhook three times, fifteen seconds apart, and
 * then gives up — a deploy, a cold start that times out, or a database blip is
 * enough to lose one. The documented fallback is the fetch endpoint, which
 * this reads for stays from today across the horizon.
 *
 * Only fills gaps: a reservation we already hold, unchanged, is skipped
 * rather than re-applied, so the run writes nothing on a normal day.
 */
export async function catchUpReservations(): Promise<{
  fetched: number; applied: number; skipped: number; error?: string;
}> {
  const cfg = aiosellConfig();
  if (!cfg) return { fetched: 0, applied: 0, skipped: 0, error: "AioSell is not configured" };

  const start = today();
  const end = addDays(start, SYNC_HORIZON_DAYS);
  let r: AiosellResponse;
  try {
    r = await aiosellPost(
      cfg,
      `/data/${encodeURIComponent(cfg.partnerId)}`,
      { type: "reservation", hotelCode: cfg.hotelCode, startDate: toDayString(start), endDate: toDayString(end) },
      BACKGROUND_TIMEOUT_MS
    );
  } catch (err) {
    return { fetched: 0, applied: 0, skipped: 0, error: (err as Error).message };
  }
  if (!r.ok || !Array.isArray(r.body)) {
    return { fetched: 0, applied: 0, skipped: 0, error: describe(r) };
  }

  let applied = 0;
  let skipped = 0;
  for (const raw of r.body) {
    const parsed = ReservationSchema.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const res = parsed.data;
    if (res.hotelCode !== cfg.hotelCode) {
      skipped++;
      continue;
    }
    const source = channelSource(res.channel);
    // Already in front of staff, or already dealt with by them. Re-trying it
    // here could book a second room for a guest the desk has placed by hand.
    if (res.action !== "cancel" && (await hasAttentionRow(res))) {
      skipped++;
      continue;
    }
    if (res.action !== "cancel") {
      const existing = await findGroup(source, res.bookingId);
      if (existing && sameStay(existing, res, cfg)) {
        skipped++;
        continue;
      }
    }
    const outcome = await handleReservation(res, "catch_up", cfg);
    if (["created", "modified", "cancelled", "needs_attention"].includes(outcome.kind)) applied++;
    else skipped++;
  }

  return { fetched: r.body.length, applied, skipped };
}
