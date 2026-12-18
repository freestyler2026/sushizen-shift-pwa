// yuejim, 2026-12-18: after the answer, a notice should not just be "closed" --
// HR and the store watch whether it improves. Case History says where a case
// is, the button decides the outcome (with an improvement period and two
// people watching it), a notice not yet received can be corrected, and the
// three who decide see what waits for them before the request form.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
const PETER = { staffName: "Peter Villafuerte", role: "HR_MANAGER", city: "manila", hasSession: true };
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => PETER,
  getAuthHeaders: () => ({}),
  refreshAuthFromApi: async () => PETER,
  hasPermission: () => true,
}));

import EmployeeCasesPage from "@/app/admin/employee-cases/page";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(b) } as Response);

const base = {
  city: "manila", issued_by: "Peter Villafuerte", resolved_by: "", resolution_note: "",
  suspension_triggered: false, case_type: "NTE", approved_by: "Yusuke Uejima", created_at: "2026-12-14",
  resolved_at: null, explanation_text: null, explanation_submitted_at: null, acknowledged_at: null,
};
const NTES = [
  { ...base, id: "n1", staff_name: "Wallen Galasinao", issued_date: "2026-12-12", status: "ACTIVE",
    reason: "He was sleeping at the corner of the kitchen" },
  { ...base, id: "n2", staff_name: "Ana Cruz", issued_date: "2026-12-01", status: "RESOLVED",
    reason: "Late 3 times", explanation_text: "Traffic", explanation_submitted_at: "2026-12-03",
    acknowledged_at: "2026-12-02", decision_status: "APPROVED", decision_outcome: "WRITTEN_WARNING",
    monitor_status: "MONITORING", monitor_until: "2026-12-25",
    monitor_responsible: "Ronidel S. Sanciangco", monitor_hr_responsible: "Camilla Gadingan" },
];
const OUTCOMES = [
  { key: "NO_ACTION", label: "No action — the explanation is accepted", hint: "", level: "HR_MANAGER",
    note_required: false, monitor: "optional" },
  { key: "WRITTEN_WARNING", label: "Written warning", hint: "", level: "HR_MANAGER",
    note_required: false, monitor: "required" },
];

function setup(canDecide = true) {
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string) => {
    const u = String(url);
    if (u.includes("/triage-config")) return ok({ can_decide: canDecide });
    if (u.endsWith("/api/admin/cases/data")) return ok({ ntes: NTES, templates: [], requests: [
      { id: "r9", city: "manila", staff_name: "Mona Medrano", status: "PENDING", case_type: "NTE",
        reason: "Rude to a guest", violation_code: "", requested_by: "Cyrine Fernandez",
        request_date: "2026-12-18" }] });
    if (u.endsWith("/api/admin/cases/board")) return ok({ ranking: [], templates: [] });
    if (u.includes("/staff_master/names")) return ok({ names: ["Camilla Gadingan", "Peter Villafuerte", "Ronidel S. Sanciangco"] });
    if (u.includes("/close-outcomes")) return ok({ outcomes: OUTCOMES });
    return ok({ ok: true });
  });
}

beforeEach(() => { localStorage.clear(); setup(); });
afterEach(() => window.history.replaceState({}, "", "/"));

describe("Case History after the answer", () => {
  it("shows the improvement period and who watches it", async () => {
    window.history.replaceState({}, "", "/admin/employee-cases?tab=history");
    render(<EmployeeCasesPage />);
    // "In improvement period" is its own filter; Active hides it
    expect(await screen.findByText("Decide outcome", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText("Close")).toBeNull();
    expect(screen.queryByTestId("history-improving")).toBeNull();
    fireEvent.click(screen.getByText("Active — waiting for the answer or the decision"));
    fireEvent.click(await screen.findByText("In improvement period"));
    const row = await screen.findByTestId("history-improving");
    expect(row.textContent).toContain("Improvement period until 2026-12-25");
    expect(row.textContent).toContain("Ronidel S. Sanciangco · Camilla Gadingan");
    expect(screen.queryByText("Wallen Galasinao")).toBeNull();
  });

  it("corrects a notice the employee has not received yet", async () => {
    window.history.replaceState({}, "", "/admin/employee-cases?tab=history");
    render(<EmployeeCasesPage />);
    fireEvent.click(await screen.findByText("Edit text", {}, { timeout: 5000 }));
    const box = screen.getByDisplayValue("He was sleeping at the corner of the kitchen");
    fireEvent.change(box, { target: { value: "NOTICE TO EXPLAIN\nTO: Wallen Galasinao" } });
    fireEvent.click(screen.getByText("Save the notice"));
    await waitFor(() => {
      const call = mockFetch.mock.calls.find((c) => String(c[0]).endsWith("/staff-records/n1/text"));
      expect(call).toBeTruthy();
      expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ text: "NOTICE TO EXPLAIN\nTO: Wallen Galasinao" });
    });
  });

  it("an accepted answer can still get an improvement period with two watchers", async () => {
    window.history.replaceState({}, "", "/admin/employee-cases?tab=history");
    render(<EmployeeCasesPage />);
    fireEvent.click(await screen.findByText("Decide outcome", {}, { timeout: 5000 }));
    fireEvent.click(await screen.findByText("No action — the explanation is accepted"));
    // off by default for an accepted answer
    const watch = screen.getByLabelText(/Watch whether it improves/) as HTMLInputElement;
    expect(watch.checked).toBe(false);
    fireEvent.click(watch);
    expect(screen.getByText("Store: who watches it and reviews it at the end *")).toBeTruthy();
    expect(screen.getByText("HR: who watches it with them *")).toBeTruthy();
    const save = screen.getByText("Save decision") as HTMLButtonElement;
    expect(save.disabled).toBe(true);       // the store watcher and the targets are missing
  });
});

describe("NTE Request for the three who decide", () => {
  it("puts what waits for a decision before the request form, which folds away", async () => {
    window.history.replaceState({}, "", "/admin/employee-cases?tab=request");
    render(<EmployeeCasesPage />);
    const waiting = await screen.findByText(/Waiting for a decision — Pending Requests/, {}, { timeout: 5000 });
    const form = screen.getByTestId("request-form");
    expect(form.className).toContain("order-last");
    expect(screen.queryByText("Submit Request")).toBeNull();          // folded
    fireEvent.click(screen.getByRole("button", { name: /Submit NTE Request/ }));
    expect(screen.getByText("Submit Request")).toBeTruthy();
    expect(waiting).toBeTruthy();
  });
});
