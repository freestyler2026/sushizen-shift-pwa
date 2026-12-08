// tests/attendance/break-return-qr.test.tsx
//
// Over Break control (Yusuke Uejima, owner 2026-12-08): at a branch that has
// it switched on, the return from a break is confirmed by the person in
// charge scanning the staff member's QR.
import React from "react";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("qrcode", () => ({ default: { toDataURL: vi.fn(async (url: string) => `data:image/png;base64,${btoa(url)}`) } }));

const replace = vi.fn();
const router = { replace, push: vi.fn() };
let search = new URLSearchParams("t=TOK123");
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => search }));

let authed: Record<string, unknown> | null = { staffName: "Rica PIC", role: "STAFF", city: "manila" };
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => authed,
  getAuthHeaders: () => ({}),
}));

import BreakReturnPanel from "@/components/BreakReturnPanel";
import BreakApprovePage from "@/app/break-approve/page";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(b) } as Response);

const OLD = <button>Break Out (Return to Work)</button>;

beforeEach(() => {
  mockFetch.mockReset();
  replace.mockReset();
  authed = { staffName: "Rica PIC", role: "STAFF", city: "manila" };
  search = new URLSearchParams("t=TOK123");
});

describe("Return panel on the staff phone", () => {
  it("keeps the old Break Out where QR return is off", async () => {
    mockFetch.mockImplementation(() => ok({ on_break: true, approval_required: false, break_id: "b1" }));
    render(<BreakReturnPanel breakId="b1" busy={false} onRequest={vi.fn()} onClosed={vi.fn()}>{OLD}</BreakReturnPanel>);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(screen.getByText("Break Out (Return to Work)")).toBeTruthy();
  });

  it("asks for the person in charge instead, and says the location is recorded", async () => {
    mockFetch.mockImplementation(() => ok({ on_break: true, approval_required: true, break_id: "b1", approvers: [] }));
    const onRequest = vi.fn();
    render(<BreakReturnPanel breakId="b1" busy={false} onRequest={onRequest} onClosed={vi.fn()}>{OLD}</BreakReturnPanel>);
    fireEvent.click(await screen.findByText(/Request Return — show QR to your PIC/));
    expect(onRequest).toHaveBeenCalled();
    expect(screen.queryByText("Break Out (Return to Work)")).toBeNull();
    expect(screen.getByText(/Where you press this is recorded/)).toBeTruthy();
  });

  it("shows the QR for the approval page, and who can confirm", async () => {
    const req = new Date(Date.now() - 2 * 60000).toISOString();
    mockFetch.mockImplementation(() => ok({
      on_break: true, approval_required: true, break_id: "b1", return_requested_at: req,
      token: "TOK123", token_expires_at: new Date(Date.now() + 100000).toISOString(), grace_min: 10,
      approvers: [{ staff_name: "Rica PIC", as: "primary" }, { staff_name: "Joel Cruz", as: "on shift" }],
    }));
    authed = { staffName: "Mark Staff", city: "manila" };
    render(<BreakReturnPanel breakId="b1" requestedAt={req} busy={false} onRequest={vi.fn()} onClosed={vi.fn()}>{OLD}</BreakReturnPanel>);
    const img = (await screen.findByAltText("Return QR code")) as HTMLImageElement;
    expect(atob(img.src.split(",")[1])).toBe(`${window.location.origin}/break-approve?t=TOK123`);
    expect(screen.getByText(/Can confirm now: Rica PIC, Joel Cruz/)).toBeTruthy();
    expect(screen.getByText(/confirmed within 8 min, your break ends at/)).toBeTruthy();
  });

  it("closes itself when the PIC has confirmed", async () => {
    const req = new Date(Date.now() - 60000).toISOString();
    let confirmed = false;
    mockFetch.mockImplementation(() => ok(confirmed
      ? { on_break: false, approval_required: true, break_id: "b1", break_out_at: req, approved_by: "Rica PIC" }
      : { on_break: true, approval_required: true, break_id: "b1", return_requested_at: req, token: "T",
          token_expires_at: new Date(Date.now() + 100000).toISOString(), approvers: [] }));
    const onClosed = vi.fn();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BreakReturnPanel breakId="b1" requestedAt={req} busy={false} onRequest={vi.fn()} onClosed={onClosed}>{OLD}</BreakReturnPanel>);
    await screen.findByAltText("Return QR code");
    confirmed = true;
    await act(async () => { vi.advanceTimersByTime(4500); });
    await waitFor(() => expect(onClosed).toHaveBeenCalledWith("Rica PIC"));
    vi.useRealTimers();
  });
});

describe("The page the PIC lands on after scanning", () => {
  it("confirms straight away and says when the break ended", async () => {
    mockFetch.mockImplementation(() => ok({
      ok: true, staff_name: "Mark Staff", branch_code: "PAR", break_in_at: "2026-12-08T05:00:00Z",
      break_out_at: "2026-12-08T05:58:00Z", minutes: 58, basis: "request", approved_by: "Rica PIC", grace_min: 10,
    }));
    render(<BreakApprovePage />);
    expect(await screen.findByText("Mark Staff is back")).toBeTruthy();
    const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/break-return/approve"))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ token: "TOK123" });
    expect(screen.getByText(/so the break ends when they asked/)).toBeTruthy();
  });

  it("says why it was refused", async () => {
    mockFetch.mockImplementation(() => ok({ detail: "You cannot confirm your own return — ask the other person in charge." }, 403));
    render(<BreakApprovePage />);
    expect(await screen.findByText(/cannot confirm your own return/)).toBeTruthy();
  });

  it("sends a signed-out phone to the login, and back here after", async () => {
    authed = null;
    render(<BreakApprovePage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/break-approve?t=TOK123")}`));
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
