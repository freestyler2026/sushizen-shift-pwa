// tests/payroll/allowances-outdated.test.tsx
//
// Cyrine, 2026-12-19: the DTR was corrected hours after the last Compute and HR
// checked the old figures. The page now names who is out of date, and a ticked
// flag shows its new amount at once.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, it, expect, vi } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({
  getAuthHeaders: () => ({}),
  getUploadHeaders: () => ({}),
  getAuth: () => ({ staffName: "Yukihiro Nishimura", role: "HQ", city: "manila" }),
}));

const ITEM = {
  id: 1, staff_name: "Abegail A. Dalida", rules_version: "v2",
  cutoff1_start: "2026-09-16", cutoff1_end: "2026-09-30", cutoff1_working_days: 12, cutoff1_late_count: 3,
  cutoff1_late_minutes: 27, cutoff1_awol_days: 1, cutoff1_rejected_requests: 0, cutoff1_flag_no_notice: false,
  cutoff1_eligible: true, cutoff1_disqualify_reasons: "", cutoff1_amount: 600, cutoff1_short_days: 0,
  cutoff2_start: "2026-10-01", cutoff2_end: "2026-10-15", cutoff2_working_days: 9, cutoff2_late_count: 4,
  cutoff2_late_minutes: 58, cutoff2_awol_days: 0, cutoff2_rejected_requests: 0, cutoff2_flag_no_notice: false,
  cutoff2_eligible: true, cutoff2_disqualify_reasons: "", cutoff2_amount: 450, cutoff2_short_days: 0,
  pa_late_count: 7, pa_late_minutes: 85, pa_awol_days: 1, pa_eligible: false, pa_disqualify_reasons: "Absent 1d", pa_amount: 0,
  total_amount: 1050, computed_at: "2026-10-16T03:32:00Z", computed_by: "x", payout_month: "2026-10",
};
let calls: string[] = [];
let outdated: { staff_name: string; why: string }[] = [];
let total = 1050;
beforeEach(() => {
  calls = [];
  total = 1050;
  global.fetch = vi.fn((url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method || "GET"} ${u}`);
    let body: unknown = {};
    if (u.includes("/allowances/compute")) {
      outdated = [];
      body = { staff_count: 81, cutoff1: "a", cutoff2: "b", removed_stale: [] };
    } else if (u.includes("/flags")) {
      total = 777;
      body = { ok: true };
    } else if (u.includes("/allowances?month")) {
      body = { items: [{ ...ITEM, total_amount: total }], cutoff1: null, cutoff2: null, unsynced: null, outdated };
    }
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
  }) as unknown as typeof fetch;
});

import Page from "@/app/admin/payroll/manila/allowances/page";

describe("Allowances — the DTR changed after the compute", () => {
  it("names who is out of date and recomputes", async () => {
    outdated = [{ staff_name: "April Joyce A. Zulueta", why: "dtr_changed" }, { staff_name: "Cy New", why: "not_listed" }];
    render(<Page />);
    const box = await screen.findByTestId("allowance-outdated");
    expect(box.textContent).toContain("2 people are out of date");
    expect(box.textContent).toContain("April Joyce A. Zulueta, Cy New (not on the list yet)");
    fireEvent.click(screen.getByText("Recompute now"));
    await waitFor(() => expect(screen.queryByTestId("allowance-outdated")).toBeNull());
    expect(calls.some(c => c.startsWith("POST") && c.includes("/allowances/compute"))).toBe(true);
  });

  it("shows the new total after a flag is ticked", async () => {
    outdated = [];
    render(<Page />);
    fireEvent.click(await screen.findByText("Abegail A. Dalida"));
    expect(screen.queryByTestId("allowance-outdated")).toBeNull();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    expect((await screen.findAllByText(/777/)).length).toBeGreaterThan(0);
  });
});
