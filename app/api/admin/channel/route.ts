import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/api-auth";
import { ok, fail, failValidation } from "@/lib/api-response";
import { absoluteUrl } from "@/lib/site-url";
import {
  aiosellConfig,
  webhookCredentials,
  syncAllInventory,
  AIOSELL_CHANNEL,
  AIOSELL_REQUIRED_VARS,
  SYNC_HORIZON_DAYS,
} from "@/lib/aiosell";

// GET  /api/admin/channel — what Setup → Channel Manager shows.
// POST /api/admin/channel — { action: "resync" } or { action: "resolve", logId }.
//
// Manager, like the rest of Setup. Never returns a credential: the screen says
// *whether* each variable is set, which is what a person configuring it needs,
// and nothing that would be worth reading over someone's shoulder.

export async function GET(req: NextRequest) {
  const auth = await requireRole(req, "manager");
  if (!auth.ok) return auth.response;

  const cfg = aiosellConfig();
  const missing = AIOSELL_REQUIRED_VARS.filter((name) => !process.env[name]);
  const roomCodesInvalid = Boolean(process.env.AIOSELL_ROOM_CODES) && !cfg && missing.length === 0;

  const roomTypes = await prisma.room.findMany({
    where: { isActive: true },
    select: { roomType: true },
    distinct: ["roomType"],
    orderBy: { roomType: "asc" },
  });

  const logs = await prisma.channelSyncLog.findMany({
    where: { channel: AIOSELL_CHANNEL },
    orderBy: { createdAt: "desc" },
    take: 40,
    select: {
      id: true, direction: true, action: true, status: true,
      errorMessage: true, payload: true, createdAt: true,
    },
  });

  const attention = await prisma.channelSyncLog.findMany({
    where: { channel: AIOSELL_CHANNEL, status: "needs_attention" },
    orderBy: { createdAt: "asc" },
    take: 50,
    select: { id: true, action: true, errorMessage: true, payload: true, createdAt: true },
  });

  return ok({
    configured: cfg !== null,
    webhookConfigured: webhookCredentials() !== null,
    missing,
    roomCodesInvalid,
    hotelCode: cfg?.hotelCode ?? process.env.AIOSELL_HOTEL_CODE ?? null,
    webhookUrl: absoluteUrl("/api/channel/aiosell"),
    horizonDays: SYNC_HORIZON_DAYS,
    mapping: roomTypes.map(({ roomType }) => ({
      roomType,
      roomCode: cfg?.roomCodes.get(roomType) ?? null,
    })),
    attention,
    logs,
  });
}

const ActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("resync") }),
  z.object({ action: z.literal("resolve"), logId: z.string().min(1) }),
]);

export async function POST(req: NextRequest) {
  const auth = await requireRole(req, "manager");
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = ActionSchema.safeParse(body);
  if (!parsed.success) return failValidation(parsed.error);

  if (parsed.data.action === "resync") {
    if (!aiosellConfig()) return fail("AioSell is not configured", 409);
    const result = await syncAllInventory();
    if (!result.pushed) return fail(`AioSell refused the update: ${result.error}`, 502);
    return ok(result);
  }

  const row = await prisma.channelSyncLog.findUnique({
    where: { id: parsed.data.logId },
    select: { id: true, channel: true, status: true, errorMessage: true },
  });
  if (!row || row.channel !== AIOSELL_CHANNEL) return fail("Alert not found", 404);
  if (row.status !== "needs_attention") return fail("Already resolved", 409);

  await prisma.channelSyncLog.update({
    where: { id: row.id },
    data: {
      status: "handled",
      errorMessage: `${row.errorMessage ?? ""} — marked handled by ${auth.staff.name}`.trim(),
    },
  });
  await prisma.auditLog.create({
    data: {
      userId: auth.staff.staffId,
      action: "channel_attention_handled",
      entityType: "channel_sync_log",
      entityId: row.id,
      oldValue: { reason: row.errorMessage },
    },
  });
  return ok({ id: row.id });
}
