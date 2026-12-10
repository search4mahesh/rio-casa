// @vitest-environment jsdom
/**
 * Housekeeping on a phone: the rooms waiting to be cleaned, each with a
 * "Mark clean" a thumb can hit. The panel used to offer only a six-column task
 * table, so a housekeeper finishing a room had no action for the room itself —
 * only for a task, which a check-out does not raise.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RoomTasksPanel from "@/components/admin/panels/RoomTasks";

const ROOMS = [
  { id: "r1", name: "Standard", roomNumber: "101", roomType: "standard", floor: 1, roomStatus: { housekeeping: "clean", occupancy: "vacant" } },
  { id: "r2", name: "Deluxe", roomNumber: "102", roomType: "deluxe", floor: 1, roomStatus: { housekeeping: "cleaning", occupancy: "vacant" } },
  { id: "r3", name: "Family", roomNumber: "105", roomType: "family", floor: 1, roomStatus: { housekeeping: "dirty", occupancy: "occupied" } },
];

function mockApi(rooms = ROOMS) {
  const fetchMock = vi.fn(async (url: string) => {
    const data = String(url).includes("rooms/status") ? rooms
      : String(url).includes("maintenanceCount") ? 0
      : [];
    return { json: async () => ({ success: true, data }) };
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

afterEach(() => vi.restoreAllMocks());

async function renderPanel(rooms = ROOMS) {
  const fetchMock = mockApi(rooms);
  render(<RoomTasksPanel />);
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
  return fetchMock;
}

describe("Rooms to clean", () => {
  it("lists dirty rooms before ones already being cleaned, and leaves clean ones out", async () => {
    await renderPanel();
    const list = screen.getByRole("heading", { name: /Rooms to clean/ }).nextElementSibling as HTMLElement;
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining("#105"),
      expect.stringContaining("#102"),
    ]);
    expect(within(list).queryByText("#101")).toBeNull();
  });

  it("says when a guest is still in the room", async () => {
    await renderPanel();
    expect(screen.getByText(/Guest in room/)).toBeTruthy();
  });

  it("offers Start only on a room nobody has started", async () => {
    await renderPanel();
    const list = screen.getByRole("heading", { name: /Rooms to clean/ }).nextElementSibling as HTMLElement;
    const [dirty, cleaning] = within(list).getAllByRole("listitem");
    expect(within(dirty).getByRole("button", { name: "Start" })).toBeTruthy();
    expect(within(cleaning).queryByRole("button", { name: "Start" })).toBeNull();
  });

  it("Mark clean writes the room's state, not a task's", async () => {
    const fetchMock = await renderPanel();
    const list = screen.getByRole("heading", { name: /Rooms to clean/ }).nextElementSibling as HTMLElement;
    const [dirty] = within(list).getAllByRole("listitem");
    await userEvent.click(within(dirty).getByRole("button", { name: "Mark clean" }));

    const patch = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
    expect(patch?.[0]).toBe("/api/admin/rooms/status");
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({ roomId: "r3", housekeeping: "clean" });
  });

  it("holds its buttons to a 44px target", async () => {
    await renderPanel();
    for (const b of screen.getAllByRole("button", { name: "Mark clean" })) {
      expect(b.className).toContain("min-h-[44px]");
    }
  });

  it("says so when every room is clean", async () => {
    await renderPanel([ROOMS[0]]);
    expect(screen.getByText("Every room is clean.")).toBeTruthy();
  });
});
