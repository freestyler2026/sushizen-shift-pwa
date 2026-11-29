// tests/request/request-page.test.tsx
import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { chooseValue, expectSelectShowing } from "#tests/select-dark";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { routerMock } from "../setup";

// ── Mocks ─────────────────────────────────────────────────────────────────────

// DatePicker → simple input to avoid portal/DOM complexity
vi.mock("@/components/DatePicker", () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <input data-testid="date-picker" value={value} onChange={e => onChange(e.target.value)} />
  ),
}));

// Lucide icons → plain spans
vi.mock("lucide-react", async () => {
  const Icon = ({ "data-testid": tid }: { "data-testid"?: string }) =>
    <span data-testid={tid ?? "icon"} />;
  return (await import("#tests/lucide-mock")).lucideMock({
    AlertCircle: Icon, Bell: Icon, BellRing: Icon, CalendarDays: Icon,
    CheckCircle2: Icon, ClipboardList: Icon, Clock: Icon, FileText: Icon,
    Loader2: Icon, RefreshCw: Icon, Send: Icon, XCircle: Icon,
  });
});

// Auth mock
let mockAuth: Record<string, unknown> | null = null;

vi.mock("@/lib/auth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...real,
    getAuth: () => mockAuth,
    refreshAuthFromApi: vi.fn().mockResolvedValue(null),
  };
});

// Fetch mock
const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;

// ── Helpers ───────────────────────────────────────────────────────────────────

function staffAuth(overrides: Record<string, unknown> = {}) {
  return {
    staffName: "Test Staff",
    city: "manila",
    role: "STAFF",
    accessToken: "tok-staff",
    permissions: [],
    ...overrides,
  };
}

function adminAuth(overrides: Record<string, unknown> = {}) {
  return {
    staffName: "Test Admin",
    city: "manila",
    role: "ADMIN",
    accessToken: "tok-admin",
    permissions: ["*"],
    ...overrides,
  };
}

function okJson(data: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(JSON.stringify(data)),
  } as Response);
}

function errorResponse(status: number, text = "Server error") {
  return Promise.resolve({
    ok: false,
    status,
    json: () => Promise.reject(new Error(text)),
    text: () => Promise.resolve(text),
  } as Response);
}

async function renderPage() {
  const { default: RequestPage } = await import("@/app/request/page");
  const utils = render(<RequestPage />);
  return utils;
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("/request page — auth guard", () => {
  it("redirects to /login when no auth", async () => {
    mockAuth = null;
    await renderPage();
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith("/login?next=%2Frequest")
    );
  });

  it("redirects when accessToken is missing", async () => {
    mockAuth = { staffName: "Alice", city: "manila", role: "STAFF" };
    await renderPage();
    await waitFor(() =>
      expect(routerMock.replace).toHaveBeenCalledWith("/login?next=%2Frequest")
    );
  });

  it("does NOT redirect when fully authenticated", async () => {
    mockAuth = staffAuth();
    // fetch for staff names + leave balances
    mockFetch.mockResolvedValue(okJson({ names: [] }));
    await renderPage();
    await waitFor(() =>
      expect(routerMock.replace).not.toHaveBeenCalled()
    );
  });
});

describe("/request page — page structure", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    mockFetch.mockResolvedValue(okJson({ names: [], balances: [] }));
  });

  it("renders page heading", async () => {
    await renderPage();
    expect(screen.getByText("Request")).toBeInTheDocument();
  });

  it("renders subtitle text", async () => {
    await renderPage();
    expect(screen.getByText(/Submit shift changes/i)).toBeInTheDocument();
  });

  it("renders Form tab", async () => {
    await renderPage();
    expect(screen.getByText("Form")).toBeInTheDocument();
  });

  it("renders My History tab", async () => {
    await renderPage();
    expect(screen.getByText("My History")).toBeInTheDocument();
  });

  it("does NOT show Inbox tab for STAFF role", async () => {
    await renderPage();
    expect(screen.queryByText("Inbox")).not.toBeInTheDocument();
  });

  it("shows Inbox tab for ADMIN role", async () => {
    mockAuth = adminAuth();
    mockFetch.mockResolvedValue(okJson({ items: [] }));
    await renderPage();
    expect(screen.getByText("Inbox")).toBeInTheDocument();
  });

  it("shows Inbox tab for HQ role", async () => {
    mockAuth = staffAuth({ role: "HQ" });
    mockFetch.mockResolvedValue(okJson({ items: [] }));
    await renderPage();
    expect(screen.getByText("Inbox")).toBeInTheDocument();
  });

  it("shows Inbox tab for MANAGER role", async () => {
    mockAuth = staffAuth({ role: "MANAGER" });
    mockFetch.mockResolvedValue(okJson({ items: [] }));
    await renderPage();
    expect(screen.getByText("Inbox")).toBeInTheDocument();
  });

  it("shows 'Self submit' badge for STAFF", async () => {
    await renderPage();
    expect(screen.getByText("Self submit")).toBeInTheDocument();
  });

  it("shows 'Manager mode' badge for ADMIN", async () => {
    mockAuth = adminAuth();
    mockFetch.mockResolvedValue(okJson({ names: [], balances: [] }));
    await renderPage();
    expect(screen.getByText("Manager mode")).toBeInTheDocument();
  });
});

describe("/request page — form fields", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    mockFetch.mockResolvedValue(okJson({ names: [], balances: [] }));
  });

  it("renders City and Branch selects", async () => {
    await renderPage();
    expect(expectSelectShowing("Manila")).toBeTruthy();
    // default manila branch is PAR
    expect(expectSelectShowing("Paranaque")).toBeTruthy();
  });

  it("renders Request type select with default Time Change", async () => {
    await renderPage();
    expect(expectSelectShowing("Time Change")).toBeTruthy();
  });

  it("renders Reason textarea", async () => {
    await renderPage();
    expect(screen.getByPlaceholderText(/At least 5 characters/i)).toBeInTheDocument();
  });

  it("renders Submit button", async () => {
    await renderPage();
    expect(screen.getByText("Submit Request")).toBeInTheDocument();
  });

  it("renders Clear button", async () => {
    await renderPage();
    expect(screen.getByText("Clear")).toBeInTheDocument();
  });

  it("shows time change From/To fields when request type is time_change", async () => {
    await renderPage();
    expect(screen.getByPlaceholderText("e.g. 9-16")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("e.g. 10-18")).toBeInTheDocument();
  });

  it("shows leave sub-type and days when type is paid_leave", async () => {
    await renderPage();
    chooseValue("Time Change", "paid_leave");
    await waitFor(() =>
      expect(expectSelectShowing("Annual Leave")).toBeTruthy()
    );
    expect(screen.getByDisplayValue("1")).toBeInTheDocument();
  });

  it("shows OT hours field when type is overtime_request", async () => {
    await renderPage();
    chooseValue("Time Change", "overtime_request");
    await waitFor(() =>
      expect(screen.getByPlaceholderText("e.g. 2.5")).toBeInTheDocument()
    );
  });

  it("shows swap fields when type is swap", async () => {
    await renderPage();
    chooseValue("Time Change", "swap");
    await waitFor(() =>
      expect(screen.getByText("My new time")).toBeInTheDocument()
    );
    expect(screen.getByText("Their new time")).toBeInTheDocument();
  });

  it("hides medical document section for overtime_request", async () => {
    await renderPage();
    // medical doc present for time_change
    expect(screen.getByText("I have a medical document")).toBeInTheDocument();
    // switch to overtime
    chooseValue("Time Change", "overtime_request");
    await waitFor(() =>
      expect(screen.queryByText("I have a medical document")).not.toBeInTheDocument()
    );
  });

  it("city change updates branch options", async () => {
    await renderPage();
    chooseValue("Manila", "dubai");
    await waitFor(() =>
      expect(expectSelectShowing("Business Bay")).toBeTruthy()
    );
  });

  it("shows staff name field pre-filled with auth name", async () => {
    await renderPage();
    expect(screen.getByDisplayValue("Test Staff")).toBeInTheDocument();
  });
});

describe("/request page — form validation", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    mockFetch.mockResolvedValue(okJson({ names: [], balances: [] }));
  });

  it("shows error when reason is empty", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText(/Reason must be at least 5 characters/i)).toBeInTheDocument()
    );
  });

  it("shows error when reason is too short (< 5 chars)", async () => {
    await renderPage();
    fireEvent.change(screen.getByPlaceholderText(/At least 5 characters/i), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText(/Reason must be at least 5 characters/i)).toBeInTheDocument()
    );
  });

  it("shows error when swap missing counterparty", async () => {
    await renderPage();
    // switch to swap
    chooseValue("Time Change", "swap");
    fireEvent.change(screen.getByPlaceholderText(/At least 5 characters/i), {
      target: { value: "need to swap shift please" },
    });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText(/Counterparty staff name is required/i)).toBeInTheDocument()
    );
  });

  it("clears error when Clear is clicked", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText(/Reason must be at least 5 characters/i)).toBeInTheDocument()
    );
    fireEvent.click(screen.getByText("Clear"));
    await waitFor(() =>
      expect(screen.queryByText(/Reason must be at least 5 characters/i)).not.toBeInTheDocument()
    );
  });
});

/** Fill what a Time Change request requires beyond the reason. The page
 *  refuses to submit without a requested time, so a test that fills only the
 *  reason is testing the validation, not the submit. */
function fillTimeChange(reason = "Need to change my shift time please") {
  fireEvent.change(screen.getByPlaceholderText(/At least 5 characters/i), {
    target: { value: reason },
  });
  fireEvent.change(screen.getByPlaceholderText("e.g. 10-18"), {
    target: { value: "10-18" },
  });
}

/** Answer by URL rather than by call order.
 *
 *  These tests queue their responses with mockResolvedValueOnce, which assumes
 *  the page makes exactly the calls they expect, in that order. It no longer
 *  does: submitting a Time Change also fires a notify, and the queue then hands
 *  the submit's response to the wrong call. Matching on the URL survives the
 *  page loading one more thing.
 */
function serve(routes: Record<string, unknown>) {
  mockFetch.mockImplementation((url: RequestInfo | URL) => {
    const u = String(url);
    for (const [fragment, data] of Object.entries(routes)) {
      if (u.includes(fragment)) return okJson(data);
    }
    return okJson({});
  });
}

describe("/request page — submit success & form reset", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    serve({
      "/api/shift_change/submit": { request_id: "abc-123-def-456" },
      "/api/request/notify": { ok: true },
    });
  });

  it("shows success banner after submit", async () => {
    await renderPage();
    fillTimeChange();
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText("Request submitted")).toBeInTheDocument()
    );
  });

  it("resets reason field after successful submit (bug regression)", async () => {
    await renderPage();
    const reasonField = screen.getByPlaceholderText(/At least 5 characters/i);
    fillTimeChange();
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText("Request submitted")).toBeInTheDocument()
    );
    // Reason should be reset to empty
    expect((reasonField as HTMLTextAreaElement).value).toBe("");
  });
});

describe("/request page — submit error", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    serve({});
    mockFetch.mockImplementation((url: RequestInfo | URL) =>
      String(url).includes("/api/shift_change/submit")
        ? errorResponse(500, "Internal Server Error") : okJson({}));
  });

  it("shows error message on failed submit", async () => {
    await renderPage();
    fillTimeChange();
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText(/Submit failed/i)).toBeInTheDocument()
    );
  });
});

describe("/request page — overtime submit", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    serve({ "/api/shift_change/submit": { request_id: "ot-1234-5678" } });
  });

  /**
   * Overtime went to /api/request/notify and nowhere else, so it landed in
   * shift_change_notifications — the table the Admin Dashboard never reads and
   * nobody ever closed. Every request now takes the one road.
   */
  it("submits overtime through the one request endpoint, with the hours", async () => {
    await renderPage();
    chooseValue("Time Change", "overtime_request");
    fireEvent.change(screen.getByPlaceholderText(/At least 5 characters/i), {
      target: { value: "Worked extra hours covering for absent staff" },
    });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText("Request submitted")).toBeInTheDocument()
    );

    const calls = mockFetch.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(calls.some((u) => u.includes("/api/shift_change/submit"))).toBe(true);
    expect(calls.some((u) => u.includes("/api/request/notify"))).toBe(false);

    const submit = mockFetch.mock.calls.find(
      (c: unknown[]) => String(c[0]).includes("/api/shift_change/submit")
    ) as [string, { body: FormData }];
    const body = submit[1].body;
    expect(body.get("request_type")).toBe("overtime_request");
    expect(Number(body.get("overtime_hours"))).toBeGreaterThan(0);
  });

  it("resets reason after overtime submit (bug regression)", async () => {
    await renderPage();
    chooseValue("Time Change", "overtime_request");
    const reasonField = screen.getByPlaceholderText(/At least 5 characters/i);
    fireEvent.change(reasonField, {
      target: { value: "Worked extra hours covering for absent staff" },
    });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText("Request submitted")).toBeInTheDocument()
    );
    expect((reasonField as HTMLTextAreaElement).value).toBe("");
  });
});

describe("/request page — tab switching", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    mockFetch.mockResolvedValue(okJson({ names: [], balances: [], items: [] }));
  });

  it("switches to History tab and shows header", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText("My Request History")).toBeInTheDocument()
    );
  });

  it("History tab shows empty state when no items", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText("No requests submitted yet.")).toBeInTheDocument()
    );
  });

  it("can switch back to Form tab", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    fireEvent.click(screen.getByText("Form"));
    await waitFor(() =>
      expect(screen.getByText("Request Form")).toBeInTheDocument()
    );
  });
});

describe("HistoryTab — items display", () => {
  const historyItem = {
    id: "notif-1",
    sender_name: "Test Staff",
    sender_city: "manila",
    notification_type: "paid_leave",
    request_date: "2026-05-01",
    target_date: "2026-05-10",
    leave_type: "annual_leave",
    leave_days: 2,
    overtime_hours: null,
    reason: "Family vacation",
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: "2026-05-01T08:00:00Z",
  };

  beforeEach(() => {
    mockAuth = staffAuth();
    serve({ "/api/request/notifications/history": { items: [historyItem] } });
  });

  it("shows notification type", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText("paid leave")).toBeInTheDocument()
    );
  });

  it("shows reason text", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText("Family vacation")).toBeInTheDocument()
    );
  });

  it("shows leave_days when leave_days > 0", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText(/2 day\(s\)/i)).toBeInTheDocument()
    );
  });

  it("shows leave_days when leave_days = 0 (bug regression)", async () => {
    // Reload with leave_days: 0
    mockFetch.mockReset();
    serve({ "/api/request/notifications/history": { items: [{ ...historyItem, leave_days: 0 }] } });
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText(/0 day\(s\)/i)).toBeInTheDocument()
    );
  });

  it("shows target_date in item", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText("2026-05-10")).toBeInTheDocument()
    );
  });

  // Joven Bermejo Jr.'s 2026-12-06, 2 days, showed one date and was refused
  // for not saying which dates (2026-10-16).
  it("shows every day a two-day request covers", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText(/2026-05-10 → 2026-05-11/)).toBeInTheDocument()
    );
  });

  it("shows review note when present", async () => {
    serve({
      "/api/request/notifications/history": {
        items: [{ ...historyItem, review_note: "Approved by manager" }],
      },
    });
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText("Note: Approved by manager")).toBeInTheDocument()
    );
  });

  it("shows error when API fails", async () => {
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: RequestInfo | URL) =>
      String(url).includes("/api/request/notifications/")
        ? errorResponse(500, "Server error") : okJson({}));
    await renderPage();
    fireEvent.click(screen.getByText("My History"));
    await waitFor(() =>
      expect(screen.getByText(/Error/i)).toBeInTheDocument()
    );
  });
});

describe("InboxTab — display and review", () => {
  const inboxItem = {
    id: "inbox-1",
    sender_name: "Alice Cruz",
    sender_city: "manila",
    notification_type: "leave",
    request_date: "2026-05-01",
    target_date: "2026-05-15",
    leave_type: "annual_leave",
    leave_days: 1,
    overtime_hours: null,
    reason: "Day off request",
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: "2026-05-01T09:00:00Z",
  };

  beforeEach(() => {
    mockAuth = adminAuth();
    serve({ "/api/request/notifications/inbox": { items: [inboxItem] } });
  });

  it("shows Pending Inbox heading", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("Pending Inbox")).toBeInTheDocument()
    );
  });

  it("shows sender name", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("Alice Cruz")).toBeInTheDocument()
    );
  });

  // Dubai, 2026-10-27: a time change showed its reason and date but not the
  // hours asked for, so it could not be judged.
  // Dubai, 2026-10-27: Abiskar Rai asked for 12-00; the store starts at 09:00
  // or 11:00, so it is approved at 11-23 instead of refused.
  it("approves a time change at other hours", async () => {
    mockFetch.mockReset();
    serve({ "/api/request/notifications/inbox": { items: [{
      ...inboxItem, notification_type: "time_change", leave_type: null, leave_days: null,
      requested: { from: "9-16", to: "12-00" } }] } });
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() => expect(screen.getByText("Review")).toBeInTheDocument());
    fireEvent.click(screen.getByText("Review"));
    const input = await screen.findByLabelText("Approve at (hours)");
    expect((input as HTMLInputElement).value).toBe("12-00");
    // 12-00 is not hours the schedule reads, so Approve waits for real hours.
    expect(screen.getByText(/The schedule cannot read/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Approve/ })).toBeDisabled();
    fireEvent.change(input, { target: { value: "11-23" } });
    expect(screen.getByRole("button", { name: /Approve/ })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Approve/ }));
    await waitFor(() => {
      const call = mockFetch.mock.calls.find(([u, o]) => String(u).includes("/review") && o?.method === "PATCH");
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call![1].body))).toMatchObject({ status: "approved", approved_to: "11-23" });
    });
  });

  // Owner, 2026-11-30: approving a Day Off puts it on the schedule; the
  // reviewer is told what happened, and when Manual Shift still needs a hand.
  it("says what the approval did to the schedule", async () => {
    mockFetch.mockReset();
    serve({
      // First: the review URL (…/notifications/inbox-1/review) also contains the inbox path.
      "/review": { ok: true, roster: { status: "manual",
        message: "Not moved: Already working on Wed 9 Dec. Change it in Manual Shift." } },
      "/api/request/notifications/inbox": { items: [{ ...inboxItem, notification_type: "day_off", leave_type: null,
        requested: { day_off_kind: "move", usual_day_off: "2026-12-09" } }] },
    });
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() => expect(screen.getByText(/Moves the weekly day off here from 2026-12-09/)).toBeInTheDocument());
    fireEvent.click(screen.getByText("Review"));
    fireEvent.click(screen.getByRole("button", { name: /Approve/ }));
    const notice = await screen.findByTestId("roster-notice");
    expect(notice.textContent).toMatch(/Schedule \(Alice Cruz · 2026-05-15\): Not moved: Already working on Wed 9 Dec/);
  });

  it("shows the hours a time change asks for", async () => {
    mockFetch.mockReset();
    serve({ "/api/request/notifications/inbox": { items: [{
      ...inboxItem, notification_type: "time_change", leave_type: null, leave_days: null,
      requested: { from: "9-16", to: "10-18" } }] } });
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("Requested: 9-16 → 10-18")).toBeInTheDocument()
    );
  });

  it("shows reason text", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("Day off request")).toBeInTheDocument()
    );
  });

  it("shows leave_days count", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("1 day(s)")).toBeInTheDocument()
    );
  });

  it("shows inbox count badge", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    // "1" is the badge, and it is also in the item below it.
    await waitFor(() =>
      expect(screen.getAllByText("1").length).toBeGreaterThan(0)
    );
  });

  it("shows Review button", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("Review")).toBeInTheDocument()
    );
  });

  it("clicking Review shows Approve/Reject/Cancel buttons", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() => screen.getByText("Review"));
    fireEvent.click(screen.getByText("Review"));
    expect(screen.getByText("Approve")).toBeInTheDocument();
    expect(screen.getByText("Reject")).toBeInTheDocument();
    expect(screen.getByText("Cancel")).toBeInTheDocument();
  });

  it("Cancel closes the review panel", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() => screen.getByText("Review"));
    fireEvent.click(screen.getByText("Review"));
    expect(screen.getByText("Approve")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Cancel"));
    await waitFor(() =>
      expect(screen.queryByText("Approve")).not.toBeInTheDocument()
    );
  });

  it("Approve calls PATCH and removes item from list", async () => {
    mockFetch.mockResolvedValueOnce(okJson({ ok: true })); // PATCH review
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() => screen.getByText("Review"));
    fireEvent.click(screen.getByText("Review"));
    await waitFor(() => screen.getByText("Approve"));
    fireEvent.click(screen.getByText("Approve"));
    await waitFor(() =>
      expect(screen.queryByText("Alice Cruz")).not.toBeInTheDocument()
    );
    // Should show empty state
    await waitFor(() =>
      expect(screen.getByText("No pending requests in manila.")).toBeInTheDocument()
    );
  });

  it("Reject calls PATCH with rejected status and removes item", async () => {
    mockFetch.mockResolvedValueOnce(okJson({ ok: true })); // PATCH review
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() => screen.getByText("Review"));
    fireEvent.click(screen.getByText("Review"));
    await waitFor(() => screen.getByText("Reject"));
    fireEvent.click(screen.getByText("Reject"));
    await waitFor(() =>
      expect(screen.queryByText("Alice Cruz")).not.toBeInTheDocument()
    );
  });

  it("shows error when review API fails", async () => {
    // Keyed on the review endpoint: the failure has to land on the PATCH, not
    // on whichever call the queue happens to be up to.
    // Only the inbox gets items: feeding the same list to every endpoint also
    // filled the counterparty panel, which has an Approve button of its own.
    mockFetch.mockImplementation((url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/review")) return errorResponse(500, "Review failed");
      if (u.includes("/api/request/notifications/inbox")) return okJson({ items: [inboxItem] });
      return okJson({});
    });
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() => screen.getByText("Review"));
    fireEvent.click(screen.getByText("Review"));
    await waitFor(() => screen.getByText("Approve"));
    fireEvent.click(screen.getByText("Approve"));
    await waitFor(() =>
      expect(screen.getByText(/Review failed/i)).toBeInTheDocument()
    );
  });

  it("shows empty inbox state when no items", async () => {
    mockFetch.mockReset();
    serve({ "/api/request/notifications/inbox": { items: [] } });
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("No pending requests in manila.")).toBeInTheDocument()
    );
  });
});

describe("/request page — leave balance display", () => {
  it("shows leave balance badges when API returns balances", async () => {
    mockAuth = staffAuth();
    serve({
      "/api/request/leave-balance": {
          balances: [
            { id: 1, leave_type: "annual_leave", entitled_days: 15, used_days: 3, remaining_days: 12 },
            { id: 2, leave_type: "sick_leave", entitled_days: 10, used_days: 0, remaining_days: 10 },
          ],
      },
    });
    await renderPage();
    await waitFor(() =>
      expect(screen.getByText("annual leave")).toBeInTheDocument()
    );
    expect(screen.getByText("12")).toBeInTheDocument();
  });
});

describe("/request page — visibilitychange listener (bug regression)", () => {
  it("registers and removes visibilitychange listener without leak", async () => {
    mockAuth = staffAuth();
    mockFetch.mockResolvedValue(okJson({ names: [], balances: [] }));

    const addSpy = vi.spyOn(document, "addEventListener");
    const removeSpy = vi.spyOn(document, "removeEventListener");

    const { unmount } = await renderPage();

    // visibilitychange should have been registered
    const addCalls = addSpy.mock.calls.map(c => c[0]);
    expect(addCalls).toContain("visibilitychange");

    unmount();

    // visibilitychange should have been removed
    const removeCalls = removeSpy.mock.calls.map(c => c[0]);
    expect(removeCalls).toContain("visibilitychange");
  });
});

/**
 * The inbox opens on the city that has requests, not on the reviewer's own.
 *
 * Yuri reviews these and is registered in dubai. The inbox followed the form's
 * city, which follows registration, so it opened empty while fourteen manila
 * requests sat unanswered -- the oldest a hundred and four days, six of them
 * until the day passed with the person still on the roster. Nothing on the
 * screen said manila had anything in it.
 */
describe("InboxTab — opens on the city that has requests", () => {
  const manilaItem = {
    id: "mnl-1",
    sender_name: "Rachelle Ann Caubat",
    sender_city: "manila",
    notification_type: "day_off",
    request_date: "2026-09-01",
    target_date: "2026-09-20",
    leave_type: null,
    leave_days: null,
    overtime_hours: null,
    reason: "Family matter",
    status: "pending",
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    created_at: "2026-09-01T09:00:00Z",
  };

  beforeEach(() => {
    // A reviewer registered in dubai, where nothing is pending.
    mockAuth = adminAuth({ city: "dubai" });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/api/request/notifications/badge")) {
        return okJson({
          badge_count: 1,
          urgent_count: 1,
          soonest_city: "manila",
          by_city: { manila: { badge_count: 1, urgent_count: 1 } },
          can_review: true,
        });
      }
      if (u.includes("/api/request/notifications/inbox")) {
        return okJson({ items: u.includes("city=manila") ? [manilaItem] : [] });
      }
      return okJson({});
    });
  });

  it("shows manila's pending request to a reviewer registered in dubai", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("Rachelle Ann Caubat")).toBeInTheDocument()
    );
  });

  it("puts the waiting count on the tab, counting every city", async () => {
    await renderPage();
    await waitFor(() => expect(screen.getByText("Inbox")).toBeInTheDocument());
    // The count next to the tab label, not the one inside the list.
    await waitFor(() =>
      expect(screen.getByText("Inbox").parentElement?.textContent).toContain("1")
    );
  });
});

/**
 * Approving a day off does not move the roster.
 *
 * Mary Jane Tegerero worked 2026-08-21 and Abegail A. Dalida worked
 * 2026-09-06, both approved off weeks earlier. Nothing connected the approval
 * to the schedule, so only the first of the two acts happening looked exactly
 * like both of them happening.
 */
describe("InboxTab — day off approved, roster unchanged", () => {
  beforeEach(() => {
    mockAuth = adminAuth({ city: "manila" });
    mockFetch.mockReset();
    mockFetch.mockImplementation((url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("/api/admin/shift-conflicts")) {
        return okJson({
          items: [{
            staff_name: "Patrick Danel Santiago",
            work_date: "2026-09-20",
            kind: "undecided_and_rostered",
            days_away: 1,
            shifts: [{ role: "Junior Cook", start_hour: 15.5, end_hour: 24.5, branch_code: "CUB" }],
          }],
        });
      }
      if (u.includes("/api/request/notifications/inbox")) return okJson({ items: [] });
      return okJson({});
    });
  });

  it("names the person, the day and the shift that still stands", async () => {
    await renderPage();
    fireEvent.click(screen.getByText("Inbox"));
    await waitFor(() =>
      expect(screen.getByText("Still on the roster for a day they asked off")).toBeInTheDocument()
    );
    expect(screen.getByText("Patrick Danel Santiago")).toBeInTheDocument();
    // 24.5 is 00:30 the next day, not 24:30.
    expect(screen.getByText(/15:30/)).toBeInTheDocument();
    expect(screen.getByText(/00:30/)).toBeInTheDocument();
  });
});

/**
 * Leave and day-off used to be written twice by one click: once to
 * /api/request/notify and once to /api/shift_change/submit. The Admin
 * Dashboard reviewed the second, the /request inbox reviewed the first, and
 * nothing connected them — so all fourteen rows in the first table still read
 * "pending" while thirteen had been answered on the dashboard weeks earlier.
 */
describe("/request page — one request, one call", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    serve({ "/api/shift_change/submit": { request_id: "leave-9999" } });
  });

  it("sends a day off once, carrying the days and the category", async () => {
    await renderPage();
    chooseValue("Time Change", "day_off");
    fireEvent.change(screen.getAllByTestId("date-picker")[0], { target: { value: "2026-12-22" } });
    fireEvent.click(screen.getByLabelText(/An extra day off/));
    fireEvent.change(screen.getByPlaceholderText(/At least 5 characters/i), {
      target: { value: "Family matter I need to attend to" },
    });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() =>
      expect(screen.getByText("Request submitted")).toBeInTheDocument()
    );

    const calls = mockFetch.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(calls.filter((u) => u.includes("/api/shift_change/submit"))).toHaveLength(1);
    expect(calls.some((u) => u.includes("/api/request/notify"))).toBe(false);

    const submit = mockFetch.mock.calls.find(
      (c: unknown[]) => String(c[0]).includes("/api/shift_change/submit")
    ) as [string, { body: FormData }];
    const body = submit[1].body;
    expect(body.get("request_type")).toBe("day_off");
    expect(Number(body.get("leave_days"))).toBeGreaterThan(0);
    expect(body.get("reason_category")).toBeTruthy();
  });
});

/**
 * Maryson S. Galvez filed a day off on 2026-11-05 that kept the form's date
 * (today) as its first day, with 18 days: approved as 11-05 → 11-22 when only
 * the 22nd was meant. A day off now starts on a day the person picks, and more
 * than a week is said back in words before it is sent.
 */
describe("/request page — the first day off is chosen, a long one is confirmed", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    serve({ "/api/shift_change/submit": { request_id: "leave-1" } });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const fill = (days: string) => {
    chooseValue("Time Change", "day_off");
    fireEvent.click(screen.getByLabelText(/An extra day off/));
    fireEvent.change(screen.getByPlaceholderText(/At least 5 characters/i), {
      target: { value: "Visiting my grandmother" },
    });
    const daysInput = screen.getAllByRole("spinbutton")[0];
    fireEvent.change(daysInput, { target: { value: days } });
  };
  const submits = () => mockFetch.mock.calls.filter((c: unknown[]) => String(c[0]).includes("/api/shift_change/submit"));

  it("does not start a day off on today's date unasked", async () => {
    await renderPage();
    fill("1");
    expect((screen.getByTestId("date-picker") as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() => expect(screen.getByText("Choose the first day off.")).toBeInTheDocument());
    expect(submits()).toHaveLength(0);
  });

  it("asks before sending more than seven days, and sends nothing on Cancel", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await renderPage();
    fill("18");
    fireEvent.change(screen.getByTestId("date-picker"), { target: { value: "2026-11-05" } });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0][0]).toMatch(/18 days off in a row: Thu 5 Nov → Sun 22 Nov/);
    expect(submits()).toHaveLength(0);
  });

  it("sends a week or less without asking", async () => {
    const confirm = vi.spyOn(window, "confirm");
    await renderPage();
    fill("2");
    fireEvent.change(screen.getByTestId("date-picker"), { target: { value: "2026-12-22" } });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() => expect(screen.getByText("Request submitted")).toBeInTheDocument());
    expect(confirm).not.toHaveBeenCalled();
    expect(submits()[0][1].body.get("work_date")).toBe("2026-12-22");
  });
});

// Yusuke, owner, 2026-11-29: an approved Day Off / Absence is unpaid in Manila
// payroll; the form says so before the request is sent.
describe("/request page — a Day Off says it is unpaid", () => {
  beforeEach(() => { mockAuth = staffAuth(); serve({}); });

  it("shows the note for Day Off and Absence, not for Paid Leave", async () => {
    await renderPage();
    chooseValue("Time Change", "day_off");
    expect(screen.queryByTestId("unpaid-day-off-note")).toBeNull();          // not until it is an extra day
    fireEvent.click(screen.getByLabelText(/An extra day off/));
    expect(screen.getByTestId("unpaid-day-off-note").textContent).toMatch(/Day Off is unpaid/);
    chooseValue("Day Off", "paid_leave");
    expect(screen.queryByTestId("unpaid-day-off-note")).toBeNull();
  });
});


// Mahalo, 2026-11-29: the form did not say whether a Day Off moves the weekly
// day off (paid) or adds one (unpaid), so staff could not be held to either.
describe("/request page — a Day Off says whether it moves the weekly day off", () => {
  beforeEach(() => {
    mockAuth = staffAuth();
    serve({ "/api/shift_change/submit": { request_id: "leave-2" } });
  });
  const submits = () => mockFetch.mock.calls.filter((c: unknown[]) => String(c[0]).includes("/api/shift_change/submit"));

  async function start() {
    await renderPage();
    chooseValue("Time Change", "day_off");
    fireEvent.change(screen.getAllByTestId("date-picker")[0], { target: { value: "2026-12-10" } });
    fireEvent.change(screen.getByPlaceholderText(/At least 5 characters/i), { target: { value: "Family lunch on Thursday" } });
  }

  it("will not send until the kind is chosen", async () => {
    await start();
    fireEvent.click(screen.getByText("Submit Request"));
    await screen.findByText(/Choose whether you are moving your weekly day off/);
    expect(submits()).toHaveLength(0);
  });

  it("a move sends the usual day off, and is not called unpaid", async () => {
    await start();
    fireEvent.click(screen.getByLabelText(/Move my weekly day off/));
    expect(screen.queryByTestId("unpaid-day-off-note")).toBeNull();
    fireEvent.click(screen.getByText("Submit Request"));
    await screen.findByText(/Choose your usual day off that week/);
    fireEvent.change(screen.getAllByTestId("date-picker")[1], { target: { value: "2026-12-09" } });
    fireEvent.click(screen.getByText("Submit Request"));
    await waitFor(() => expect(submits()).toHaveLength(1));
    const payload = JSON.parse(String(submits()[0][1].body.get("payload_json")));
    expect(payload).toMatchObject({ day_off_kind: "move", usual_day_off: "2026-12-09" });
  });
});
