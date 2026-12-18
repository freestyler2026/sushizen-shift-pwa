// New-hire transport support (owner, 2026-12-17): PHP 2,000 after 14 clean days, recorded by HR.
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({ staffName: "Camilla Gadingan", role: "ADMIN", city: "manila" }),
  getAuthHeaders: () => ({ "Content-Type": "application/json" }),
  tryRefreshAccessToken: async () => false,
}));

import TransportSupport from "@/app/admin/hr/onboarding/TransportSupport";

type Call = { url: string; method: string; body: Record<string, unknown> };
let calls: Call[] = [];
let routes: Array<[RegExp, string, (b: Record<string, unknown>) => [number, unknown]]> = [];
beforeEach(() => {
  calls = [];
  routes = [];
  global.fetch = vi.fn((u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    const method = (init?.method || "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ url, method, body });
    const hit = routes.find(([re, m]) => m === method && re.test(url));
    const [status, json] = hit ? hit[2](body) : [404, { detail: "not mocked" }];
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers: { "Content-Type": "application/json" } }));
  }) as unknown as typeof fetch;
});

const OV = {
  today: "2026-12-18", synced_to: "2026-12-15", counts: { overdue: 1, running: 1, paid: 1 },
  rules: { amount: 2000, summary: "PHP 2,000 after 14 days from the first clock-in…", payer: "Camilla Gadingan",
    follow_up: ["Yusuke Uejima", "Peter Villafuerte"] },
  people: [
    { staff_name: "Ana Cruz", branch: "TAFT", hire_date: "2026-12-01", first_day: "2026-12-01", status: "overdue",
      due: "2026-12-16", days_overdue: 2, record: null,
      attempts: [{ n: 1, start: "2026-12-01", end: "2026-12-14", due: "2026-12-16", state: "passed", reasons: [] }] },
    { staff_name: "Ben Reyes", branch: "PAR", hire_date: "2026-12-10", first_day: "2026-12-10", status: "running",
      record: null, attempts: [{ n: 1, start: "2026-12-10", end: "2026-12-23", due: "2026-12-25", state: "running", day: 9 }] },
    { staff_name: "Cy Lim", branch: "CUB", hire_date: "2026-10-06", first_day: "2026-10-06", status: "paid",
      attempts: [], record: { staff_name: "Cy Lim", status: "paid", paid_on: "2026-10-22", method: "cash", reference: null,
        note: "", amount: 2000, recorded_by: "Camilla Gadingan", recorded_at: "2026-12-18T02:00:00Z" } },
  ],
};

describe("Transport support", () => {
  it("puts the late payment first and records it as paid", async () => {
    routes.push([/transport-support\?city=manila$/, "GET", () => [200, OV]]);
    routes.push([/transport-support\/pay$/, "POST", () => [200, {}]]);
    render(<TransportSupport city="manila" onClose={() => {}} />);
    const late = await screen.findByTestId("ts-group-overdue");
    expect(within(late).getByText(/Ana Cruz/)).toBeTruthy();
    expect(within(late).getByText("2 days late")).toBeTruthy();
    expect(screen.getByTestId("ts-group-running").textContent).toContain("day 9 of 14");
    expect(screen.getByTestId("ts-group-paid").textContent).toContain("Paid ₱2,000 on 2026-10-22 by cash");

    fireEvent.click(within(late).getByText("Record payment"));
    fireEvent.change(within(late).getByLabelText("How it was paid"), { target: { value: "gcash" } });
    fireEvent.change(within(late).getByLabelText("Reference number"), { target: { value: "GC123" } });
    fireEvent.click(within(late).getByText(/Save — ₱2,000 paid/));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({ staff_name: "Ana Cruz", method: "gcash", reference: "GC123", paid_on: "2026-12-18" });
    expect(await screen.findByText("Recorded: Ana Cruz paid")).toBeTruthy();
  });

  it("shows the server's refusal", async () => {
    routes.push([/transport-support\?city=manila$/, "GET", () => [200, OV]]);
    routes.push([/transport-support\/not-applicable$/, "POST", () => [400, { detail: "Say why it does not apply (for example: office staff, rehire)" }]]);
    render(<TransportSupport city="manila" onClose={() => {}} />);
    const running = await screen.findByTestId("ts-group-running");
    fireEvent.click(within(running).getByText("Does not apply"));
    fireEvent.click(within(running).getByText("Save"));
    expect(await within(running).findByText(/Say why it does not apply/)).toBeTruthy();
  });

  it("payroll takes a month-1 breach off the chosen Meal Allowance payout", async () => {
    const paid = {
      staff_name: "Dee Santos", branch: "CUB", hire_date: "2026-11-03", first_day: "2026-11-03", status: "paid",
      attempts: [{ n: 1, start: "2026-11-03", end: "2026-11-16", due: "2026-11-18", state: "passed", reasons: [] }],
      record: { staff_name: "Dee Santos", status: "paid", paid_on: "2026-11-18", method: "cash", reference: null, note: "",
        amount: 2000, recorded_by: "Camilla Gadingan", recorded_at: "2026-12-18T02:00:00Z" },
      months: [
        { key: "month1", label: "Month 1", start: "2026-11-17", end: "2026-12-02", state: "breach",
          reasons: ["Unexcused absence 1 day (11-25)"] },
        { key: "month2", label: "Month 2", start: "2026-12-03", end: "2027-01-02", state: "running" },
      ],
    };
    routes.push([/transport-support\?city=manila$/, "GET", () => [200, {
      ...OV, people: [paid],
      payouts: [{ month: "2026-12", pay_date: "2026-12-20", label: "Meal Allowance paid Dec 20" },
                { month: "2027-01", pay_date: "2027-01-20", label: "Meal Allowance paid Jan 20" }],
      agreement: { id: 50, title: "New-Hire Transport Support Policy" } }]]);
    routes.push([/transport-support\/deduction$/, "POST", () => [200, {}]]);
    render(<TransportSupport city="manila" onClose={() => {}} />);
    const m1 = await screen.findByTestId("ts-month1");
    expect(m1.textContent).toContain("breach");
    expect(m1.textContent).toContain("11-25");
    expect(screen.queryByTestId("ts-no-agreement")).toBeNull();
    fireEvent.click(within(m1).getByText("Deduct ₱1,000"));
    fireEvent.change(within(m1).getByLabelText("Meal Allowance payout"), { target: { value: "2027-01" } });
    fireEvent.click(within(m1).getByText("Take from Meal Allowance"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    expect(calls.find((c) => c.method === "POST")!.body).toMatchObject(
      { staff_name: "Dee Santos", window: "month1", decision: "deduct", payout_month: "2027-01" });
  });

  it("says the agreement is missing", async () => {
    routes.push([/transport-support\?city=manila$/, "GET", () => [200, { ...OV, agreement: null }]]);
    render(<TransportSupport city="manila" onClose={() => {}} />);
    expect((await screen.findByTestId("ts-no-agreement")).textContent).toContain("not in Company Policies yet");
  });
});
