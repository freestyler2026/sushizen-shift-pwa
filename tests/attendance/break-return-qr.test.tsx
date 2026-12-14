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

// The start, confirmed in person (Yusuke Uejima, 2026-12-09): somebody could
// sit down for a break and press Break In twenty minutes later.
describe("Break start QR", () => {
  const pressed = new Date(Date.now() - 2 * 60000).toISOString();
  const waiting = {
    on_break: true, approval_required: false, break_id: "b1", start_qr: true, start_pressed_at: pressed,
    start_token: "STK9", start_token_expires_at: new Date(Date.now() + 100000).toISOString(),
    start_confirmed_at: null, approvers: [{ staff_name: "Rica PIC", as: "primary" }],
  };

  it("shows a start QR above the old Break Out until the PIC scans it", async () => {
    mockFetch.mockImplementation(() => ok(waiting));
    authed = { staffName: "Mark Staff", city: "manila" };
    render(<BreakReturnPanel breakId="b1" busy={false} onRequest={vi.fn()} onClosed={vi.fn()}>{OLD}</BreakReturnPanel>);
    const img = (await screen.findByAltText("Break start QR code")) as HTMLImageElement;
    expect(atob(img.src.split(",")[1])).toBe(`${window.location.origin}/break-approve?s=STK9`);
    expect(screen.getByText(/confirm your break start/)).toBeTruthy();
    expect(screen.getByText("Break Out (Return to Work)")).toBeTruthy();
  });

  it("reloads the day when the start is confirmed and moved back", async () => {
    let confirmed = false;
    mockFetch.mockImplementation(() => ok(confirmed
      ? { ...waiting, start_token: null, start_confirmed_at: new Date().toISOString(), start_confirmed_by: "Rica PIC", start_earlier_min: 15 }
      : waiting));
    const onStart = vi.fn();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BreakReturnPanel breakId="b1" busy={false} onRequest={vi.fn()} onClosed={vi.fn()} onStartConfirmed={onStart}>{OLD}</BreakReturnPanel>);
    await screen.findByAltText("Break start QR code");
    confirmed = true;
    await act(async () => { vi.advanceTimersByTime(4500); });
    await waitFor(() => expect(onStart).toHaveBeenCalledWith("Rica PIC", 15));
    expect(await screen.findByText(/moved back 15 min/)).toBeTruthy();
    vi.useRealTimers();
  });

  it("lets the PIC confirm the press, or move the start back", async () => {
    search = new URLSearchParams("s=STK9");
    mockFetch.mockImplementation((url: string) => String(url).includes("/break-start/preview")
      ? ok({ staff_name: "Mark Staff", branch_code: "PAR", pressed_at: "2026-12-09T05:20:00Z", minutes_ago: 1,
             earliest_earlier_min: 20, can_confirm: true, why_not: null })
      : ok({ ok: true, staff_name: "Mark Staff", pressed_at: "2026-12-09T05:20:00Z", break_in_at: "2026-12-09T05:05:00Z",
             earlier_min: 15, confirmed_by: "Rica PIC" }));
    render(<BreakApprovePage />);
    expect(await screen.findByText("Mark Staff")).toBeTruthy();
    expect(screen.queryByText(/30 min earlier/)).toBeNull();          // past the last break / clock-in
    fireEvent.click(screen.getByText(/15 min earlier/));
    fireEvent.click(screen.getByText(/Confirm — break from/));
    expect(await screen.findByText(/break start is confirmed/)).toBeTruthy();
    const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/break-start/approve"))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ token: "STK9", earlier_min: 15 });
    expect(screen.getByText(/Moved back 15 min/)).toBeTruthy();
    expect(mockFetch.mock.calls.some((c) => String(c[0]).includes("/break-return/approve"))).toBe(false);
  });

  it("says why the staff member cannot confirm their own start", async () => {
    search = new URLSearchParams("s=STK9");
    mockFetch.mockImplementation(() => ok({ staff_name: "Rica PIC", branch_code: "PAR", pressed_at: "2026-12-09T05:20:00Z",
      minutes_ago: 0, earliest_earlier_min: 60, can_confirm: false,
      why_not: "You cannot confirm your own break start — ask the other person in charge." }));
    render(<BreakApprovePage />);
    expect(await screen.findByText(/cannot confirm your own break start/)).toBeTruthy();
    expect(screen.queryByText("Confirm the start")).toBeNull();
  });

  // Yusuke Uejima, 2026-12-11: a QR sent by chat could be confirmed from
  // anywhere. The page sends where the phone is; the server refuses outside.
  it("sends the phone's location with the confirmation", async () => {
    search = new URLSearchParams("t=TOK123");
    const geo = { getCurrentPosition: vi.fn((ok: PositionCallback) =>
      ok({ coords: { latitude: 14.6114, longitude: 121.0517 } } as GeolocationPosition)) };
    Object.defineProperty(navigator, "geolocation", { value: geo, configurable: true });
    mockFetch.mockImplementation(() => ok({ detail: "You are 2200 m from CUB. A return is confirmed in person, at the store (within 150 m)." }, 403));
    render(<BreakApprovePage />);
    expect(await screen.findByText(/2200 m from CUB/)).toBeTruthy();
    const call = mockFetch.mock.calls.find((c) => String(c[0]).includes("/break-return/approve"))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ token: "TOK123", lat: 14.6114, lng: 121.0517 });
    Object.defineProperty(navigator, "geolocation", { value: undefined, configurable: true });
  });
});

// yuejim, 2026-12-14: Daisy's start QR changed every second and no PIC could
// scan it. Her phone's clock ran ahead of the server, so a code fresh for two
// minutes looked already expired and was replaced on every tick.
describe("A phone whose clock runs ahead", () => {
  const renewals = () => mockFetch.mock.calls.filter((c) => String(c[0]).endsWith("/break-start/token")).length;
  function fastPhone(serverNow: boolean) {
    const server = Date.now() - 3 * 60000;          // the phone is three minutes ahead
    let n = 0;
    mockFetch.mockImplementation((url: string) => {
      if (String(url).endsWith("/break-start/token")) n += 1;
      return ok({
        on_break: true, approval_required: false, break_id: "b1", start_qr: true,
        start_pressed_at: new Date(server - 60000).toISOString(),
        start_token: `STK${n}`, start_token_expires_at: new Date(server + 120000).toISOString(),
        start_confirmed_at: null, approvers: [],
        ...(serverNow ? { server_now: new Date(server).toISOString() } : {}),
      });
    });
    authed = { staffName: "Daisy Staff", city: "manila" };
    render(<BreakReturnPanel breakId="b1" busy={false} onRequest={vi.fn()} onClosed={vi.fn()}>{OLD}</BreakReturnPanel>);
  }

  it("keeps the same code: the expiry is measured on the server's clock", async () => {
    fastPhone(true);
    const img = (await screen.findByAltText("Break start QR code")) as HTMLImageElement;
    const first = img.src;
    await act(() => new Promise((r) => setTimeout(r, 2600)));
    expect(renewals()).toBe(0);
    expect((screen.getByAltText("Break start QR code") as HTMLImageElement).src).toBe(first);
    expect(screen.getByText(/Break In pressed at/).textContent).not.toMatch(/not confirmed for/);
  });

  it("asks for a new code at most once in 30 seconds even without the server's clock", async () => {
    fastPhone(false);
    await screen.findByAltText("Break start QR code");
    await act(() => new Promise((r) => setTimeout(r, 2600)));
    expect(renewals()).toBeLessThanOrEqual(1);
  });
});
