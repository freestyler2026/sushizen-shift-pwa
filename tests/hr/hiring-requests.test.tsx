// tests/hr/hiring-requests.test.tsx — HQ and Manila Management ask for a hire,
// HQ approves, HR recruits (owner, 2026-12-11).
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => ({ staffName: "Yusuke Uejima", role: "HQ", city: "manila" }),
  getAuthHeaders: () => ({}),
}));
vi.mock("@/components/StaffNamePicker", () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) =>
    <input aria-label="Who left" value={value} onChange={(e) => onChange(e.target.value)} />,
}));

import HiringRequests from "@/components/hr/HiringRequests";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(b) } as Response);

const base = { reason: "replacement", reason_label: "Replacement (someone left)", resigned_staff_name: "Ana Cruz",
  priority: "normal", days_to_target: 10, requested_by_role: "MANILA_MANAGEMENT", via_request: true,
  approved_by: null, approved_at: null, approval_note: null, notes: "Lunch shift", created_at: "2026-12-11T03:00:00Z",
  candidates: 0, interviewed: 0, at_offer: 0, hired: 0, remaining: 2, target_start_date: "2026-12-30" };
const LIST = (canApprove: boolean, canRequest = true) => ({
  ok: true, can_request: canRequest, can_approve: canApprove, can_close: canApprove, me: "Hidenobu Yuzawa",
  branches: ["Paranaque", "Cubao"], reasons: { replacement: "Replacement (someone left)", new_hire: "Additional headcount" },
  requests: [
    { ...base, id: "p1", branch: "Cubao", position: "Kitchen staff", openings: 2, status: "pending_approval",
      status_label: "Waiting for HQ approval", requested_by: "Hidenobu Yuzawa" },
    { ...base, id: "o1", branch: "Paranaque", position: "Service crew", openings: 1, status: "open",
      status_label: "HR is recruiting", requested_by: "Yusuke Uejima", candidates: 4, interviewed: 2, at_offer: 1, hired: 0 },
  ],
});
let canApprove = true;
const calls: { url: string; method: string; body: any }[] = [];

beforeEach(() => {
  calls.length = 0; canApprove = true; mockFetch.mockReset();
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method || "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === "GET") return ok(LIST(canApprove));
    if (String(url).endsWith("/hiring-requests")) return ok({ ok: true, id: "n1", status: "pending_approval" });
    return ok({ ok: true, status: "open" });
  });
});

describe("Hiring requests", () => {
  it("shows what waits for HQ and what HR is working on, with progress", async () => {
    const onPending = vi.fn();
    render(<HiringRequests onPending={onPending} />);
    const p = await screen.findByTestId("hire-req-p1");
    expect(within(p).getByText("Waiting for HQ approval")).toBeTruthy();
    const o = screen.getByTestId("hire-req-o1");
    expect(within(o).getByText("4 candidates")).toBeTruthy();
    expect(within(o).getByText("0 of 1 hired")).toBeTruthy();
    expect(onPending).toHaveBeenCalledWith(1);
  });

  it("lets HQ approve, and asks why before declining", async () => {
    render(<HiringRequests />);
    fireEvent.click(await screen.findByText("Approve — send to HR"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/p1/approve"))).toBe(true));
    fireEvent.click(screen.getByText("Decline…"));
    const dialog = screen.getByRole("dialog", { name: "Decline request" });
    expect((within(dialog).getByText("Decline") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Cover from Taft" } });
    fireEvent.click(within(dialog).getByText("Decline"));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/p1/reject"))?.body).toEqual({ note: "Cover from Taft" }));
  });

  it("management sends a request for HQ approval; the requester can withdraw it", async () => {
    canApprove = false;
    render(<HiringRequests />);
    expect(await screen.findByText("Withdraw this request")).toBeTruthy();
    expect(screen.queryByText("Approve — send to HR")).toBeNull();
    fireEvent.click(screen.getByText("Request a hire"));
    const d = screen.getByRole("dialog", { name: "Request a hire" });
    expect(within(d).getByText(/waits for HQ approval/)).toBeTruthy();
    fireEvent.change(within(d).getByLabelText("Branch"), { target: { value: "Cubao" } });
    fireEvent.change(within(d).getByLabelText("Position"), { target: { value: "Kitchen staff" } });
    fireEvent.change(within(d).getByLabelText("Who left"), { target: { value: "Ana Cruz" } });
    fireEvent.change(within(d).getByLabelText("Needed by"), { target: { value: "2026-12-30" } });
    fireEvent.click(within(d).getByText("Send for HQ approval"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/hiring-requests"))).toBe(true));
    expect(calls.find((c) => c.url.endsWith("/hiring-requests") && c.method === "POST")!.body)
      .toMatchObject({ branch: "Cubao", position: "Kitchen staff", resigned_staff_name: "Ana Cruz", openings: 1 });
    expect(await screen.findByText(/waiting for HQ approval/)).toBeTruthy();
  });
});

describe("Closing an open request (yuejim, 2026-12-14)", () => {
  it("HR closes it as no longer needed, saying why", async () => {
    render(<HiringRequests />);
    fireEvent.click(await screen.findByTestId("close-req-o1"));
    const dlg = screen.getByRole("dialog", { name: "Close request" });
    fireEvent.click(within(dlg).getByLabelText("No longer needed"));
    const btn = within(dlg).getByText("Close request") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);                         // the requester needs a reason
    fireEvent.change(within(dlg).getByLabelText("Close note"), { target: { value: "Branch plan changed" } });
    fireEvent.click(btn);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/hiring-requests/o1/close"))?.body)
      .toEqual({ reason: "not_needed", note: "Branch plan changed" }));
  });

  it("is not offered to someone who cannot close", async () => {
    canApprove = false;
    render(<HiringRequests />);
    await screen.findByTestId("hire-req-o1");
    expect(screen.queryByTestId("close-req-o1")).toBeNull();
  });
});
