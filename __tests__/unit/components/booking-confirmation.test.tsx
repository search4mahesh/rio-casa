// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import messages from "@/messages/en.json";

const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: { booking: { findUnique } } }));
vi.mock("@/lib/page-metadata", () => ({ pageMetadata: vi.fn() }));
// The real copy, so a key the page reads and en.json lacks fails here.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await vi.importActual<typeof import("next-intl")>("next-intl");
  return {
    getTranslations: async (namespace: "booking") =>
      createTranslator({ locale: "en", messages, namespace }),
  };
});

import BookingConfirmationPage from "@/app/[locale]/booking/confirmation/page";

const booking = {
  bookingNumber: "BK-20270210-001",
  guestName: "Test Guest",
  guestEmail: "guest@example.com",
  checkIn: new Date("2027-02-10T00:00:00Z"),
  checkOut: new Date("2027-02-11T00:00:00Z"),
  nights: 1,
  adults: 2,
  children: 0,
  totalAmount: 5040,
  discountAmount: 0,
  status: "confirmed",
  paymentStatus: "paid",
  room: { name: "Standard Room", roomNumber: "101" },
};

async function show(overrides: Partial<typeof booking>, search: Record<string, string> = {}) {
  findUnique.mockResolvedValue({ ...booking, ...overrides });
  const { container } = render(
    await BookingConfirmationPage({ params: { locale: "en" }, searchParams: { id: "b1", ...search } })
  );
  return container;
}

describe("booking confirmation page", () => {
  beforeEach(() => findUnique.mockReset());

  it("confirms a paid booking", async () => {
    await show({});
    expect(screen.getByRole("heading").textContent).toBe(messages.booking.success);
  });

  it("never tells an unpaid guest they are confirmed", async () => {
    await show({ paymentStatus: "pending" });
    expect(screen.getByRole("heading").textContent).toBe(messages.booking.pendingTitle);
    expect(screen.queryByText(messages.booking.success)).toBeNull();
  });

  it("offers no direct UPI payment, even from an old ?method=upi link", async () => {
    const container = await show({ paymentStatus: "pending" }, { method: "upi" });
    expect(container.querySelector('a[href^="upi:"]')).toBeNull();
    expect(screen.getByRole("heading").textContent).toBe(messages.booking.pendingTitle);
  });
});
