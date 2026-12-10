# Channel Manager — AioSell

**Status: built, switched off until AioSell credentials are set.** The property
chose [AioSell](https://apidocs.aiosell.com) on 2026-12-01. The half-built eZee
Centrix scaffolding that used to live here (`syncWithChannelManager`,
`pullOTABookings`, `/api/cron/pull-ota`) has been deleted.

Day-to-day rules for working on the code are in the "AioSell channel manager"
section of `CLAUDE.md`. This file is the go-live checklist and the record of
what was decided.

---

## What it does

| Direction | What | Where |
|---|---|---|
| out | Free rooms per room type per night, for the next 365 days | `pushInventory` → `POST {base}/update/{partner}` |
| in | OTA booking made / changed / cancelled | AioSell → `POST /api/channel/aiosell` → `handleReservation` |
| in, daily | Re-read reservations, apply any webhook we missed | `/api/cron/channel-sync` → `catchUpReservations` |
| out, daily | Re-publish the whole horizon | `/api/cron/channel-sync` → `syncAllInventory` |

**Rates are not pushed.** OTA prices are managed in AioSell's own dashboard,
by the owner's choice. A rate push (`/update-rates/{partner}`) can be added
later; nothing here assumes it never will.

## Decisions, and why

1. **Absolute counts, never deltas.** Every push sends "N rooms of this type are
   free on this night", computed from bookings by `freeRoomsByTypePerNight`.
   A push that fails is repaired by the next one, not compounded.
2. **One definition of "free".** The counts come from the same `loadOccupancy`
   the website uses. An unpaid website hold counts as taken; an OTA cannot be
   offered a room the wizard would refuse.
3. **OTA bookings go through `createGroupBooking`.** Same room lock, same
   exclusion constraint, same booking numbers. Priced with `channelPricing`
   — the amount the OTA charged — not our tariff.
4. **A reservation is recorded exactly once.** `booking_groups (source,
   source_booking_id)` is unique (`9_1_channel_booking_ref`), so a retried
   webhook or the daily re-read cannot book a second room.
5. **No room is never a silent failure.** It is answered 200 (so AioSell stops
   retrying) and recorded as `needs_attention`, which shows in the dashboard's
   "Needs attention" banner until someone places the guest and marks it handled.
6. **A change books the new stay before releasing the old.** If the new dates
   cannot be had the guest keeps what they had, and staff are told.
7. **Card data is never stored.** AioSell can send an encrypted guest card;
   it is parsed past and dropped. `loggableReservation` picks fields
   explicitly so a new sensitive field cannot start landing in the database.

## Going live — checklist

1. **Onboard with AioSell** as a customer, and for this connection as a **PMS
   partner**. They issue: a partner id (`{pms}`), the hotel code, and an API
   username/password.
2. **Agree a webhook username/password** with AioSell, and give them the
   webhook address: `https://<domain>/api/channel/aiosell` (shown on
   Rates & Channels → Channel Manager).
3. **Check the credentials and map room types.** With the four credential
   variables in `.env`, `npx tsx scripts/verify-aiosell.ts` calls AioSell's
   property-details endpoint and prints their `room_id`s, then reads the
   reservations AioSell holds. Read-only. Set
   `AIOSELL_ROOM_CODES=standard=…,deluxe=…,luxury=…,family=…` from its output,
   then `--push` sends real counts for the next 7 nights — that one writes.
4. **Set the eight `AIOSELL_*` variables** (see `.env.example`) in the Vercel
   project, Production environment.
5. **Apply the migrations** (`9_1_channel_booking_ref`, `9_2_booking_pay_at_hotel`): `npx prisma migrate deploy` (with
   `PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK=1` and the direct endpoint — see
   Migrations in `CLAUDE.md`).
6. **Delete `EZEE_API_URL` / `EZEE_API_KEY`** from the Vercel project. Nothing
   reads them any more.
7. **Deploy, then press "Send all free rooms now"** on Rates & Channels → Channel
   Manager. It should report Connected and log a successful push.
8. **Test with a real OTA booking** on a date nobody wants, then cancel it on
   the OTA. Both should appear under Recent activity, and the booking should
   appear and disappear on the calendar.

## Desk actions on OTA bookings

- **Record Payment** — on a pay-at-hotel booking (`pah: true`), once the guest
  has paid at the desk. Until then it is not counted as revenue (B-83, fixed).
- **Report No-Show to <OTA>** — on a booking already marked no-show, for
  Booking.com, MakeMyTrip and Goibibo (AioSell's `/marknoshow` supports only
  those). Managers only, behind a confirmation: the OTA may charge the guest a
  fee. Sent once; never automatic.

## Not built yet

- **Rate push**, by decision (above).
- **OTA guest messages** (AioSell's message webhook).
