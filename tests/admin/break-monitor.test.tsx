// tests/admin/break-monitor.test.tsx — the live board, closing by hand, settings.
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => ({ staffName: "Cyrine Fernandez", role: "HR_MANAGER", city: "manila" }),
  getAuthHeaders: () => ({}),
}));

import BreakMonitorPage from "@/app/admin/break-monitor/page";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(b) } as Response);

const LIVE = {
  ok: true, now: "2026-12-08T06:00:00Z", shift_date: "2026-12-08", can_resolve: true, can_edit_settings: true,
  alerts_last_checked: "2026-12-08T05:59:30Z", alerts_error: null,
  rules: { tolerance_min: 5, grace_min: 10, serious_over_min: 30 },
  branches: [
    { branch_code: "PAR", on_shift: 9, cap: 2, over_cap: true, approval_required: true, on_break_count: 3, on_break: [
      { break_id: "b1", staff_name: "Ana", break_in_at: "2026-12-08T04:50:00Z", elapsed_min: 70, allowance_min: 60,
        state: "over", return_requested_at: null, pending_min: null, unconfirmed: false, outside: false, dist_m: 4 },
      { break_id: "b2", staff_name: "Ben", break_in_at: "2026-12-08T05:10:00Z", elapsed_min: 50, allowance_min: 60,
        state: "pending", return_requested_at: "2026-12-08T05:48:00Z", pending_min: 12, unconfirmed: true, outside: true, dist_m: 220 },
      { break_id: "b3", staff_name: "Cat", break_in_at: "2026-12-08T05:40:00Z", elapsed_min: 20, allowance_min: 60,
        state: "ok", return_requested_at: null, pending_min: null, unconfirmed: false, outside: false, dist_m: 3,
        start_unconfirmed: true, start_pressed_at: "2026-12-08T05:40:00Z" },
    ] },
    { branch_code: "TAFT", on_shift: 7, cap: null, over_cap: false, approval_required: false, on_break_count: 0, on_break: [] },
  ],
  overbreaks_today: [{ break_id: "x", staff_name: "Dan", branch_code: "CK", work_date: "2026-12-08", break_in_at: "2026-12-08T02:00:00Z",
    break_out_at: "2026-12-08T03:35:00Z", minutes: 95, allowance_min: 60, over_min: 35, serious: true, end_basis: "approval", approved_by: "Rica" }],
  events: [],
};
const SETTINGS = {
  ok: true, can_edit: true, city: "manila",
  branches: [{ branch_code: "CK", approval_required: false, max_on_break: null, cap_mode: "warn" },
             { branch_code: "PAR", approval_required: true, max_on_break: 2, cap_mode: "warn" }],
  approvers: [{ branch_code: "PAR", weekday: null, start_hour: 0, end_hour: 24, primary_staff: "Rica", secondary_staff: "" }],
  extra_recipients: [], recipients: ["Cyrine Fernandez"],
  // HQ is registered in Dubai; the settings list them for Manila too.
  people: ["Joel", "Rica", "Yusuke Uejima"],
  rules: { grace_min: 10, tolerance_min: 5, serious_over_min: 30, default_break_min: 60, start_earlier_max_min: 60 },
};
const calls: { url: string; method: string; body: any }[] = [];

beforeEach(() => {
  calls.length = 0;
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method || "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (String(url).includes("/breaks/live")) return ok(LIVE);
    if (String(url).includes("/breaks/settings")) return ok(SETTINGS);
    if (String(url).includes("/staff/names")) return ok({ names: ["Rica", "Joel"] });
    return ok({ ok: true });
  });
});

describe("Break Monitor", () => {
  it("shows each branch's breaks against the limit, and today's Over Breaks", async () => {
    render(<BreakMonitorPage />);
    const par = await screen.findByTestId("branch-PAR");
    expect(within(par).getByText("Ana")).toBeTruthy();
    expect(within(par).getByText("Over Break")).toBeTruthy();
    expect(within(par).getByText(/asked to return .* \(12 min ago\)/)).toBeTruthy();
    expect(within(par).getByText(/220 m from store/)).toBeTruthy();
    expect(within(screen.getByTestId("branch-TAFT")).getByText(/QR not switched on/)).toBeTruthy();
    expect(within(par).getByTestId("start-unconfirmed")).toBeTruthy();
    expect(screen.getByText("Dan")).toBeTruthy();
    expect(screen.getByText("+35")).toBeTruthy();
    expect(screen.getByText(/alerts checked/)).toBeTruthy();
    expect(screen.queryByTestId("alerts-stale")).toBeNull();
  });

  it("lets HR close a return nobody confirmed, with a reason", async () => {
    vi.spyOn(window, "prompt").mockReturnValue("PIC on leave");
    render(<BreakMonitorPage />);
    fireEvent.click(await screen.findByText("Close at request"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.includes("/breaks/b2/resolve"))).toBe(true));
    expect(calls.find((c) => c.url.includes("/resolve"))!.body).toEqual({ at: "request", note: "PIC on leave" });
  });

  it("saves the branch switch, the limit and the approvers", async () => {
    render(<BreakMonitorPage />);
    fireEvent.click(await screen.findByText("Settings"));
    fireEvent.click(await screen.findByLabelText("QR return at CK"));
    fireEvent.change(screen.getByLabelText("Break limit at CK"), { target: { value: "3" } });
    fireEvent.click(screen.getByText("Save settings"));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const body = calls.find((c) => c.method === "PUT")!.body;
    expect(body.branches[0]).toMatchObject({ branch_code: "CK", approval_required: true, max_on_break: 3 });
    expect(body.approvers).toEqual([{ branch_code: "PAR", weekday: null, start_hour: 0, end_hour: 24, primary_staff: "Rica", secondary_staff: "" }]);
  });

  it("switches the start QR on for a branch (Yusuke Uejima, 2026-12-09)", async () => {
    render(<BreakMonitorPage />);
    fireEvent.click(await screen.findByText("Settings"));
    fireEvent.click(await screen.findByLabelText("QR start at PAR"));
    fireEvent.click(screen.getByText("Save settings"));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body.branches[1]).toMatchObject({ branch_code: "PAR", start_approval_required: true });
  });

  it("adds HQ registered in Dubai to the alert list, and refuses a name not on file", async () => {
    render(<BreakMonitorPage />);
    fireEvent.click(await screen.findByText("Settings"));
    const box = await screen.findByLabelText("Add a person to tell");
    fireEvent.change(box, { target: { value: "Nobody Here" } });
    fireEvent.click(screen.getByText("Add"));
    expect(await screen.findByText(/is not on the staff list/)).toBeTruthy();
    fireEvent.change(box, { target: { value: "yusuke uejima" } });
    fireEvent.click(screen.getByText("Add"));
    expect(within(screen.getByTestId("extra-recipients")).getByText("Yusuke Uejima")).toBeTruthy();
    fireEvent.click(screen.getByText("Save settings"));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body.extra_recipients).toEqual(["Yusuke Uejima"]);
  });

  // Yusuke Uejima, 2026-12-11: once someone pressed Break Out their break left
  // the board and could not be looked up.
  it("lists every break of the day on Record, ended or not, and looks back by date", async () => {
    const DAY = (d: string) => ({ ok: true, city: "manila", date: d, today: "2026-12-11", tolerance_min: 5, breaks: d === "2026-12-11" ? [
      { break_id: "d1", staff_name: "Mika", branch_code: "CUB", break_in_at: "2026-12-11T05:00:00Z", break_out_at: "2026-12-11T05:55:00Z",
        on_break: false, minutes: 55, allowance_min: 60, over_min: 0, over: false, start_qr: true, start_confirmed_by: "Rica",
        start_earlier_min: 10, start_no_location: false, approved_by: "Hidenobu Yuzawa", end_basis: "request",
        approve_no_location: true, out_outside: false, out_dist_m: 3 },
      { break_id: "d2", staff_name: "Leo", branch_code: "CK", break_in_at: "2026-12-11T06:00:00Z", break_out_at: null,
        on_break: true, minutes: 80, allowance_min: 60, over_min: 20, over: true, start_qr: false, start_confirmed_by: null,
        start_earlier_min: null, start_no_location: false, approved_by: null, end_basis: null,
        approve_no_location: false, out_outside: null, out_dist_m: null },
    ] : [] });
    mockFetch.mockImplementation((url: string) => {
      const u = String(url);
      if (u.includes("/breaks/day")) return ok(DAY(new URL(u, "http://x").searchParams.get("date") || "2026-12-11"));
      if (u.includes("/breaks/history")) return ok({ ok: true, city: "manila", from: "2026-11-28", to: "2026-12-11",
        overbreaks: [], repeat: [], events: [], unconfirmed_starts: [] });
      if (u.includes("/breaks/live")) return ok(LIVE);
      return ok({ ok: true });
    });
    render(<BreakMonitorPage />);
    fireEvent.click(await screen.findByText("Record"));
    expect(await screen.findByText(/Breaks on today \(12-11\)/)).toBeTruthy();
    const rows = await screen.findAllByTestId("day-break");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText("Mika")).toBeTruthy();
    expect(screen.getByText("Mika")).toBeTruthy();
    expect(screen.getByText("Hidenobu Yuzawa")).toBeTruthy();
    expect(screen.getByText("on break")).toBeTruthy();
    expect(screen.getByText("+20")).toBeTruthy();
    expect(screen.getAllByLabelText("location off")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2026-12-10" } });
    expect(await screen.findByText("No breaks recorded on this day.")).toBeTruthy();
  });
});
