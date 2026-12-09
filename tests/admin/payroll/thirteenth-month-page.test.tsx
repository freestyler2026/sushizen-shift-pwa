// tests/admin/payroll/thirteenth-month-page.test.tsx — paying the 13th month on 15 Dec
// with Dec 11–25 assumed (owner, 2026-12-09).
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => ({ staffName: "Peter Villafuerte", role: "HR_MANAGER", city: "manila" }),
  getAuthHeaders: () => ({}),
}));

import ThirteenthMonthPage from "@/app/admin/payroll/manila/13th-month/page";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown) => Promise.resolve({
  ok: true, status: 200, headers: new Headers(),
  json: () => Promise.resolve(b), text: () => Promise.resolve(JSON.stringify(b)),
  clone() { return this as Response; },
} as unknown as Response);

const cut = (cutoff: string, earned: number, source = "os") => ({
  source, period_label: cutoff, cutoff, start_date: "2026-11-26", end_date: "2026-12-10", period_status: "draft",
  released: true, basic_pay: earned, late_absent: 0, basic_earned: earned,
});
const base = { cutoffs: [cut("Nov 26 to Dec 10", 10000)], basic_pay: 230000, late_absent: 500, basic_earned: 229500,
  thirteenth_month: 19125, os_cutoffs: 8, imported_cutoffs: 15, unpaid_cutoffs: 0, unreleased_cutoffs: 0 };
const REPORT = {
  year: 2026, first_os_period: "2026-08-2H",
  actual_through: "2026-12-10", assumed_from: "2026-12-11", assumed_to: "2026-12-25",
  rows: [
    { ...base, staff_name: "Ana", assumed_cutoffs: [cut("Dec 11 to Dec 25", 10000, "assumed")], basic_assumed: 10000,
      thirteenth_month_to_pay: 19958.33, payable: true, not_payable_reason: "", missing_cutoffs: [], payout: null,
      no_run_cutoffs: ["Sep 26 to Oct 10"], assumed_note: "" },
    { ...base, staff_name: "Ben", imported_cutoffs: 0, assumed_cutoffs: [], basic_assumed: 9000, thirteenth_month_to_pay: 9000,
      payable: true, not_payable_reason: "", missing_cutoffs: ["Dec 26 to Jan 10", "Jan 11 to Jan 25"], payout: null },
    { ...base, staff_name: "Cy", assumed_cutoffs: [], basic_assumed: 0, thirteenth_month_to_pay: 0, payable: false,
      not_payable_reason: "Last working day 2026-10-31: the 13th month is paid through the clearance", missing_cutoffs: [], payout: null },
  ],
};
const calls: { url: string; method: string; body: any }[] = [];

beforeEach(() => {
  calls.length = 0;
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method || "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (String(url).includes("/lock")) return ok({ ok: true, locked: ["Ana"], skipped: [{ staff_name: "Ben", reason: "Cut-offs missing: Dec 26 to Jan 10" }] });
    if (String(url).includes("/release")) return ok({ ok: true, released: ["Ana"] });
    return ok(REPORT);
  });
});

describe("13th Month", () => {
  it("shows the assumed cut-off, what to pay, and who cannot be paid yet", async () => {
    render(<ThirteenthMonthPage />);
    const ana = await screen.findByTestId("row-Ana");
    expect(within(ana).getByText("₱19,958.33")).toBeTruthy();
    expect(within(ana).getByText("Ready to lock")).toBeTruthy();
    expect(within(screen.getByTestId("row-Ben")).getByText("2 cut-offs missing")).toBeTruthy();
    expect(within(screen.getByTestId("row-Cy")).getByText(/paid through the clearance/)).toBeTruthy();
    expect(screen.getByTestId("assumed-note").textContent).toMatch(/Dec 11 – Dec 25 is not computed yet/);
    // Only Ben is short; nobody is counted for having no old payslip as such.
    const note = screen.getByTestId("old-payslips-note").textContent || "";
    expect(note).toMatch(/1 employee cannot be locked until a missing cut-off or hire date is filled in/);
    expect(note).not.toMatch(/none imported/);
    fireEvent.click(ana);
    expect(screen.getByText("assumed — half the monthly basic")).toBeTruthy();
    expect(within(ana).getByText(/1 with no OS payroll/)).toBeTruthy();
    expect(screen.getByText(/No OS payroll for Sep 26 to Oct 10/)).toBeTruthy();
  });

  it("locks the amounts and lists who was not locked", async () => {
    render(<ThirteenthMonthPage />);
    fireEvent.click(await screen.findByText("Lock amounts (1)"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.includes("/13th-month/2026/lock"))).toBe(true));
    expect(await screen.findByText(/Locked 1 employee\./)).toBeTruthy();
    expect(within(screen.getByTestId("skipped")).getByText(/Cut-offs missing/)).toBeTruthy();
  });

  it("marks locked amounts released after confirming", async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method || "GET", body: null });
      if (String(url).includes("/release")) return ok({ ok: true, released: ["Ana"] });
      return ok({ ...REPORT, rows: [{ ...REPORT.rows[0], payout: { amount: 19958.33, basic_earned: 229500, basic_assumed: 10000,
        actual_through: "2026-12-10", assumed_from: "2026-12-11", assumed_to: "2026-12-25", locked_by: "Peter",
        locked_at: "2026-12-13T02:00:00Z", released_by: "", released_at: null } }] });
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<ThirteenthMonthPage />);
    expect(within(await screen.findByTestId("row-Ana")).getByText("Locked")).toBeTruthy();
    fireEvent.click(screen.getByText("Mark released (1)"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.includes("/13th-month/2026/release"))).toBe(true));
  });
});
