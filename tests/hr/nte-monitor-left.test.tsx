// People who have left are not late on anything (yuejim, 2026-12-14: Keven had
// left and his notice read "7 days late"). The monitor lists their open cases
// apart, uncounted, with one button to close them.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => ({ staffName: "Peter Villafuerte", role: "HR_MANAGER", city: "manila", hasSession: true }),
  getAuthHeaders: () => ({}),
  refreshAuthFromApi: async () => ({ staffName: "Peter Villafuerte", role: "HR_MANAGER", city: "manila", hasSession: true }),
  hasPermission: () => true,
}));

import NteMonitorPage from "@/app/admin/employee-cases/monitor/page";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(b) } as Response);

const STAGES = ["decide", "issue", "acknowledge", "explain", "close", "approve", "improve", "review", "formal"]
  .map((key) => ({ key, step: "", label: key, who: "", open: 0, overdue: 0, avg_days_waiting: null }));
const left = {
  kind: "notice", id: "n1", request_id: "", nte_id: "n1", city: "manila", staff_name: "Keven Jhon A. Ayubong",
  case_type: "NTE", violation_code: "", reason: "Absences", requested_by: "", source: "", stage: "acknowledge",
  step: "④", stage_label: "Waiting for the employee to acknowledge receipt", owner: "Peter Villafuerte",
  since: "2026-12-03", due: "2026-12-07", days_waiting: 11, days_overdue: 7, overdue: true, branch: "CUB",
};
const MONITOR = {
  ok: true, city: "manila", today: "2026-12-14", scope: "all", can_decide: true,
  deadlines: { decide: 1, issue: 3, acknowledge: 2, explain: 5, close: 5, approve: 2, improve: 7, review: 2, formal: 2 },
  summary: { open: 0, overdue: 0, closed_30d: 0 }, by_stage: STAGES, by_owner: [], by_branch: [],
  cash_drafts: null, cases: [], left_cases: [left], closed: [],
};
const CONFIG = { ok: true, can_decide: true, deciders: [], assignees: [], decisions: [], outcomes: [],
  can_approve: ["HR_MANAGER"], default_monitor_days: 7, review_results: [], can_approve_review: true };

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string) => {
    if (String(url).includes("/cases/monitor")) return ok(MONITOR);
    if (String(url).includes("/triage-config")) return ok(CONFIG);
    return ok({ ok: true, requests: 0, notices: 1, monitoring: 0 });
  });
});

describe("NTE cases of people who have left", () => {
  it("are listed apart and closed with one button", async () => {
    render(<NteMonitorPage />);
    const strip = await screen.findByTestId("left-cases", {}, { timeout: 5000 });
    expect(strip.textContent).toMatch(/1 open case for people who have left — not counted above/);
    fireEvent.click(screen.getByText(/Close Keven Jhon A\. Ayubong.s cases — has left/));
    await waitFor(() => {
      const call = mockFetch.mock.calls.find((c) => String(c[0]).endsWith("/api/admin/nte/close-for-separation"));
      expect(call).toBeTruthy();
      expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ staff_name: "Keven Jhon A. Ayubong", city: "manila" });
    });
  });
});

describe("A notice from NTE Cases", () => {
  it("downloads as a PDF from its row (yuejim: the case could not be opened as a notice)", async () => {
    const open = { ...left, staff_name: "Gerald Solomon", nte_id: "n9", id: "n9" };
    mockFetch.mockImplementation((url: string) => {
      if (String(url).includes("/cases/monitor")) return ok({ ...MONITOR, left_cases: [], cases: [open],
        summary: { open: 1, overdue: 1, closed_30d: 0 } });
      if (String(url).includes("/triage-config")) return ok(CONFIG);
      if (String(url).endsWith("/staff-records/n9/letter"))
        return Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(new Blob(["%PDF"])) } as Response);
      return ok({ ok: true });
    });
    (URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => "blob:x");
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
    render(<NteMonitorPage />);
    fireEvent.click(await screen.findByText("Gerald Solomon", {}, { timeout: 5000 }));
    fireEvent.click(await screen.findByTestId("download-notice"));
    await waitFor(() =>
      expect(mockFetch.mock.calls.some((c) => String(c[0]).endsWith("/api/admin/nte/staff-records/n9/letter"))).toBe(true));
  });
});
