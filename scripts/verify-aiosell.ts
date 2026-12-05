import "dotenv/config";

/**
 * Checks the AioSell credentials against AioSell itself, before anything is
 * deployed with them.
 *
 *   npx tsx scripts/verify-aiosell.ts            # read-only: steps 1 and 2
 *   npx tsx scripts/verify-aiosell.ts --push     # also step 3, which WRITES
 *
 * 1. Property details — proves the partner id, hotel code and Basic auth are
 *    accepted, and prints AioSell's room ids, which is what
 *    `AIOSELL_ROOM_CODES` needs on its right-hand side.
 * 2. Reservations — reads what AioSell holds for the next year, through the
 *    same `/data` call the daily catch-up makes. Counts and channels only; no
 *    guest details are printed.
 * 3. `--push` — publishes our real free-room counts for the next 7 nights via
 *    `pushInventory`, the function the app uses. **This changes what the OTAs
 *    can sell**, so it is opt-in, and needs `AIOSELL_ROOM_CODES` set from
 *    step 1's output. The counts come from the bookings in `DATABASE_URL`, so
 *    they are the true answer for that database — point it at production.
 *
 * Steps 1 and 2 need only AIOSELL_PARTNER_ID, AIOSELL_HOTEL_CODE,
 * AIOSELL_API_USER and AIOSELL_API_PASSWORD (and AIOSELL_BASE_URL to aim at a
 * non-live host). They touch no database. Secrets are never printed.
 */

const DEFAULT_BASE = "https://live.aiosell.com/api/v2/cm";

const env = process.env;
const need = ["AIOSELL_PARTNER_ID", "AIOSELL_HOTEL_CODE", "AIOSELL_API_USER", "AIOSELL_API_PASSWORD"];
const missing = need.filter((k) => !env[k]?.trim());
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(", ")}`);
  process.exit(1);
}

const base = (env.AIOSELL_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "");
const partner = encodeURIComponent(env.AIOSELL_PARTNER_ID!);
const hotelCode = env.AIOSELL_HOTEL_CODE!;
const auth = "Basic " + Buffer.from(`${env.AIOSELL_API_USER}:${env.AIOSELL_API_PASSWORD}`).toString("base64");

async function call(method: "GET" | "POST", path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: auth, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  const declined = !!json && typeof json === "object" && (json as { success?: unknown }).success === false;
  return { ok: res.ok && !declined, status: res.status, json, text };
}

function failure(r: { status: number; json: unknown; text: string }) {
  const msg = r.json && typeof r.json === "object" && "message" in r.json
    ? String((r.json as { message: unknown }).message)
    : r.text.slice(0, 300);
  return `HTTP ${r.status} — ${msg}`;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

async function main() {
  console.log(`AioSell at ${base}, partner "${env.AIOSELL_PARTNER_ID}", hotel "${hotelCode}"\n`);
  let failed = false;

  // 1 ───────────────────────────────────────────
  console.log("1. Property details");
  const p = await call("GET", `/property_details/${encodeURIComponent(hotelCode)}?partnerId=${partner}`);
  if (!p.ok) {
    console.log(`   ✗ ${failure(p)}\n`);
    failed = true;
  } else {
    console.log("   ✓ credentials accepted. AioSell's answer (room ids go in AIOSELL_ROOM_CODES):");
    console.log(JSON.stringify(p.json, null, 2).split("\n").map((l) => "     " + l).join("\n") + "\n");
  }

  // 2 ───────────────────────────────────────────
  console.log("2. Reservations, next 365 days");
  const start = new Date();
  const end = new Date(start.getTime() + 365 * 86_400_000);
  const r = await call("POST", `/data/${partner}`, {
    type: "reservation", hotelCode, startDate: day(start), endDate: day(end),
  });
  if (!r.ok) {
    console.log(`   ✗ ${failure(r)}\n`);
    failed = true;
  } else if (!Array.isArray(r.json)) {
    console.log(`   ? accepted, but not a list — shape to check with AioSell: ${r.text.slice(0, 300)}\n`);
  } else {
    const byChannel = new Map<string, number>();
    for (const x of r.json as Array<{ channel?: string; action?: string }>) {
      const k = `${x.channel ?? "?"} / ${x.action ?? "?"}`;
      byChannel.set(k, (byChannel.get(k) ?? 0) + 1);
    }
    console.log(`   ✓ ${r.json.length} reservation(s)`);
    for (const [k, n] of byChannel) console.log(`     ${n} × ${k}`);
    console.log();
  }

  // 3 ───────────────────────────────────────────
  if (process.argv.includes("--push")) {
    console.log("3. Inventory push, next 7 nights (writes to AioSell)");
    // The app's own code, so this proves the path the app takes — imported
    // late because it pulls in Prisma and needs DATABASE_URL.
    const { aiosellConfig, pushInventory } = await import("../lib/aiosell");
    const { today, addDays } = await import("../lib/dates");
    const cfg = aiosellConfig();
    if (!cfg) {
      console.log("   ✗ AIOSELL_ROOM_CODES is missing or malformed — set it from step 1 first\n");
      failed = true;
    } else {
      const from = today();
      const result = await pushInventory(from, addDays(from, 7), { cfg });
      console.log(result.pushed
        ? `   ✓ pushed ${result.blocks} block(s); check the counts in AioSell's dashboard\n`
        : `   ✗ ${result.error}\n`);
      if (!result.pushed) failed = true;
    }
  } else {
    console.log("3. Inventory push — skipped (read-only run; add --push to send real counts)\n");
  }

  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
