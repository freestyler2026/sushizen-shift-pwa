// yuejim, 2026-12-18: the store person watching an improvement period sees it
// in My NTE, writes what they see, and records how it went.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/SignaturePad", () => ({ default: () => null }));
const RONIDEL = { staffName: "Ronidel S. Sanciangco", role: "STAFF", city: "manila", hasSession: true };
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => RONIDEL,
  getAuthHeaders: () => ({}),
  refreshAuthFromApi: async () => RONIDEL,
}));

import MyNtePage from "@/app/store/my-nte/page";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(b) } as Response);

const CASE = {
  id: "n2", staff_name: "Ana Cruz", issued_date: "2026-12-01", notice: "Late 3 times",
  outcome: "Written warning", detail: "", status: "MONITORING", from: "2026-12-18", until: "2026-12-25",
  round: 1, responsible: "Ronidel S. Sanciangco", hr_responsible: "Camilla Gadingan",
  targets: "On time every shift", review: null, returned_note: "",
  attendance: { from: "2026-12-18", to: "2026-12-18", synced_through: "2026-12-17", worked: 1,
                late: [{ date: "2026-12-18", minutes: 12 }], absent: [] },
  notes: [],
};

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string) => {
    const u = String(url);
    if (u.endsWith("/api/store/conduct/improvement")) return ok({ cases: [CASE] });
    if (u.includes("/my-notices")) return ok({ notices: [], notifications: [], unread_count: 0 });
    if (u.includes("/my-cases")) return ok({ cases: [] });
    return ok({ ok: true });
  });
});

describe("My NTE — improvement periods I watch", () => {
  it("shows the period with the attendance, takes a note and a review", async () => {
    render(<MyNtePage />);
    const card = await screen.findByTestId("watching-card", {}, { timeout: 5000 });
    expect(card.textContent).toContain("Ana Cruz");
    expect(card.textContent).toContain("On time every shift");
    expect(card.textContent).toContain("late 1× (2026-12-18 12m)");
    fireEvent.change(screen.getByPlaceholderText(/What you saw/), { target: { value: "On time all week" } });
    fireEvent.click(screen.getByText("Add note"));
    await waitFor(() => expect(mockFetch.mock.calls.some((c) =>
      String(c[0]).endsWith("/improvement/n2/note"))).toBe(true));
    fireEvent.click(screen.getByLabelText("Partly improved — extend the period"));
    const save = screen.getByText("Save review") as HTMLButtonElement;
    expect(save.disabled).toBe(true);        // what is still not right is required
    fireEvent.change(screen.getByPlaceholderText(/still not right/), { target: { value: "late once" } });
    fireEvent.click(save);
    await waitFor(() => {
      const call = mockFetch.mock.calls.find((c) => String(c[0]).endsWith("/improvement/n2/review"));
      expect(JSON.parse(String((call![1] as RequestInit).body))).toEqual({ result: "PARTIAL", note: "late once" });
    });
  });

  it("shows nothing for someone who watches no period", async () => {
    mockFetch.mockImplementation((url: string) => {
      const u = String(url);
      if (u.endsWith("/api/store/conduct/improvement")) return ok({ cases: [] });
      if (u.includes("/my-notices")) return ok({ notices: [], notifications: [], unread_count: 0 });
      return ok({ cases: [] });
    });
    render(<MyNtePage />);
    await screen.findByText("My Notices");
    await waitFor(() => expect(mockFetch.mock.calls.some((c) => String(c[0]).endsWith("/improvement"))).toBe(true));
    expect(screen.queryByTestId("watching-section")).toBeNull();
  });
});
