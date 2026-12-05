// ─────────────────────────────────────────────────────────────
// GST slab for hotel accommodation, in one place.
//
// The rate crosses from 12% to 18% above ₹7,500 average nightly tariff.
// Two call sites need the threshold and must not drift: `applyGst` in
// lib/booking-service.ts, which charges the tax, and `allocate` in
// lib/room-capacity.ts, which decides *which* room carries an extra bed —
// and that decision can push a room's tariff across the slab (B-88). A bed
// placed in the ₹7,500 family room lifts it to ₹8,500 and taxes the whole
// room at 18%; the same bed in a ₹4,500 standard stays at 12%.
//
// This module imports nothing, so both lib/booking-service.ts and
// lib/room-capacity.ts (which booking-service already imports) can read it
// without forming a cycle.
// ─────────────────────────────────────────────────────────────

/** Above this average nightly tariff, accommodation GST is 18% rather than 12%. */
export const GST_SLAB_THRESHOLD = 7500;

/**
 * Combined GST fraction (CGST + SGST) for an average nightly tariff.
 * 0.12 at or below the slab, 0.18 above it.
 */
export function gstFraction(avgNightly: number): number {
  return avgNightly <= GST_SLAB_THRESHOLD ? 0.12 : 0.18;
}

/**
 * The GST-inclusive marginal cost, per night, of adding one extra bed to a
 * room — the bed's own tariff plus the change in the room's GST, which jumps
 * when the bed pushes the room across the slab. This is what bed placement
 * should minimise, not the bare bed rate (B-88).
 */
export function extraBedNightlyCost(pricePerNight: number, extraBedRate: number): number {
  const gstWithout = pricePerNight * gstFraction(pricePerNight);
  const gstWith = (pricePerNight + extraBedRate) * gstFraction(pricePerNight + extraBedRate);
  return extraBedRate + (gstWith - gstWithout);
}
