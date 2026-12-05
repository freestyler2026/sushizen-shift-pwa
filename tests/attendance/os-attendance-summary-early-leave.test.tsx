// tests/attendance/os-attendance-summary-early-leave.test.tsx
//
// Yusuke Uejima, 2026-12-05: Daily Report shows the schedule beside the
// clock-out one day at a time; the Summary had absences and lateness but not
// early departures. It now has how often and how long, per person, with a
// total, a sort and the CSV.
import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
// One router for every render: the page's auth effect depends on it, and a new
// object each time re-runs the effect for ever.
const router = { replace: vi.fn(), push: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getAuth: () => ({ staffName: "Tester", role: "HQ", permissions: [], city: "manila" }),
    getAuthHeaders: () => ({ "Content-Type": "application/json" }),
  };
});

const ROWS = [
  { staff_name: "Stephen Ralf I. Sureta", branch_code: "PAR", worked_days: 3, absent_count: 0, leave_days: 0,
    late_count: 0, total_late_min: 0, early_leave_count: 2, total_early_leave_min: 550, no_clockout_count: 1 },
  { staff_name: "Rhemar Guerrero", branch_code: "TAFT", worked_days: 4, absent_count: 0, leave_days: 0,
    late_count: 0, total_late_min: 0, early_leave_count: 1, total_early_leave_min: 45, no_clockout_count: 0 },
  { staff_name: "Karen Jane Borja", branch_code: "PAR", worked_days: 1, absent_count: 2, leave_days: 0,
    late_count: 0, total_late_min: 0, early_leave_count: 0, total_early_leave_min: 0, no_clockout_count: 0 },
  // An older server sends neither field.
  { staff_name: "Leomar M. Go", branch_code: "PAR", worked_days: 3, absent_count: 1, leave_days: 0,
    late_count: 2, total_late_min: 29, no_clockout_count: 1 },
];

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string) => {
    const body = String(url).includes("/absent-late-summary") ? { summary: ROWS } : {};
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body),
                             text: () => Promise.resolve(JSON.stringify(body)) } as Response);
  });
});

async function openSummary() {
  const Page = (await import("@/app/admin/os-attendance/page")).default;
  render(<Page />);
  fireEvent.click(await screen.findByRole("button", { name: /Summary/ }));
  await screen.findByText("Stephen Ralf I. Sureta");
}

const row = (name: string) => screen.getByText(name).closest("tr")!;

describe("OS Attendance Summary — leaving early", () => {
  it("shows how often and how long each person left early", async () => {
    await openSummary();
    expect(screen.getByRole("button", { name: /Left Early/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Early Time/ })).toBeTruthy();
    const cells = within(row("Stephen Ralf I. Sureta")).getAllByRole("cell").map(c => c.textContent);
    expect(cells).toContain("2");
    expect(cells).toContain("9h 10m");
    expect(within(row("Rhemar Guerrero")).getAllByRole("cell").map(c => c.textContent)).toContain("45m");
  });

  it("totals it beside the late and absence totals", async () => {
    await openSummary();
    const card = screen.getByText("Total Left Early").parentElement!.parentElement!;
    expect(card.textContent).toContain("3");
  });

  it("shows a dash, not NaN, when the server does not send the fields", async () => {
    await openSummary();
    const text = row("Leomar M. Go").textContent ?? "";
    expect(text).not.toContain("NaN");
    expect(text).not.toContain("undefined");
  });

  it("sorts by the time left early", async () => {
    await openSummary();
    fireEvent.click(screen.getByRole("button", { name: /Early Time/ }));
    const names = screen.getAllByRole("row").slice(1).map(r => within(r).getAllByRole("cell")[0].textContent);
    expect(names.slice(0, 2)).toEqual(["Stephen Ralf I. Sureta", "Rhemar Guerrero"]);
  });
});
