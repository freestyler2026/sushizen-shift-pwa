// The onboarding card says what is missing, and HR Today opens one person
// (yuejim, 2026-12-14): eight cards read "1 pending" -- all the same Property
// Deduction Authorization -- and HR Today's lines opened the whole list.
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
const HR = { staffName: "Peter Villafuerte", role: "HR_MANAGER", city: "manila", hasSession: true, accessToken: "t" };
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => HR,
  getAuthHeaders: () => ({}),
  refreshAuthFromApi: async () => HR,
}));
vi.mock("@/lib/api", () => ({ API_BASE: "" }));

import OnboardingPage from "@/app/admin/hr/onboarding/page";

const REC = {
  id: "o1", staff_name: "Joshua Angelo C. Dayrit", city: "manila", branch: "Taft", position: "L4 section cook",
  status: "in_progress", start_date: "2026-09-22", notes: "", total_items: 17, submitted_count: 16, verified_count: 16,
  legal_total: 3, legal_verified: 3, legal_outstanding: 0, days_since_start: 83, pending_count: 1,
  pending_items: ["Property Deduction Authorization (signed by employee)"], created_at: "2026-09-22T00:00:00Z",
};

function serve() {
  global.fetch = vi.fn((u: string | URL | Request) => {
    const url = String(u);
    const body = url.includes("/onboarding/followups") ? { followups: { o1: {
        staff_name: REC.staff_name, overdue: [], before_plan: ["Day 1", "Day 3"], due_today: [], next: null, done: 0, total: 6 } } }
      : url.includes("/api/admin/hr/onboarding?") ? { onboarding: [REC] }
      : url.includes("/api/admin/hr/onboarding/o1") ? { ...REC, items: [] }
      : {};
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));
  }) as unknown as typeof fetch;
}
afterEach(() => window.history.replaceState({}, "", "/"));

describe("Onboarding card", () => {
  it("names what is still missing and does not call a late plan overdue", async () => {
    serve();
    render(<OnboardingPage />);
    expect((await screen.findByTestId("pending-items", {}, { timeout: 5000 })).textContent)
      .toBe("Still missing: Property Deduction Authorization (signed by employee)");
    expect(screen.getByTestId("followup-before-plan-card").textContent)
      .toMatch(/2 check-ins already past when the plan was made — not counted as overdue/);
    expect(screen.queryByText(/Follow-up overdue/)).toBeNull();
  });

  it("opens the person HR Today linked to", async () => {
    window.history.replaceState({}, "", "/admin/hr/onboarding?open=o1&section=followup");
    serve();
    render(<OnboardingPage />);
    await waitFor(() => expect((global.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls
      .some((c) => String(c[0]).includes("/api/admin/hr/onboarding/o1"))).toBe(true), { timeout: 5000 });
  });
});
