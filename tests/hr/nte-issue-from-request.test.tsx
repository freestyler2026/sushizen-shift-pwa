// One report, one notice (yuejim, 2026-12-14). Pending's "Issue NTE" sent the
// report's own words as the notice at once, so HR wrote the real one under
// Issue Notice and the employee received two. The button -- and the monitor's
// link -- now open Issue Notice with the request in it, and issuing there closes
// the request.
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

const REQ = {
  id: "r1", city: "manila", staff_name: "Wallen Galasinao", status: "APPROVED", case_type: "NTE",
  reason: "He was sleeping at the corner of the kitchen during the operation hours",
  violation_code: "", requested_by: "Yusuke Uejima", request_date: "2026-12-14",
  reviewed_by: "Yusuke Uejima", assigned_to: "Peter Villafuerte", issue_due: "2026-12-17",
};

beforeEach(() => {
  localStorage.clear();
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string) => {
    const u = String(url);
    if (u.includes("/triage-config")) return ok({ can_decide: false });
    if (u.endsWith("/api/admin/cases/data")) return ok({ ntes: [], templates: [], requests: [REQ] });
    if (u.endsWith("/api/admin/cases/board")) return ok({ ranking: [], templates: [] });
    if (u.includes("/staff_master/names")) return ok({ names: ["Wallen Galasinao"] });
    if (u.endsWith("/requests/r1/issue")) return ok({ ok: true, nte: { id: "n1" } });
    return ok({});
  });
});
afterEach(() => window.history.replaceState({}, "", "/"));

describe("Issuing an approved request", () => {
  it("opens Issue Notice with the report beside an empty box, and issues it as that request", async () => {
    window.history.replaceState({}, "", "/admin/employee-cases?tab=issue&request=r1");
    render(<EmployeeCasesPage />);
    const banner = await screen.findByTestId("issue-for-request", {}, { timeout: 5000 });
    expect(banner.textContent).toMatch(/Writing the notice for the report on Wallen Galasinao by Yusuke Uejima/);
    // Assigned HR, not one of the three deciders: still allowed to issue this one.
    expect(screen.queryByText(/Only Yusuke, Peter or the owner can issue a notice directly/)).toBeNull();
    // yuejim, 2026-12-18: the report is shown beside the box, not put in it --
    // with it in the box, pressing Issue sent the report out as the notice.
    expect(screen.getByTestId("issue-report-text").textContent).toContain(REQ.reason);
    const box = screen.getByPlaceholderText(/The notice to the employee/) as HTMLTextAreaElement;
    expect(box.value).toBe("");
    let btns = screen.getAllByRole("button", { name: "Issue Notice" });
    fireEvent.change(box, { target: { value: `  ${REQ.reason}\n` } });
    expect(screen.getByTestId("issue-is-report")).toBeTruthy();
    btns = screen.getAllByRole("button", { name: "Issue Notice" });
    expect((btns[btns.length - 1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(box, { target: { value: "NOTICE TO EXPLAIN\nTO: Wallen Galasinao" } });
    expect(screen.queryByTestId("issue-is-report")).toBeNull();
    btns = screen.getAllByRole("button", { name: "Issue Notice" });
    fireEvent.click(btns[btns.length - 1]);  // the tab has the same name
    await waitFor(() => {
      const call = mockFetch.mock.calls.find((c) => String(c[0]).endsWith("/requests/r1/issue"));
      expect(call).toBeTruthy();
      expect(JSON.parse(String((call![1] as RequestInit).body))).toMatchObject({
        reason: "NOTICE TO EXPLAIN\nTO: Wallen Galasinao", case_type: "NTE" });
    });
    // and not as a second, direct notice
    expect(mockFetch.mock.calls.some((c) => String(c[0]).endsWith("/api/admin/cases/create"))).toBe(false);
  });

  it("Pending's button opens the form instead of issuing at once", async () => {
    window.history.replaceState({}, "", "/admin/employee-cases?tab=pending");
    render(<EmployeeCasesPage />);
    fireEvent.click(await screen.findByText("Write and issue the notice", {}, { timeout: 5000 }));
    expect(await screen.findByTestId("issue-for-request", {}, { timeout: 5000 })).toBeTruthy();
    expect(mockFetch.mock.calls.some((c) => String(c[0]).endsWith("/issue"))).toBe(false);
  });
});
