// ─────────────────────────────────────────────────────────────
// GST on hotel accommodation, in one place.
//
// **Whether there is any comes first.** `PROPERTY.gstRegistered` is false until
// the operating firm has a GSTIN, and an unregistered business may not collect
// GST at all (CGST Act s.32) — so every rate below is 0 until that flag is
// turned on, and guests pay the tariff and nothing more (B-101).
//
// Once registered: 5% (without input tax credit) up to ₹7,500 a night since
// 22 Sep 2025 — it was 12% before that — and 18% above.
//
// Two call sites need the rate and must not drift: `applyGst` in
// lib/booking-service.ts, which charges the tax, and `allocate` in
// lib/room-capacity.ts, which decides *which* room carries an extra bed —
// and that decision can push a room's tariff across the slab (B-88). A bed
// placed in the ₹7,500 family room lifts it to ₹8,500 and taxes the whole
// room at 18%; the same bed in a ₹4,500 standard stays at 5%.
//
// `allocate` also runs in the browser, which is why registration is a fact in
// lib/property.ts and not derived from `HOTEL_GSTIN`: a server-only variable
// would make the wizard and the server place the same bed in different rooms.
// ─────────────────────────────────────────────────────────────
import { PROPERTY } from "@/lib/property";

/** Above this average nightly tariff, accommodation GST is 18% rather than 5%. */
export const GST_SLAB_THRESHOLD = 7500;

/**
 * Combined GST percentage (CGST + SGST) for an average nightly tariff:
 * 0 while the property is unregistered, then 5 up to the slab and 18 above it.
 */
export function gstPercent(avgNightly: number): number {
  if (!PROPERTY.gstRegistered) return 0;
  return avgNightly <= GST_SLAB_THRESHOLD ? 5 : 18;
}

/**
 * The GST-inclusive marginal cost, per night, of adding one extra bed to a
 * room — the bed's own tariff plus the change in the room's GST, which jumps
 * when the bed pushes the room across the slab. This is what bed placement
 * should minimise, not the bare bed rate (B-88).
 */
export function extraBedNightlyCost(pricePerNight: number, extraBedRate: number): number {
  const gstOn = (nightly: number) => (nightly * gstPercent(nightly)) / 100;
  return extraBedRate + (gstOn(pricePerNight + extraBedRate) - gstOn(pricePerNight));
}
