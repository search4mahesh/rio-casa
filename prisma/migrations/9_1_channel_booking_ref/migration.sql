-- ============================================================
-- CHANNEL BOOKING REFERENCE
--
-- OTA bookings arrive from AioSell (lib/aiosell.ts) by webhook, and again
-- through the daily catch-up that re-reads reservations in case a webhook was
-- missed. AioSell retries a failed delivery three times, fifteen seconds
-- apart. So the same OTA booking routinely reaches us more than once, and the
-- failure that would produce is one guest holding two rooms on the calendar —
-- the property's inventory shrinks for a stay that exists once.
--
-- The application checks for an existing group before creating one, but that
-- is a read followed by a write. This index makes the duplicate
-- unrepresentable rather than merely unlikely: the second writer's INSERT
-- fails inside `createGroupBooking`'s transaction, which rolls back whole.
-- Same reasoning as `13_payment_idempotency`.
--
-- The reference lives on the group, not on each booking row, because a party
-- booked through an OTA is several rooms under one channel reference.
--
-- Expressible in schema.prisma as `@@unique([source, sourceBookingId])`, so
-- the index name and column order below match what Prisma generates and
-- `migrate status` sees no drift. NULLs are distinct in a Postgres unique
-- index, so website, walk-in and phone groups — all NULL — are unaffected.
-- ============================================================

ALTER TABLE "booking_groups" ADD COLUMN "source_booking_id" TEXT;

CREATE UNIQUE INDEX "booking_groups_source_source_booking_id_key"
  ON "booking_groups" ("source", "source_booking_id");
