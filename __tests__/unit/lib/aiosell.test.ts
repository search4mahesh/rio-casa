/**
 * The pure half of the AioSell integration (lib/aiosell.ts): configuration,
 * authentication, channel names, and the shapes sent to and read from AioSell.
 * The database-touching half is exercised through the webhook route in
 * __tests__/unit/api/aiosell-webhook.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockLogCreate } = vi.hoisted(() => ({ mockLogCreate: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: { channelSyncLog: { create: mockLogCreate } },
}));

vi.mock("@/lib/booking-service", () => ({
  freeRoomsByTypePerNight: vi.fn().mockResolvedValue([
    { day: "2027-01-15", free: { standard: 3, family: 1 } },
    { day: "2027-01-16", free: { standard: 3, family: 1 } },
    { day: "2027-01-17", free: { standard: 2, family: 0 } },
  ]),
  getAvailableRooms: vi.fn(),
  createGroupBooking: vi.fn(),
  releaseRoomsHolding: vi.fn(),
  recalcGuestTotals: vi.fn(),
  announceInventoryChange: vi.fn(),
}));

import {
  parseRoomCodes,
  aiosellConfig,
  basicAuthMatches,
  channelSource,
  buildInventoryUpdates,
  splitChannelAmount,
  loggableReservation,
  ReservationSchema,
  pushInventory,
  notifyInventoryChange,
  type Reservation,
} from "@/lib/aiosell";
import { dateOnly } from "@/lib/dates";

const ENV = {
  AIOSELL_PARTNER_ID: "rio-pms",
  AIOSELL_HOTEL_CODE: "rio-casa",
  AIOSELL_API_USER: "api-user",
  AIOSELL_API_PASSWORD: "api-pass",
  AIOSELL_ROOM_CODES: "standard=STD,family=FAM",
};

const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}`;

describe("parseRoomCodes", () => {
  it("reads type=code pairs", () => {
    expect([...parseRoomCodes("standard=STD, family = FAM")!]).toEqual([
      ["standard", "STD"],
      ["family", "FAM"],
    ]);
  });

  it("refuses a malformed value rather than half-reading it", () => {
    // A typo must switch the integration off, not silently stop selling a type.
    expect(parseRoomCodes("standard=STD,family")).toBeNull();
    expect(parseRoomCodes("standard:STD")).toBeNull();
    expect(parseRoomCodes("")).toBeNull();
    expect(parseRoomCodes(undefined)).toBeNull();
  });

  it("refuses a type named twice, or two types sharing a code", () => {
    // Either way there is no single answer to "which of our rooms did the OTA sell?".
    expect(parseRoomCodes("standard=A,standard=B")).toBeNull();
    expect(parseRoomCodes("standard=A,deluxe=A")).toBeNull();
  });
});

describe("aiosellConfig", () => {
  it("is null until every variable is set — the integration is inert by default", () => {
    expect(aiosellConfig({})).toBeNull();
    for (const key of Object.keys(ENV)) {
      const partial = { ...ENV, [key]: "" };
      expect(aiosellConfig(partial), `${key} unset`).toBeNull();
    }
  });

  it("defaults to the live AioSell host and strips a trailing slash from an override", () => {
    expect(aiosellConfig(ENV)!.baseUrl).toBe("https://live.aiosell.com/api/v2/cm");
    expect(aiosellConfig({ ...ENV, AIOSELL_BASE_URL: "https://x.test/cm/" })!.baseUrl).toBe("https://x.test/cm");
  });
});

describe("basicAuthMatches", () => {
  const creds = { user: "aiosell", password: "s3cret" };

  it("accepts the agreed credentials", () => {
    expect(basicAuthMatches(basic("aiosell", "s3cret"), creds)).toBe(true);
  });

  it("refuses anything else", () => {
    expect(basicAuthMatches(basic("aiosell", "wrong"), creds)).toBe(false);
    expect(basicAuthMatches(basic("other", "s3cret"), creds)).toBe(false);
    expect(basicAuthMatches(basic("aiosell", "s3cret-longer"), creds)).toBe(false);
    expect(basicAuthMatches("Bearer s3cret", creds)).toBe(false);
    expect(basicAuthMatches(null, creds)).toBe(false);
    expect(basicAuthMatches("Basic !!!not-base64", creds)).toBe(false);
  });
});

describe("channelSource", () => {
  it.each([
    ["Booking.com", "booking_com"],
    ["booking.com", "booking_com"],
    ["Goibibo", "goibibo"],
    ["MakeMyTrip", "mmt"],
    ["gommt", "mmt"],
    ["agoda", "agoda"],
    ["Airbnb", "airbnb"],
    ["Expedia", "expedia"],
    ["Hotels.com", "expedia"],
  ])("%s → %s", (channel, source) => {
    expect(channelSource(channel)).toBe(source);
  });

  it("books an unfamiliar channel as other_ota rather than refusing it", () => {
    expect(channelSource("Ease My Trip")).toBe("other_ota");
  });
});

describe("buildInventoryUpdates", () => {
  const codes = new Map([["standard", "STD"], ["family", "FAM"]]);

  it("merges identical nights into one block with an INCLUSIVE end date", () => {
    const updates = buildInventoryUpdates(
      [
        { day: "2027-01-15", free: { standard: 3, family: 1 } },
        { day: "2027-01-16", free: { standard: 3, family: 1 } },
        { day: "2027-01-17", free: { standard: 2, family: 1 } },
      ],
      codes
    );
    expect(updates).toEqual([
      { startDate: "2027-01-15", endDate: "2027-01-16", rooms: [{ roomCode: "STD", available: 3 }, { roomCode: "FAM", available: 1 }] },
      { startDate: "2027-01-17", endDate: "2027-01-17", rooms: [{ roomCode: "STD", available: 2 }, { roomCode: "FAM", available: 1 }] },
    ]);
  });

  it("sends a sold-out type as 0 — omitting it would leave the OTA selling it", () => {
    const [u] = buildInventoryUpdates([{ day: "2027-01-15", free: { standard: 3 } }], codes);
    expect(u.rooms).toContainEqual({ roomCode: "FAM", available: 0 });
  });

  it("leaves out room types that are not mapped (not sold on OTAs)", () => {
    const [u] = buildInventoryUpdates([{ day: "2027-01-15", free: { standard: 3, luxury: 2 } }], codes);
    expect(u.rooms.map((r) => r.roomCode)).toEqual(["STD", "FAM"]);
  });
});

function reservation(overrides: Partial<Reservation> = {}): Reservation {
  return ReservationSchema.parse({
    action: "book",
    hotelCode: "rio-casa",
    channel: "Booking.com",
    bookingId: "111222333",
    checkin: "2027-01-15",
    checkout: "2027-01-17",
    amount: { amountAfterTax: 21000, amountBeforeTax: 18750, tax: 2250 },
    guest: { firstName: "Asha", lastName: "Rao", email: "asha@example.com", phone: "9988776655" },
    rooms: [
      { roomCode: "STD", occupancy: { adults: 2, children: 0 }, prices: [{ date: "2027-01-15", sellRate: 4000 }, { date: "2027-01-16", sellRate: 4000 }] },
      { roomCode: "FAM", occupancy: { adults: 3, children: 1 }, prices: [{ date: "2027-01-15", sellRate: 5375 }, { date: "2027-01-16", sellRate: 5375 }] },
    ],
    ...overrides,
  });
}

describe("ReservationSchema", () => {
  it("accepts a minimal cancel", () => {
    expect(ReservationSchema.safeParse({ action: "cancel", hotelCode: "h", channel: "Goibibo", bookingId: 123 }).success).toBe(true);
  });

  it("requires dates and rooms for a book", () => {
    expect(ReservationSchema.safeParse({ action: "book", hotelCode: "h", channel: "c", bookingId: "1" }).success).toBe(false);
  });

  it("rejects a date that does not exist, and a stay that ends before it starts", () => {
    const base = { action: "book", hotelCode: "h", channel: "c", bookingId: "1", rooms: [{ roomCode: "STD" }] };
    expect(ReservationSchema.safeParse({ ...base, checkin: "2027-02-30", checkout: "2027-03-02" }).success).toBe(false);
    expect(ReservationSchema.safeParse({ ...base, checkin: "2027-01-17", checkout: "2027-01-15" }).success).toBe(false);
  });
});

describe("splitChannelAmount", () => {
  it("splits by what each room sold for, and the parts sum to the whole exactly", () => {
    const parts = splitChannelAmount(reservation());
    expect(parts).toHaveLength(2);
    // 8,000 of 18,750 sold → 44.8% of the total.
    expect(parts[0]).toEqual({ totalAmount: 8960, taxAmount: 960 });
    expect(parts[0].totalAmount + parts[1].totalAmount).toBe(21000);
    expect(parts[0].taxAmount + parts[1].taxAmount).toBe(2250);
  });

  it("splits evenly when the channel sent no per-night prices", () => {
    const r = reservation({ rooms: [{ roomCode: "STD" }, { roomCode: "STD" }, { roomCode: "STD" }] as Reservation["rooms"] });
    const parts = splitChannelAmount(r);
    expect(parts.map((p) => p.totalAmount)).toEqual([7000, 7000, 7000]);
  });
});

describe("loggableReservation", () => {
  it("never carries card details or the raw OTA payload into the database", () => {
    const r = ReservationSchema.parse({
      ...reservation(),
      creditCard: { cardNumber: "ENCRYPTED-4111", cvv: "ENCRYPTED-123", expiry: "x" },
      payload: "<raw ota xml/>",
    });
    const logged = JSON.stringify(loggableReservation(r, "webhook"));
    expect(logged).not.toMatch(/4111|cvv|creditCard|ota xml/i);
    expect(logged).toContain("111222333");
  });
});

describe("pushInventory", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    mockLogCreate.mockReset().mockResolvedValue({});
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("POSTs absolute counts to /update/{partner} with Basic auth", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, message: "Inventory Updated Successfully" })));
    const result = await pushInventory(dateOnly("2027-01-15"), dateOnly("2027-01-18"), { cfg: aiosellConfig(ENV)! });

    expect(result).toEqual({ pushed: true, blocks: 2 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://live.aiosell.com/api/v2/cm/update/rio-pms");
    expect(init.headers.Authorization).toBe(basic("api-user", "api-pass"));
    const body = JSON.parse(init.body);
    expect(body.hotelCode).toBe("rio-casa");
    expect(body.updates[0]).toEqual({
      startDate: "2027-01-15", endDate: "2027-01-16",
      rooms: [{ roomCode: "STD", available: 3 }, { roomCode: "FAM", available: 1 }],
    });
    expect(mockLogCreate.mock.calls[0][0].data.status).toBe("success");
  });

  it("treats AioSell's 'success: false' as a failure, and logs it", async () => {
    // AioSell's auth failure is a 400 with this body; some refusals are a 200.
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, message: "Authentication Required!" }), { status: 200 }));
    const result = await pushInventory(dateOnly("2027-01-15"), dateOnly("2027-01-18"), { cfg: aiosellConfig(ENV)! });
    expect(result.pushed).toBe(false);
    expect(result.error).toContain("Authentication Required!");
    expect(mockLogCreate.mock.calls[0][0].data.status).toBe("failed");
  });

  it("does not throw when AioSell is unreachable", async () => {
    fetchMock.mockRejectedValue(new Error("connect ECONNREFUSED"));
    const result = await pushInventory(dateOnly("2027-01-15"), dateOnly("2027-01-18"), { cfg: aiosellConfig(ENV)! });
    expect(result).toMatchObject({ pushed: false, error: "connect ECONNREFUSED" });
  });

  it("notifyInventoryChange does nothing at all while AioSell is not configured", async () => {
    for (const key of Object.keys(ENV)) delete process.env[key];
    await notifyInventoryChange(dateOnly("2027-01-15"), dateOnly("2027-01-18"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockLogCreate).not.toHaveBeenCalled();
  });
});
