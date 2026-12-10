// @vitest-environment jsdom
/**
 * The controls a thumb has to hit.
 *
 * Two of them were too small to hit reliably, and both were the only way to do
 * the thing they controlled: the booking wizard's room steppers at 32px and its
 * guest counter at 36px — the two most-pressed controls in the funnel, at two
 * different sizes nobody had decided on. (The testimonial dots, at 10px, went
 * with the carousel they drove.)
 *
 * jsdom has no layout, so these cannot measure a rendered box. They assert the
 * sizing classes instead, which is what `focus-visible.test.ts` does and for the
 * same reason: the failure being guarded against is someone hand-writing a
 * smaller size again, and that is visible in the source.
 *
 * The review tests below *are* behavioural — what is on the page is something
 * jsdom can genuinely check.
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) => {
    if (key === "testimonialRating") return `Rated ${values?.rating} out of 5`;
    const flat: Record<string, string> = {
      testimonialsTitle: "What our guests say",
      testimonialsLabel: "Guest reviews",
    };
    return flat[key] ?? key;
  },
}));

import Testimonials from "@/components/sections/Testimonials";

const QUOTES = [
  { id: "t1", guestName: "Asha", location: "Pune", review: "Wonderful stay.", rating: 5, stayDate: "March 2026" },
  { id: "t2", guestName: "Vikram", location: "Mumbai", review: "Quiet and green.", rating: 4, stayDate: null },
  { id: "t3", guestName: "Neha", location: null, review: "We will be back.", rating: 5, stayDate: null },
];

/** 44px is `w-11`/`h-11` in this project's Tailwind scale (2.75rem). */
const IS_44PX = /\bw-11\b/;

describe("tap target sizes", () => {
  it("gives the wizard's counters one 44px class, not four hand-written sizes", () => {
    const css = readFileSync("app/globals.css", "utf8");
    const rule = css.slice(css.indexOf(".stepper-button"));
    const body = rule.slice(0, rule.indexOf("}"));
    expect(body).toMatch(IS_44PX);
    expect(body).toMatch(/\bh-11\b/);

    // Both counters go through it, so they cannot drift to different sizes
    // again — the guest counter and the room steppers were 36px and 32px.
    const wizard = readFileSync("components/booking/BookingWizard.tsx", "utf8");
    expect(wizard.match(/stepper-button/g) ?? []).toHaveLength(4);
    expect(wizard).not.toMatch(/w-8 h-8 rounded-full border/);
    expect(wizard).not.toMatch(/w-9 h-9 rounded-full border/);
  });

});

// The carousel became three cards side by side: nobody pressed through it, so
// quotes two and three were effectively unpublished. What is left to guard is
// that every quote is on the page at once, and nothing pretends to be a control.
describe("guest reviews", () => {
  it("shows the first three quotes at once, with no carousel controls", () => {
    render(<Testimonials testimonials={[...QUOTES, { ...QUOTES[0], id: "t4", review: "A fourth." }]} />);
    expect(screen.getByText(/Wonderful stay/)).toBeTruthy();
    expect(screen.getByText(/Quiet and green/)).toBeTruthy();
    expect(screen.getByText(/We will be back/)).toBeTruthy();
    expect(screen.queryByText(/A fourth/)).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  /** Five drawn stars announce as nothing at all without this. */
  it("states the rating in words, not only in stars", () => {
    render(<Testimonials testimonials={QUOTES} />);
    expect(screen.getAllByRole("img", { name: "Rated 5 out of 5" })).toHaveLength(2);
    expect(screen.getByRole("img", { name: "Rated 4 out of 5" })).toBeTruthy();
  });

  // `isApproved` defaults to false, so a fresh property has none — an empty
  // section reads as broken.
  it("stands the section down when there is nothing approved", () => {
    const { container } = render(<Testimonials testimonials={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
