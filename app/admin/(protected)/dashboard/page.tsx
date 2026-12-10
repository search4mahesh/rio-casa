import Link from "next/link";
import { requireStaffPage } from "@/lib/admin-page-auth";
import { hasMinRole } from "@/lib/rbac-utils";
import { prisma } from "@/lib/prisma";
import { today, addDays, startOfMonth, addMonths, propertyHour, PROPERTY_TIME_ZONE } from "@/lib/dates";
import { amountToCollect } from "@/lib/booking-balance";
import RoomBoard from "@/components/admin/RoomBoard";
import AlertsBanner from "@/components/admin/AlertsBanner";
import { getOperationalAlerts } from "@/lib/alerts";
import { adminMetadata } from "@/lib/admin-metadata";

/** What every movement row needs: who, which room, and what is still owed. */
const movementSelect = {
  id: true,
  guestName: true,
  status: true,
  adults: true,
  nights: true,
  roomId: true,
  totalAmount: true,
  paymentStatus: true,
  source: true,
  payAtHotel: true,
  room: { select: { name: true, roomNumber: true } },
  payments: { where: { status: "completed" }, select: { amount: true } },
} as const;

/** Housekeeping states a guest can be shown into. */
const READY = new Set(["clean", "inspected"]);

function paidSoFar(payments: { amount: unknown }[]): number {
  return payments.reduce((sum, p) => sum + Number(p.amount), 0);
}

async function getTodayData() {
  // Calendar days against DATE columns — see lib/dates.ts. Local-midnight
  // bounds here used to select *yesterday*, so arrivals and departures were
  // both reporting the wrong day.
  const todayStart = today();
  const todayEnd = addDays(todayStart, 1);
  const monthStart = startOfMonth(todayStart);
  const nextMonthStart = addMonths(monthStart, 1);

  const [checkedInCount, totalRooms, monthStays, arrivals, departures, roomStatuses] = await Promise.all([
    // Occupancy is who is in-house *tonight*, so the stay has to span today.
    // Counting every `checked_in` row regardless of date reported 89% on a day
    // with two guests, because stays from months ago were never checked out.
    prisma.booking.count({
      where: {
        status: "checked_in",
        checkIn: { lte: todayStart },
        checkOut: { gt: todayStart },
      },
    }),
    prisma.room.count({ where: { isActive: true } }),
    // Revenue for stays *during* this month. Keying off createdAt reported ₹0
    // on the 1st of every month and disagreed with the reconciliation screen.
    // Read as rows rather than a `_sum` so the same set splits into what is
    // already in hand and what the desk still has to take.
    prisma.booking.findMany({
      where: {
        checkIn: { lt: nextMonthStart },
        checkOut: { gt: monthStart },
        status: { notIn: ["cancelled", "no_show"] },
      },
      select: {
        totalAmount: true,
        paymentStatus: true,
        source: true,
        payAtHotel: true,
        payments: { where: { status: "completed" }, select: { amount: true } },
      },
    }),
    // Arriving today
    prisma.booking.findMany({
      where: { checkIn: { gte: todayStart, lt: todayEnd }, status: { in: ["confirmed", "checked_in"] } },
      select: movementSelect,
      orderBy: { checkIn: "asc" },
    }),
    // Departing today
    prisma.booking.findMany({
      where: { checkOut: { gte: todayStart, lt: todayEnd }, status: { in: ["checked_in", "checked_out"] } },
      select: movementSelect,
      orderBy: { checkOut: "asc" },
    }),
    // Every room's housekeeping state — ~29 rows, read once rather than as a
    // relation select on each list (see Performance testing in CLAUDE.md).
    prisma.roomStatus.findMany({ select: { roomId: true, housekeeping: true } }),
  ]);

  const housekeeping = new Map(roomStatuses.map((r) => [r.roomId, r.housekeeping]));
  const toRow = (b: (typeof arrivals)[number]): Movement => ({
    id: b.id,
    guestName: b.guestName,
    status: b.status,
    adults: b.adults,
    nights: b.nights,
    room: b.room,
    // A room with no status row has never been touched by housekeeping, which
    // the board already renders as clean.
    housekeeping: housekeeping.get(b.roomId) ?? "clean",
    toCollect: amountToCollect({ ...b, paidSoFar: paidSoFar(b.payments) }),
  });

  const monthBooked = monthStays.reduce((sum, b) => sum + b.totalAmount, 0);
  const monthOutstanding = monthStays.reduce(
    (sum, b) => sum + amountToCollect({ ...b, paidSoFar: paidSoFar(b.payments) }),
    0,
  );

  return {
    occupancyPct: totalRooms > 0 ? Math.round((checkedInCount / totalRooms) * 100) : 0,
    checkedInCount,
    totalRooms,
    monthBooked,
    monthOutstanding,
    arrivals: arrivals.map(toRow),
    departures: departures.map(toRow),
  };
}

function fmtCurrency(n: number) {
  if (n >= 100000) return `₹${(n / 100000).toFixed(1)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(1)}K`;
  return `₹${n.toFixed(0)}`;
}

const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;

type Movement = {
  id: string;
  guestName: string;
  status: string;
  adults: number;
  nights: number;
  room: { name: string; roomNumber: string | null };
  housekeeping: string;
  toCollect: number;
};

/* Same two-tone vocabulary as the room board: amber means somebody has to act,
   everything else is neutral. The old list gave each booking status its own
   hue, so "confirmed" and "checked in" competed for attention with nothing to
   say about what the desk should do next. */
const ACTION = "bg-accent-100 text-accent-700 border border-accent-300";
const QUIET = "bg-gray-100 text-gray-600 border border-gray-200";

function Chip({ action, children }: { action?: boolean; children: React.ReactNode }) {
  return (
    <span className={`flex-shrink-0 px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${action ? ACTION : QUIET}`}>
      {children}
    </span>
  );
}

/**
 * Arrivals / departures — the two things that actually happen today, each
 * row saying what the desk has to do about it: is the room ready, and is
 * there money to take.
 */
function MovementList({
  title,
  empty,
  bookings,
  kind,
}: {
  title: string;
  empty: string;
  bookings: Movement[];
  kind: "arrival" | "departure";
}) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-medium text-gray-900">{title}</h2>
        <span className="text-xs text-gray-400">{bookings.length}</span>
      </div>
      {bookings.length === 0 ? (
        <p className="text-sm text-gray-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {bookings.map((b) => {
            const done = kind === "arrival" ? b.status === "checked_in" : b.status === "checked_out";
            const roomReady = READY.has(b.housekeeping);
            return (
              <li key={b.id}>
                <Link
                  href={`/admin/bookings/${b.id}`}
                  className="flex items-center justify-between gap-3 py-2.5 hover:bg-gray-50 -mx-1 px-1 rounded-lg transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-gray-900 truncate">{b.guestName}</div>
                    <div className="text-xs text-gray-500 truncate">
                      {b.room.roomNumber ? `#${b.room.roomNumber} ` : ""}{b.room.name} · {b.adults} adult{b.adults !== 1 ? "s" : ""} · {b.nights}N
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {done ? (
                      <Chip>{kind === "arrival" ? "Checked in" : "Checked out"}</Chip>
                    ) : (
                      <>
                        {kind === "arrival" && (
                          <Chip action={!roomReady}>
                            {roomReady ? "Room ready" : `Room ${b.housekeeping.replace(/_/g, " ")}`}
                          </Chip>
                        )}
                        {b.toCollect > 0 ? (
                          <Chip action>Collect {rupees(b.toCollect)}</Chip>
                        ) : (
                          <Chip>Paid</Chip>
                        )}
                      </>
                    )}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// "Today" is what the sidebar calls this page.
export const generateMetadata = () => adminMetadata("Today");

export default async function TodayPage() {
  const staff = await requireStaffPage();

  const data = await getTodayData();

  const isFrontDesk = hasMinRole(staff.role, "frontdesk");
  const isManager = hasMinRole(staff.role, "manager");

  // Money the property is holding that is not its own, and stays it still
  // believes are in progress. Both were only ever visible in a log line or an
  // unread `audit_log` row; this is the screen staff actually open. Refunds are
  // a manager's call, so front desk does not fetch them at all.
  const alerts = await getOperationalAlerts(isManager);

  // The property's clock, not the server's — Vercel runs UTC (B-98).
  const hour = propertyHour();
  const greeting = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";

  const arrivalsPending = data.arrivals.filter((b) => b.status !== "checked_in");
  const roomsNotReady = arrivalsPending.filter((b) => !READY.has(b.housekeeping)).length;
  const departuresPending = data.departures.filter((b) => b.status !== "checked_out");

  // Revenue is a manager-and-above concern; everyone else sees three tiles.
  // Neutral tiles: the number is the point, and the one colour on this screen
  // is kept for what needs doing (amber, as on the room board).
  const stats: { label: string; value: string | number; sub?: string; action?: boolean }[] = [
    {
      label: "Still to arrive today",
      value: arrivalsPending.length,
      sub: roomsNotReady > 0 ? `${roomsNotReady} room${roomsNotReady !== 1 ? "s" : ""} not ready` : undefined,
      action: roomsNotReady > 0,
    },
    { label: "Still to leave today", value: departuresPending.length },
    { label: "Occupancy", value: `${data.occupancyPct}%`, sub: `${data.checkedInCount} / ${data.totalRooms} rooms` },
    ...(isManager
      ? [{
          label: "Stays this month",
          value: fmtCurrency(data.monthBooked),
          sub: data.monthOutstanding > 0
            ? `${fmtCurrency(data.monthBooked - data.monthOutstanding)} in hand · ${fmtCurrency(data.monthOutstanding)} to collect`
            : "All collected",
        }]
      : []),
  ];

  return (
    <div className="p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold text-gray-900">
          Good {greeting}, {staff.name.split(" ")[0]}
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {new Date().toLocaleDateString("en-IN", {
            weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: PROPERTY_TIME_ZONE,
          })}
        </p>
      </div>

      <AlertsBanner alerts={alerts} />

      <div className={`grid grid-cols-2 gap-4 mb-6 ${isManager ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-gray-200 bg-white p-4">
            <div className="text-xs text-gray-500">{s.label}</div>
            <div className="text-2xl font-semibold text-gray-900 mt-1">{s.value}</div>
            {s.sub && (
              <div className={`text-xs mt-0.5 ${s.action ? "text-accent-700 font-medium" : "text-gray-500"}`}>{s.sub}</div>
            )}
          </div>
        ))}
      </div>

      {isFrontDesk && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
          <MovementList
            title="Arrivals"
            empty="No arrivals today"
            bookings={data.arrivals}
            kind="arrival"
          />
          <MovementList
            title="Departures"
            empty="No departures today"
            bookings={data.departures}
            kind="departure"
          />
        </div>
      )}

      <RoomBoard canCheckIn={isFrontDesk} />
    </div>
  );
}
