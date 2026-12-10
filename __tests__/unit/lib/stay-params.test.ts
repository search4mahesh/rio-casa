import { describe, it, expect } from "vitest";
import { readStay } from "@/lib/stay-params";

describe("readStay", () => {
  it("makes no claim without dates", () => {
    expect(readStay({})).toEqual({ kind: "none" });
  });

  it("reads a valid future stay", () => {
    const stay = readStay({ checkIn: "2099-03-10", checkOut: "2099-03-12" });
    expect(stay.kind).toBe("stay");
    if (stay.kind === "stay") expect(stay.nights).toBe(2);
  });

  it("asks for the missing half of a range", () => {
    expect(readStay({ checkIn: "2099-03-10" })).toEqual({ kind: "error", message: "missingDate" });
  });

  // B-97: an impossible day was explained as a reversed range, pointing the
  // guest at the check-out field when it was the check-in that was wrong.
  it("calls an impossible date an invalid date, not a reversed range", () => {
    expect(readStay({ checkIn: "2099-02-30", checkOut: "2099-03-02" })).toEqual({
      kind: "error",
      message: "invalidDate",
    });
  });

  it("still calls a reversed range a reversed range", () => {
    expect(readStay({ checkIn: "2099-03-12", checkOut: "2099-03-10" })).toEqual({
      kind: "error",
      message: "invalidRange",
    });
  });

  it("refuses a stay in the past", () => {
    expect(readStay({ checkIn: "2000-03-10", checkOut: "2000-03-12" })).toEqual({
      kind: "error",
      message: "pastCheckIn",
    });
  });
});
