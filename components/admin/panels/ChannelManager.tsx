"use client";

import { useEffect, useState, useCallback } from "react";
import { RefreshCw, Check, AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { useToast, Toast } from "@/components/ui/Toast";
import { apiJson } from "@/lib/api-client";
import { ErrorState } from "@/components/ui/ErrorState";
import { ROOM_TYPE_LABEL } from "@/lib/labels";

// ─────────────────────────────────────────────────────────────
// Setup → Channel Manager (AioSell). See lib/aiosell.ts.
//
// Three jobs: say whether the integration is switched on and, if not, exactly
// which variable is missing; list the OTA reservations a person has to place
// by hand; and show the recent traffic, so "did that booking reach us?" has an
// answer without a database client.
// ─────────────────────────────────────────────────────────────

type LogPayload = {
  channel?: string;
  bookingId?: string;
  checkin?: string | null;
  checkout?: string | null;
  guestName?: string;
  outcome?: string;
  from?: string;
  to?: string;
  blocks?: number;
} | null;

type LogRow = {
  id: string;
  direction: string;
  action: string;
  status: string;
  errorMessage: string | null;
  payload: LogPayload;
  createdAt: string;
};

type Status = {
  configured: boolean;
  webhookConfigured: boolean;
  missing: string[];
  roomCodesInvalid: boolean;
  hotelCode: string | null;
  webhookUrl: string;
  horizonDays: number;
  mapping: Array<{ roomType: string; roomCode: string | null }>;
  attention: Array<Omit<LogRow, "direction" | "status">>;
  logs: LogRow[];
};

function fmtWhen(d: string) {
  return new Date(d).toLocaleString("en-IN", {
    day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });
}

function describeLog(row: LogRow): string {
  const p = row.payload;
  if (row.action === "inventory") {
    return p?.from ? `Free rooms ${p.from} → ${p.to} (${p.blocks ?? 0} blocks)` : "Free rooms";
  }
  const verb = row.action.replace("reservation_", "");
  const who = [p?.channel, p?.bookingId].filter(Boolean).join(" ");
  const stay = p?.checkin ? ` · ${p.checkin} → ${p.checkout}` : "";
  const outcome = p?.outcome ? ` · ${p.outcome.replace(/_/g, " ")}` : "";
  return `${verb} ${who}${p?.guestName ? ` · ${p.guestName}` : ""}${stay}${outcome}`;
}

export default function ChannelManagerPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const { toast, showToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const data = await apiJson<Status>("/api/admin/channel");
    if (data.success) setStatus(data.data);
    else setLoadError(data.error);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function resync() {
    setSyncing(true);
    const data = await apiJson<{ blocks: number }>("/api/admin/channel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resync" }),
    });
    showToast(data.success ? "Free rooms sent to AioSell" : data.error);
    setSyncing(false);
    load();
  }

  async function resolve(id: string) {
    setResolvingId(id);
    const data = await apiJson("/api/admin/channel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "resolve", logId: id }),
    });
    showToast(data.success ? "Marked handled" : data.error);
    setResolvingId(null);
    load();
  }

  if (loading && !status) return <div className="p-6 py-16 text-center text-gray-400">Loading…</div>;
  if (loadError) return <div className="p-6"><ErrorState message={loadError} onRetry={load} /></div>;
  if (!status) return null;

  const live = status.configured && status.webhookConfigured;

  return (
    <div className="p-6 space-y-6">
      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-gray-900">AioSell channel manager</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Sends free rooms to the OTAs for the next {status.horizonDays} days and receives their bookings.
              OTA prices are managed in AioSell.
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
              live ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-600"
            }`}
          >
            {live ? <CheckCircle2 size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />}
            {live ? "Connected" : "Switched off"}
          </span>
        </div>

        {!live && (
          <div className="mt-3 text-sm text-gray-700 space-y-1">
            {status.missing.length > 0 && (
              <p>Not set in the environment: <code className="text-xs">{status.missing.join(", ")}</code></p>
            )}
            {status.roomCodesInvalid && (
              <p><code className="text-xs">AIOSELL_ROOM_CODES</code> is not in the form <code className="text-xs">standard=CODE,deluxe=CODE</code>.</p>
            )}
            {!status.webhookConfigured && (
              <p>Not set: <code className="text-xs">AIOSELL_WEBHOOK_USER, AIOSELL_WEBHOOK_PASSWORD</code> — OTA bookings are refused until they are.</p>
            )}
          </div>
        )}

        <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-gray-500">Hotel code</dt>
            <dd className="text-gray-900">{status.hotelCode ?? "—"}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-gray-500">Webhook address to give AioSell</dt>
            <dd className="text-gray-900 break-all"><code className="text-xs">{status.webhookUrl}</code></dd>
          </div>
        </dl>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-gray-500">
                <th className="py-1 pr-4 font-medium">Room type</th>
                <th className="py-1 font-medium">AioSell room code</th>
              </tr>
            </thead>
            <tbody>
              {status.mapping.map((m) => (
                <tr key={m.roomType} className="border-t border-gray-100">
                  <td className="py-1.5 pr-4">{ROOM_TYPE_LABEL[m.roomType] ?? m.roomType}</td>
                  <td className="py-1.5">
                    {m.roomCode ?? <span className="text-gray-400">Not sold on OTAs</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <button
          type="button"
          onClick={resync}
          disabled={!status.configured || syncing}
          className="btn-admin mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 text-sm"
        >
          <RefreshCw size={14} aria-hidden="true" className={syncing ? "animate-spin" : ""} />
          {syncing ? "Sending…" : "Send all free rooms now"}
        </button>
      </section>

      <section aria-labelledby="channel-attention">
        <h3 id="channel-attention" className="mb-2 flex items-center gap-2 font-semibold text-gray-900">
          <AlertTriangle size={16} className="text-accent" aria-hidden="true" />
          Needs a person ({status.attention.length})
        </h3>
        {status.attention.length === 0 ? (
          <p className="text-sm text-gray-500">Every OTA booking received has a room.</p>
        ) : (
          <ul className="space-y-2">
            {status.attention.map((a) => (
              <li key={a.id} className="rounded-xl border border-accent/40 bg-accent/5 p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-gray-900">
                      {describeLog({ ...a, direction: "pull", status: "needs_attention" })}
                    </p>
                    <p className="mt-1 text-gray-700">{a.errorMessage}</p>
                    <p className="mt-1 text-xs text-gray-500">Received {fmtWhen(a.createdAt)}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => resolve(a.id)}
                    disabled={resolvingId === a.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-lg border border-primary text-primary hover:bg-primary hover:text-white disabled:opacity-50"
                  >
                    <Check size={14} aria-hidden="true" />
                    {resolvingId === a.id ? "…" : "Mark handled"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="channel-log">
        <h3 id="channel-log" className="mb-2 font-semibold text-gray-900">Recent activity</h3>
        {status.logs.length === 0 ? (
          <p className="text-sm text-gray-500">Nothing sent or received yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
            {status.logs.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <span className="w-28 shrink-0 text-xs text-gray-500">{fmtWhen(row.createdAt)}</span>
                <span className="text-xs uppercase tracking-wide text-gray-400">
                  {row.direction === "push" ? "sent" : "received"}
                </span>
                <span className="min-w-0 flex-1 text-gray-800">{describeLog(row)}</span>
                <span
                  className={`text-xs font-medium ${
                    row.status === "success" ? "text-green-700"
                      : row.status === "failed" ? "text-red-700"
                      : "text-accent"
                  }`}
                >
                  {row.status.replace(/_/g, " ")}
                </span>
                {row.status === "failed" && row.errorMessage && (
                  <span className="basis-full text-xs text-red-700">{row.errorMessage}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <Toast message={toast} />
    </div>
  );
}
