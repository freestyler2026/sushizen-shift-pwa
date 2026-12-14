// The employee's own 13th month statement (Cyrine, 2026-12-14).
import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import MyThirteenthMonth, { type ThirteenthStatement } from "@/components/MyThirteenthMonth";

const cut = (label: string, cutoff: string, basic: number | null, late: number | null, released = true) => ({
  period_label: label, cutoff, source: "os" as const, released,
  basic_pay: basic, late_absent: late, basic_earned: basic == null ? null : basic - (late || 0),
});

describe("13th month statement", () => {
  it("before HR confirms: counts released payslips only and says a draft is not counted", () => {
    const data: ThirteenthStatement = {
      year: 2026, available: true, state: "in_progress", pending_cutoffs: 1,
      cutoffs: [cut("2026-11-2H", "Nov 11 to Nov 25", 10000, 500), cut("2026-12-1H", "Nov 26 to Dec 10", null, null, false)],
      totals: { basic_pay: 10000, late_absent: 500, basic_earned: 9500, thirteenth_month: 791.67 },
      release: null, settlement: null, final: null,
    };
    render(<MyThirteenthMonth data={data} />);
    expect(screen.getByText("Being finalised by HR")).toBeTruthy();
    expect(screen.getByText("So far, from your released payslips")).toBeTruthy();
    expect(screen.getByText("₱791.67")).toBeTruthy();
    expect(screen.getByText(/Payslip not released yet — not counted/)).toBeTruthy();
    expect(screen.getAllByText("−₱500.00", { selector: "td" })).toHaveLength(2);   // the row and the total
  });

  it("once paid and settled: the December amount, the assumed half, the adjustment and the final", () => {
    const data: ThirteenthStatement = {
      year: 2026, available: true, state: "settled", pending_cutoffs: 0,
      cutoffs: [cut("2026-12-1H", "Nov 26 to Dec 10", 10000, 0)],
      totals: { basic_pay: 10000, late_absent: 0, basic_earned: 10000, thirteenth_month: 833.33 },
      release: { amount: 20833.33, basic_earned: 240000, basic_assumed: 10000, actual_through: "2026-12-10",
                 assumed_from: "2026-12-11", assumed_to: "2026-12-25", locked_at: "2026-12-14", released_at: "2026-12-15" },
      settlement: { period_label: "2026-12-2H", amount: -41.67, note: "" }, final: 20791.66,
    };
    render(<MyThirteenthMonth data={data} />);
    expect(screen.getByText("Paid and settled")).toBeTruthy();
    expect(screen.getByTestId("thirteenth-release").textContent).toMatch(/counted at half your monthly basic₱10,000.00/);
    expect(screen.getByText(/13th Month Pay Adjustment on your 2026-12-2H payslip/)).toBeTruthy();
    expect(screen.getByText("−₱41.67")).toBeTruthy();
    expect(screen.getAllByText("₱20,791.66").length).toBe(2);
  });

  it("says why when the OS payroll does not pay it", () => {
    render(<MyThirteenthMonth data={{ year: 2026, available: false, reason: "Employed by 7CZ: their employer pays the 13th month" }} />);
    expect(screen.getByTestId("thirteenth-unavailable").textContent).toMatch(/7CZ/);
  });
});
