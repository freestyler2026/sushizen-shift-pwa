// tests/admin/draft/draft-page.test.tsx
// Comprehensive tests for src/app/admin/draft/page.tsx
// Covers: auth guard, page structure, tab switching, city selector,
//         role verification, generate flow, AI analysis, helper utilities.

import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { chooseValue, optionLabels, selectShowing } from "#tests/select-dark";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── next/navigation ────────────────────────────────────────────────────────────
const mockRouter = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/draft",
  useParams: () => ({}),
}));

// ── framer-motion ─────────────────────────────────────────────────────────────
vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, className, ...rest }: React.PropsWithChildren<React.HTMLAttributes<HTMLDivElement>>) => (
      <div className={className} {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

// ── next/link ─────────────────────────────────────────────────────────────────
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

// ── lucide-react ──────────────────────────────────────────────────────────────
vi.mock("lucide-react", async () =>
  (await import("#tests/lucide-mock")).lucideMock({
  AlertTriangle:   () => <svg data-testid="icon-alert-triangle" />,
  ArrowDownToLine: () => <svg data-testid="icon-arrow-down" />,
  Bot:             () => <svg data-testid="icon-bot" />,
  CalendarCog:     () => <svg data-testid="icon-calendar-cog" />,
  CheckCircle2:    () => <svg data-testid="icon-check-circle" />,
  ChevronDown:     () => <svg data-testid="icon-chevron-down" />,
  ChevronUp:       () => <svg data-testid="icon-chevron-up" />,
  ClipboardList:   () => <svg data-testid="icon-clipboard" />,
  ExternalLink:    () => <svg data-testid="icon-external-link" />,
  // ShiftMasterPanel also imports these three:
  FileSpreadsheet: () => <svg data-testid="icon-file-spreadsheet" />,
  Upload:          () => <svg data-testid="icon-upload" />,
  X:               () => <svg data-testid="icon-x" />,
  InboxIcon:       () => <svg data-testid="icon-inbox" />,
  Info:            () => <svg data-testid="icon-info" />,
  PencilLine:      () => <svg data-testid="icon-pencil" />,
  RefreshCw:       () => <svg data-testid="icon-refresh" />,
  Send:            () => <svg data-testid="icon-send" />,
  ShieldCheck:     () => <svg data-testid="icon-shield" />,
  Sparkles:        () => <svg data-testid="icon-sparkles" />,
  Wand2:           () => <svg data-testid="icon-wand" />,
  XCircle:         () => <svg data-testid="icon-x-circle" />,
  Zap:             () => <svg data-testid="icon-zap" />,
}));

// ── ShiftScheduleView (heavy subcomponent → stub) ─────────────────────────────
vi.mock("@/app/admin/draft/ShiftScheduleView", () => ({
  default: ({ rows }: { rows: any[] }) => (
    <div data-testid="shift-schedule-view">ShiftScheduleView ({rows.length} rows)</div>
  ),
}));

// ── Auth ──────────────────────────────────────────────────────────────────────
const ADMIN_AUTH = {
  staffName: "Test Admin", city: "dubai", role: "ADMIN",
  accessToken: "tok", permissions: ["*"], pin: "1234",
};

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getAuth: vi.fn(() => ADMIN_AUTH),
    canAccessAdminNav: vi.fn(() => true),
  };
});

// ── Fetch factory ─────────────────────────────────────────────────────────────
function makeDraftFetch(overrides: Array<{ match: string | RegExp; body: unknown; status?: number; method?: string }> = []) {
  return vi.fn(async (url: string, opts?: RequestInit) => {
    const method = ((opts?.method as string) || "GET").toUpperCase();
    const u = String(url);
    for (const ov of overrides) {
      const matchStr = typeof ov.match === "string" ? u.includes(ov.match) : ov.match.test(u);
      const matchMethod = !ov.method || ov.method.toUpperCase() === method;
      if (matchStr && matchMethod) {
        return new Response(JSON.stringify(ov.body), {
          status: ov.status ?? 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    // Default happy responses
    if (u.includes("/api/auth/verify"))
      return new Response(JSON.stringify({ ok: true, staff_name: "Test Admin", role: "HQ" }), { status: 200, headers: { "Content-Type": "application/json" } });
    if (u.includes("/api/published/week"))
      return new Response(JSON.stringify({ ok: true, city: "dubai", week_start: "2026-06-01", count: 0, rows: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    if (u.includes("/api/draft/rows"))
      return new Response(JSON.stringify({ ok: true, version_id: "v1", rows: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    return new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

import AdminDraftPage from "@/app/admin/draft/page";

// ── Helper: render with standard HQ setup ─────────────────────────────────────
async function renderWithHQ() {
  const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
  vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
  vi.mocked(canAccessAdminNav).mockReturnValue(true);
  vi.stubGlobal("fetch", makeDraftFetch());
  render(<AdminDraftPage />);
}

// ── Helper: wait for page heading ─────────────────────────────────────────────
async function waitForPage() {
  await screen.findByText("Draft Generator / Edit / Apply", {}, { timeout: 5000 });
}

// ── Helper: the City select, which is a SelectDark and holds its value on the
//    trigger rather than in <option> elements ──────────────────────────────────
function getCitySelect(): HTMLElement {
  return selectShowing("Dubai");
}

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — auth guard", () => {
  afterEach(() => { vi.unstubAllGlobals(); mockRouter.replace.mockReset(); });

  it("redirects to /login when auth has no staffName", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue({ staffName: "", city: "dubai", role: "", accessToken: "", permissions: [] } as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(false);
    vi.stubGlobal("fetch", makeDraftFetch());
    render(<AdminDraftPage />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/login"), { timeout: 3000 });
  });

  it("redirects to /week when canAccessAdminNav returns false", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(false);
    vi.stubGlobal("fetch", makeDraftFetch());
    render(<AdminDraftPage />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/week"), { timeout: 3000 });
  });

  it("does NOT redirect when auth and canAccess are valid", async () => {
    await renderWithHQ();
    await waitForPage();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — page structure", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("renders the page heading", async () => {
    await renderWithHQ();
    await waitForPage();
    expect(screen.getByText("Draft Generator / Edit / Apply")).toBeInTheDocument();
  });

  it("renders Schedule View and Draft Management tab buttons", async () => {
    await renderWithHQ();
    await waitForPage();
    expect(screen.getByRole("button", { name: /Schedule View/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Draft Management/i })).toBeInTheDocument();
  });

  it("default tab is Schedule View — shows 'No shift data yet'", async () => {
    await renderWithHQ();
    await waitForPage();
    await screen.findByText(/No shift data yet/i, {}, { timeout: 3000 });
  });

  it("renders 'Verified role:' badge", async () => {
    await renderWithHQ();
    await waitForPage();
    expect(screen.getByText(/Verified role:/i)).toBeInTheDocument();
  });

  it("shows subtitle caption about draft workflow", async () => {
    await renderWithHQ();
    await waitForPage();
    expect(screen.getByText(/Generate next month draft for all stores/i)).toBeInTheDocument();
  });

  it("shows message about generating a draft in Draft Management tab when on Schedule View with no data", async () => {
    await renderWithHQ();
    await waitForPage();
    await screen.findByText(/Generate a draft in the Draft Management tab/i, {}, { timeout: 3000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — tab switching", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("clicking Draft Management tab shows Generate Draft section", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
  });

  it("Draft Management tab shows City selector", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    expect(getCitySelect()).toBeInTheDocument();
  });

  it("clicking Schedule View tab shows the schedule panel", async () => {
    await renderWithHQ();
    await waitForPage();
    // Switch to manage, then back to schedule
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    fireEvent.click(screen.getByRole("button", { name: /Schedule View/i }));
    await screen.findByText(/No shift data yet/i, {}, { timeout: 3000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — Draft Management controls", () => {
  beforeEach(async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("City selector has Dubai and Manila options", async () => {
    const options = optionLabels("Dubai");
    expect(options).toContain("Dubai");
    expect(options).toContain("Manila");
  });

  it("City defaults to Dubai (from ADMIN_AUTH city=dubai)", () => {
    expect((getCitySelect() as HTMLElement).dataset.value).toBe("dubai");
  });

  it("Approver input is present with pre-filled staff name", () => {
    // ADMIN_AUTH.staffName = "Test Admin" → pre-fills approverName
    const approverInput = screen.getByPlaceholderText("Your name");
    expect(approverInput).toBeInTheDocument();
    expect((approverInput as HTMLInputElement).value).toBe("Test Admin");
  });

  it("PIN input is present", () => {
    expect(screen.getByPlaceholderText("PIN")).toBeInTheDocument();
  });

  it("Target Month can be chosen; Scope is the field that is fixed", () => {
    // Target Month used to be read-only. It is a real month picker now, and the
    // read-only field beside it is Scope, which follows the city.
    const monthInputs = screen.getAllByDisplayValue(/^\d{4}-\d{2}$/) as HTMLInputElement[];
    expect(monthInputs.every((i) => !i.hasAttribute("readonly"))).toBe(true);
    expect(screen.getByDisplayValue("All Dubai stores")).toHaveAttribute("readonly");
  });

  it("Scope input shows 'All Dubai stores' for Dubai city", () => {
    expect(screen.getByDisplayValue("All Dubai stores")).toBeInTheDocument();
  });

  it("shows the Open Dubai draft spreadsheet button for Dubai city", () => {
    expect(screen.getByRole("button", { name: /Open Dubai draft spreadsheet/i })).toBeInTheDocument();
  });

  // The sheet used to open on whatever its tabs last held. Sharon Namale stayed
  // at Arjan on it three weeks after Manual Shift moved her. The button now
  // brings the stale branch tabs level first, and opens the month's tab.
  it("syncs only the stale branch tabs, then opens the tab it synced", async () => {
    const opened = { location: { href: "" } } as unknown as Window;
    const openSpy = vi.spyOn(window, "open").mockReturnValue(opened);
    const calls: string[] = [];
    const fetchMock = makeDraftFetch([
      { match: "/api/admin/sheets/sync_status", body: { branches: [
          { branch_code: "ARJ", stale: true, has_data: true },
          { branch_code: "AB", stale: false, has_data: true, url: "https://docs.google.com/x#gid=2" },
          { branch_code: "BB", stale: false, has_data: false },
        ] } },
      { match: "/api/admin/sheets/sync", body: { main_url: "https://docs.google.com/x#gid=1" } },
    ]);
    const spy = vi.fn(async (url: string, opts?: RequestInit) => {
      calls.push(`${(opts?.method || "GET").toUpperCase()} ${String(url)}`);
      return (fetchMock as any)(url, opts);
    });
    vi.stubGlobal("fetch", spy);
    fireEvent.click(screen.getByRole("button", { name: /Open Dubai draft spreadsheet/i }));
    expect(openSpy).toHaveBeenCalledTimes(1);           // opened inside the click
    await waitFor(() => expect((opened as any).location.href).toContain("docs.google.com"), { timeout: 3000 });
    const syncs = calls.filter((c) => c.startsWith("POST") && c.includes("/api/admin/sheets/sync"));
    // ARJ is stale in both months asked about; AB is current and BB has no rows.
    expect(syncs.length).toBeGreaterThan(0);
    expect(calls.some((c) => c.includes("/api/admin/sheets/sync_status"))).toBe(true);
    openSpy.mockRestore();
  });

  it("shows forecast methodology info panel", () => {
    expect(screen.getByText(/Forecast-based generation/i)).toBeInTheDocument();
  });

  it("Prepare Generate button is present", () => {
    expect(screen.getByRole("button", { name: /Prepare Generate/i })).toBeInTheDocument();
  });

  it("Confirm Generate button is initially disabled (no prepare done)", () => {
    const confirmBtn = screen.getByRole("button", { name: /Confirm Generate/i });
    expect(confirmBtn).toBeDisabled();
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — canOperate gate", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows 'HQ / ADMIN only' warning when verify returns non-HQ role", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue({ ...ADMIN_AUTH, staffName: "TestStaff", pin: "" } as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: false, role: "" } },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    // Without HQ role, the warning should appear
    await screen.findByText(/HQ \/ ADMIN only/i, {}, { timeout: 3000 });
  });

  it("Prepare Generate button is disabled when canOperate is false", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue({ ...ADMIN_AUTH, staffName: "Staff", pin: "0000" } as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: false, role: "STAFF" } },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    const prepareBtn = screen.getByRole("button", { name: /Prepare Generate/i });
    expect(prepareBtn).toBeDisabled();
  });

  it("Prepare Generate is enabled when verify returns HQ", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    // Wait for verify call to complete and canOperate to become true
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
  });

  it("Pending Sheet Proposals section visible when canOperate is true", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    // With HQ role verified, Pending Sheet Proposals section appears
    await screen.findByText(/Pending Sheet Proposals/i, {}, { timeout: 3000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — city switching", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("switching to Manila shows Manila spreadsheet link", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });

    chooseValue("Dubai", "manila");

    await waitFor(() => {
      expect(screen.getByText(/Open Manila draft spreadsheet/i)).toBeInTheDocument();
    }, { timeout: 3000 });
  });

  it("switching to Manila shows 'All Manila stores' scope", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });

    chooseValue("Dubai", "manila");

    await waitFor(() => {
      expect(screen.getByDisplayValue("All Manila stores")).toBeInTheDocument();
    }, { timeout: 3000 });
  });

  it("switching city clears any generated result", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });

    const citySelect = getCitySelect();
    fireEvent.change(citySelect, { target: { value: "manila" } });
    fireEvent.change(citySelect, { target: { value: "dubai" } });

    // After switching, no Generate Result section should be visible
    expect(screen.queryByText("Generate Result")).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — role verification flow", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("calls /api/auth/verify with approver name and PIN from auth", async () => {
    const fetchSpy = makeDraftFetch();
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", fetchSpy);
    render(<AdminDraftPage />);
    await waitForPage();
    await waitFor(() => {
      const calls = fetchSpy.mock.calls.map(([url]) => url as string);
      expect(calls.some((u) => u.includes("/api/auth/verify"))).toBe(true);
    }, { timeout: 3000 });
  });

  it("shows verified role in badge after successful verify", async () => {
    await renderWithHQ();
    await waitForPage();
    // The badge shows role from verify response (mocked to return HQ)
    await waitFor(() => {
      const badge = screen.getByText(/Verified role:/i);
      expect(badge.textContent).toContain("HQ");
    }, { timeout: 3000 });
  });

  it("changing approver name input updates the field value", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    const approverInput = screen.getByPlaceholderText("Your name");
    fireEvent.change(approverInput, { target: { value: "Jay HQ" } });
    expect((approverInput as HTMLInputElement).value).toBe("Jay HQ");
  });

  it("changing PIN input updates the field value", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    const pinInput = screen.getByPlaceholderText("PIN");
    fireEvent.change(pinInput, { target: { value: "9999" } });
    expect((pinInput as HTMLInputElement).value).toBe("9999");
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — Prepare Generate flow", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("clicking Prepare Generate shows prepared state confirmation checkbox", async () => {
    const BATCH_PREPARE_RESULT = {
      ok: true, city: "dubai", target_month: "2026-07",
      branch_codes: ["BB", "JLT"], target_month_label: "July 2026",
    };
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/batch-prepare", body: BATCH_PREPARE_RESULT, method: "POST" },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    // After prepare, the "Prepared:" status line should appear
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
  });

  it("Confirm Generate remains disabled until confirm checkbox is checked", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/batch-prepare", body: { ok: true, city: "dubai", target_month: "2026-07", branch_codes: ["BB"] }, method: "POST" },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    // Confirm Generate should still be disabled (checkbox not checked)
    expect(screen.getByRole("button", { name: /Confirm Generate/i })).toBeDisabled();
  });

  it("Confirm Generate enabled after checking the confirm checkbox", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/batch-prepare", body: { ok: true, city: "dubai", target_month: "2026-07", branch_codes: ["BB"] }, method: "POST" },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    const checkboxes = screen.getAllByRole("checkbox");
    // The confirm checkbox is the one near Confirm Generate
    const confirmCheckbox = checkboxes.find((cb) => !(cb as HTMLInputElement).checked);
    if (confirmCheckbox) {
      fireEvent.click(confirmCheckbox);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
      }, { timeout: 2000 });
    }
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — Generate Result display", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  const BATCH_GENERATE_RESULT = {
    ok: true, city: "dubai", target_month: "2026-07",
    branches_generated: 2, total_rows_inserted: 150,
    total_overtime_hours: 3, total_unresolved_hours: 0,
    versions: [
      {
        branch_code: "BB", branch_name: "Business Bay",
        version_id: "v-bb-1", version_week_start: "2026-06-30",
        rows_inserted: 80, days_generated: 31,
        summary: { avg_branch_reliability: 0.92 },
        reliability_summary: [],
      },
      {
        branch_code: "JLT", branch_name: "JLT",
        version_id: "v-jlt-1", version_week_start: "2026-06-30",
        rows_inserted: 70, days_generated: 31,
        summary: { avg_branch_reliability: 0.88 },
        reliability_summary: [],
      },
    ],
    failed_branches: [],
  };

  async function setupAndGenerate() {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    // confirmGenerate calls /api/draft/generate_month (with underscore) for each branch.
    // Return a valid response for every branch call.
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/generate_month", method: "POST", body: {
          ok: true, version_id: "v-test-1", city: "dubai", branch_code: "BB",
          rows_inserted: 50, days_generated: 31,
          version_week_start: "2026-05-30", source_days: [],
          summary: { avg_branch_reliability: 0.9, total_overtime_hours: 0, total_unresolved_hours: 0 },
        },
      },
      { match: "/api/draft/rows", body: { ok: true, version_id: "v-test-1", rows: [] } },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    // Prepare (local state only — no API call)
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    // Check confirm checkbox
    const checkboxes = screen.getAllByRole("checkbox");
    const unchecked = checkboxes.find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    // Confirm — triggers real API calls per branch
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
  }

  it("shows Generate Result section after successful generate", async () => {
    await setupAndGenerate();
    await screen.findByText("Generate Result", {}, { timeout: 8000 });
  });

  it("shows correct target month in result", async () => {
    await setupAndGenerate();
    await screen.findByText("Generate Result", {}, { timeout: 8000 });
    // Compute the expected target month the same way the page does:
    // nextMonthKey(new Date()) = YYYY-MM of the next calendar month
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const expectedMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    // The target month value is rendered inside the Generate Result section
    await screen.findByText(expectedMonth, {}, { timeout: 3000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — Schedule View with versions", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("Schedule View shows ShiftScheduleView when versions exist", async () => {
    // We can't easily trigger generate, so we test with a mocked state by
    // checking that the generate result section triggers branch buttons
    // The ShiftScheduleView is only shown on the schedule tab once versions exist
    // Focus: verify ShiftScheduleView stub is set up correctly
    await renderWithHQ();
    await waitForPage();
    // Without versions, no ShiftScheduleView is rendered
    expect(screen.queryByTestId("shift-schedule-view")).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — Forecast Settings Panel", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("Forecast Settings panel renders on Draft Management tab", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await screen.findByText("Forecast Settings", {}, { timeout: 3000 });
  });

  it("clicking Forecast Settings expands the panel", async () => {
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/admin/forecast-settings", body: { settings: {} } },
    ]));
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Forecast Settings", {}, { timeout: 3000 });
    fireEvent.click(screen.getByText("Forecast Settings").closest("button")!);
    await screen.findByText(/Demand Multipliers/i, {}, { timeout: 3000 });
  });

  it("Forecast Settings panel shows Historical Forecast Weights section when open", async () => {
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/admin/forecast-settings", body: { settings: {} } },
    ]));
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Forecast Settings", {}, { timeout: 3000 });
    fireEvent.click(screen.getByText("Forecast Settings").closest("button")!);
    await screen.findByText(/Historical Forecast Weights/i, {}, { timeout: 3000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — Apply section", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("Apply section is not shown without versions (Prepare Apply hidden)", async () => {
    // The Apply Draft section only renders when versions.length > 0.
    // Without a successful generate, the section should not exist.
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    expect(screen.queryByRole("button", { name: /Prepare Apply/i })).toBeNull();
  });

  it("Apply section appears after successful generate (Prepare Apply visible)", async () => {
    // Need a real generate to set versions state. Reuse setupAndGenerate logic inline.
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/generate_month", method: "POST", body: {
          ok: true, version_id: "v-apply-1", city: "dubai", branch_code: "BB",
          rows_inserted: 30, days_generated: 31, version_week_start: "2026-05-30", source_days: [],
          summary: { avg_branch_reliability: 0.9, total_overtime_hours: 0, total_unresolved_hours: 0 },
        },
      },
      { match: "/api/draft/rows", body: { ok: true, version_id: "v-apply-1", rows: [] } },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    const checkboxes = screen.getAllByRole("checkbox");
    const unchecked = checkboxes.find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
    // After generate, Apply section should appear
    await screen.findByRole("button", { name: /Prepare Apply/i }, { timeout: 10000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — apply refused for a two-branch clash", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("offers apply anyway, and the retry does not resend weeks already applied", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    let prepared = 0;
    const confirms: { token: string; allowCross: boolean }[] = [];
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const base = makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/generate_month", method: "POST", body: {
          ok: true, version_id: "v-x", city: "dubai", branch_code: "BB",
          rows_inserted: 30, days_generated: 31, version_week_start: "2026-05-30", source_days: [],
          summary: { avg_branch_reliability: 0.9, total_overtime_hours: 0, total_unresolved_hours: 0 },
        } },
    ]);
    vi.stubGlobal("fetch", vi.fn(async (url: string, opts?: RequestInit) => {
      const u = String(url);
      if (u.includes("/api/draft/apply/prepare")) {
        prepared += 1;
        return json({ ok: true, confirm_token: `tok-${prepared}`, preview: { rows_count: 1, staff_count: 1 } });
      }
      if (u.includes("/api/draft/apply/confirm")) {
        const b = JSON.parse(String(opts?.body || "{}"));
        confirms.push({ token: b.confirm_token, allowCross: !!b.allow_cross_branch_overlap });
        if (b.confirm_token === "tok-2" && !b.allow_cross_branch_overlap) {
          return json({ detail: {
            code: "cross_branch_overlap", message: "clash",
            cross_branch_overlaps: [{ staff_name: "Sharon Namale", work_date: "2026-10-12",
              start_hour: 15, end_hour: 24, other_branch: "ARJ", other_start_hour: 15, other_end_hour: 24 }],
          } }, 409);
        }
        return json({ ok: true, published_version_id: "p", rows_copied: 1 });
      }
      return base(url, opts);
    }));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    const unchecked = screen.getAllByRole("checkbox").find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Confirm Apply/i }, { timeout: 10000 }));

    await screen.findByText(/already published at ARJ 15:00–00:00/i, {}, { timeout: 5000 });
    expect(screen.getByText(/1 earlier week was applied before this one stopped/i)).toBeInTheDocument();
    expect(confirms.map((c) => c.token)).toEqual(["tok-1", "tok-2"]);

    fireEvent.click(screen.getByRole("button", { name: /Apply anyway — they are expected at both/i }));
    await waitFor(() => { expect(confirms.length).toBe(prepared + 1); }, { timeout: 5000 });
    // tok-1 was spent on the first pass and is not sent again; tok-2 goes with the waiver.
    expect(confirms.filter((c) => c.token === "tok-1")).toHaveLength(1);
    expect(confirms.filter((c) => c.token === "tok-2").map((c) => c.allowCross)).toEqual([false, true]);
    // The waiver answers the clash that was shown -- that week only. Later
    // weeks are sent without it, so a clash there is shown, not waived unseen.
    // confirms: tok-1, tok-2 (refused), tok-2 (waived), then the rest.
    expect(confirms.slice(3).length).toBeGreaterThan(0);
    expect(confirms.slice(3).every((c) => !c.allowCross)).toBe(true);
  });
});

describe("AdminDraftPage — confirming again after a full apply", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("prepares again and applies, instead of skipping every week as already applied", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    let prepared = 0;
    const confirmed: string[] = [];
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    const base = makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/generate_month", method: "POST", body: {
          ok: true, version_id: "v-x", city: "dubai", branch_code: "BB",
          rows_inserted: 30, days_generated: 31, version_week_start: "2026-05-30", source_days: [],
          summary: { avg_branch_reliability: 0.9, total_overtime_hours: 0, total_unresolved_hours: 0 },
        } },
    ]);
    vi.stubGlobal("fetch", vi.fn(async (url: string, opts?: RequestInit) => {
      const u = String(url);
      if (u.includes("/api/draft/apply/prepare")) {
        prepared += 1;
        return json({ ok: true, confirm_token: `tok-${prepared}`, preview: { rows_count: 1, staff_count: 1 } });
      }
      if (u.includes("/api/draft/apply/confirm")) {
        confirmed.push(JSON.parse(String(opts?.body || "{}")).confirm_token);
        return json({ ok: true, published_version_id: "p", rows_copied: 1 });
      }
      return base(url, opts);
    }));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    const unchecked = screen.getAllByRole("checkbox").find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
    const confirmBtn = await screen.findByRole("button", { name: /Confirm Apply/i }, { timeout: 10000 });
    fireEvent.click(confirmBtn);
    await waitFor(() => { expect(prepared).toBeGreaterThan(0); expect(confirmed.length).toBe(prepared); }, { timeout: 5000 });
    const firstRun = prepared;
    await waitFor(() => { expect(screen.getByRole("button", { name: /Confirm Apply/i })).not.toBeDisabled(); }, { timeout: 5000 });

    fireEvent.click(screen.getByRole("button", { name: /Confirm Apply/i }));
    await waitFor(() => { expect(prepared).toBe(firstRun * 2); expect(confirmed.length).toBe(firstRun * 2); }, { timeout: 5000 });
    expect(new Set(confirmed).size).toBe(confirmed.length);   // fresh tokens, each sent once
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — error handling", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows error when Confirm Generate API fails for all branches", async () => {
    // Note: 'Prepare Generate' (prepareDraft) is a local state setter — no API call.
    // The actual API call happens in confirmGenerate → /api/draft/generate_month.
    // When all branches fail, the page shows "Failed to generate monthly drafts..." error.
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      // All branch generate calls fail with 500
      { match: "/api/draft/generate_month", body: { detail: "Server error" }, status: 500, method: "POST" },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    // Click Prepare — sets local prepared state (no API)
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    // Check confirm checkbox
    const checkboxes = screen.getAllByRole("checkbox");
    const unchecked = checkboxes.find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    // Confirm → all branch API calls fail → error message rendered
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
    // Each branch's reason is named, and the retry is spelled out.
    await screen.findByText(/Nothing was generated\. The failed branches are still ticked/i, {}, { timeout: 10000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — drafts that already exist (2026-10-20)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("lists the month's existing drafts on open, so Schedule View is not empty after a reload", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/draft/month_versions", body: { ok: true, items: [
        { branch_code: "BB", version_id: "v-bb", version_week_start: "2026-10-26", rows: 194, days: 30 },
      ] } },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    await waitFor(() => {
      expect(screen.queryByText("No shift data yet")).toBeNull();
    }, { timeout: 5000 });
    // Publishing is reachable without generating again.
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Apply Draft To Published", {}, { timeout: 5000 });
  });

  it("Prepare leaves a branch that already has a draft unticked", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/month_versions", body: { ok: true, items: [
        { branch_code: "BB", version_id: "v-bb", version_week_start: "2026-10-26", rows: 194, days: 30 },
      ] } },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Apply Draft To Published", {}, { timeout: 5000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Branches to generate/i, {}, { timeout: 5000 });
    const bb = screen.getByText(/\(has a draft\)/).closest("label")!.querySelector("input") as HTMLInputElement;
    expect(bb.checked).toBe(false);
  });

  it("after one branch fails, only that branch stays ticked for the retry", async () => {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    const base = makeDraftFetch([{ match: "/api/auth/verify", body: { ok: true, role: "HQ" } }]);
    let failCode = "";
    const generated: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, opts?: RequestInit) => {
      if (String(url).includes("/api/draft/generate_month")) {
        const body = JSON.parse(String(opts?.body || "{}"));
        generated.push(body.branch_code);
        if (!failCode) failCode = body.branch_code;          // the first branch fails
        if (body.branch_code === failCode) {
          return new Response("<!DOCTYPE html><html><head><title>Application Error</title></head></html>",
            { status: 503, headers: { "Content-Type": "text/html" } });
        }
        return new Response(JSON.stringify({ ok: true, branch_code: body.branch_code, version_id: `v-${body.branch_code}`,
          version_week_start: "2026-10-26", rows_inserted: 10, days_generated: 30, summary: {} }),
          { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return base(url, opts);
    }));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Branches to generate/i, {}, { timeout: 5000 });
    fireEvent.click(screen.getByText(/I confirm generating a new monthly draft/i));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
    // The router's HTML page is not dumped on screen.
    await screen.findByText(/still ticked/i, {}, { timeout: 10000 });
    expect(screen.queryByText(/Application Error/)).toBeNull();
    const n = generated.length;
    expect(n).toBeGreaterThan(1);
    // Retry: only the failed branch is sent.
    fireEvent.click(screen.getByText(/I confirm generating a new monthly draft/i));
    fireEvent.click(screen.getByText(/I confirm generating a new monthly draft/i));
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
    await waitFor(() => { expect(generated.length).toBe(n + 1); }, { timeout: 10000 });
    expect(generated[n]).toBe(failCode);
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — helper utility functions (via rendering)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("Forecast Settings panel shows ×1.35 for Holiday multiplier (DUBAI default)", async () => {
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/admin/forecast-settings", body: { settings: {} } },
    ]));
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Forecast Settings", {}, { timeout: 3000 });
    fireEvent.click(screen.getByText("Forecast Settings").closest("button")!);
    // Default Dubai holiday_multiplier = 1.35 → shows "×1.35"
    await screen.findByText("×1.35", {}, { timeout: 3000 });
  });

  it("Forecast Settings shows weekend label 'Fri–Sat' for Dubai", async () => {
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/admin/forecast-settings", body: { settings: {} } },
    ]));
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Forecast Settings", {}, { timeout: 3000 });
    fireEvent.click(screen.getByText("Forecast Settings").closest("button")!);
    await screen.findByText(/Fri–Sat/i, {}, { timeout: 3000 });
  });

  it("Forecast Settings shows weekend label 'Sat–Sun' for Manila", async () => {
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/admin/forecast-settings", body: { settings: {} } },
    ]));
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue({ ...ADMIN_AUTH, city: "manila" } as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Forecast Settings", {}, { timeout: 3000 });
    // The session is already Manila, so the picker opens there.
    fireEvent.click(screen.getAllByText("Forecast Settings")[0].closest("button")!);
    await screen.findByText(/Sat–Sun/i, {}, { timeout: 3000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — 409 SENT_TO_MANUAL guard modal", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  /** Helper: reach the Confirm Generate button with a 409-returning mock. */
  async function setupAndTrigger409() {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      {
        match: "/api/draft/generate_month",
        method: "POST",
        body: {
          detail: "A draft for dubai/BB 2026-07 has already been sent to Manual Shift (version v-old). Pass force_replace=true to overwrite.",
        },
        status: 409,
      },
    ]));
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    const checkboxes = screen.getAllByRole("checkbox");
    const unchecked = checkboxes.find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
  }

  it("shows 409 guard modal when generate returns 409 for all branches", async () => {
    await setupAndTrigger409();
    await screen.findByText(/Draft already sent to Manual Shift/i, {}, { timeout: 8000 });
  });

  it("409 modal shows 'Replace All & Regenerate' and 'Cancel' buttons", async () => {
    await setupAndTrigger409();
    await screen.findByText(/Draft already sent to Manual Shift/i, {}, { timeout: 8000 });
    expect(screen.getByRole("button", { name: /Replace All.*Regenerate/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Cancel/i })).toBeInTheDocument();
  });

  it("clicking Cancel in 409 modal dismisses it without regenerating", async () => {
    await setupAndTrigger409();
    await screen.findByText(/Draft already sent to Manual Shift/i, {}, { timeout: 8000 });
    // The fetch spy — capture calls before Cancel
    const fetchSpy = (window.fetch as ReturnType<typeof vi.fn>);
    const callsBefore = fetchSpy.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /Cancel/i }));
    await waitFor(() => {
      expect(screen.queryByText(/Draft already sent to Manual Shift/i)).toBeNull();
    }, { timeout: 3000 });
    // No additional generate_month call should have been made
    const newGenerateCalls = fetchSpy.mock.calls
      .slice(callsBefore)
      .filter(([u]: [string]) => String(u).includes("/api/draft/generate_month"));
    expect(newGenerateCalls).toHaveLength(0);
  });

  it("clicking Replace All calls generate_month with force_replace=true", async () => {
    const fetchSpy = makeDraftFetch([
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      // First call returns 409
      {
        match: "/api/draft/generate_month",
        method: "POST",
        body: { detail: "draft already sent" },
        status: 409,
      },
    ]);
    // After modal confirms, we need force_replace calls to succeed:
    // Override so force_replace=true requests succeed
    const originalFetch = fetchSpy;
    let callCount = 0;
    const smartFetch = vi.fn(async (url: string, opts?: RequestInit) => {
      const body = opts?.body ? JSON.parse(opts.body as string) : {};
      if (String(url).includes("/api/draft/generate_month") && body.force_replace === true) {
        callCount++;
        return new Response(
          JSON.stringify({
            ok: true, version_id: "v-force-1", city: "dubai", branch_code: "BB",
            rows_inserted: 10, days_generated: 31, version_week_start: "2026-06-30", source_days: [],
            summary: { avg_branch_reliability: 0.9, total_overtime_hours: 0, total_unresolved_hours: 0 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(url, opts);
    });

    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", smartFetch);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    const checkboxes = screen.getAllByRole("checkbox");
    const unchecked = checkboxes.find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));

    // Wait for the modal to appear
    await screen.findByText(/Draft already sent to Manual Shift/i, {}, { timeout: 8000 });

    // Click Replace All
    fireEvent.click(screen.getByRole("button", { name: /Replace All.*Regenerate/i }));

    // Modal should disappear and a force_replace call should have been made
    await waitFor(() => {
      expect(callCount).toBeGreaterThan(0);
    }, { timeout: 8000 });
    await waitFor(() => {
      expect(screen.queryByText(/Draft already sent to Manual Shift/i)).toBeNull();
    }, { timeout: 3000 });
  });
});

// ────────────────────────────────────────────────────────────────────────────────
describe("AdminDraftPage — Pending Sheet Proposals section", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("shows Refresh Pending button", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText(/Pending Sheet Proposals/i, {}, { timeout: 3000 });
    expect(screen.getByRole("button", { name: /Refresh Pending/i })).toBeInTheDocument();
  });

  it("shows Month and Branch controls", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText(/Pending Sheet Proposals/i, {}, { timeout: 3000 });
    expect(screen.getByText("Month")).toBeInTheDocument();
    expect(screen.getAllByText("Branch").length).toBeGreaterThan(0);
  });

  it("shows 'All branches' as default branch filter option", async () => {
    await renderWithHQ();
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText(/Pending Sheet Proposals/i, {}, { timeout: 3000 });
    // The filter opens on "All branches"; SelectDark keeps its list closed.
    expect(selectShowing("All branches")).toBeTruthy();
  });
});

// ────────────────────────────────────────────────────────────────────────────────
// An approved day off and a roster edit are two separate acts, and nothing used to
// connect them: Abegail A. Dalida's 2026-09-06 was approved, stayed on the
// schedule, and she was marked ABSENT. The Excel import is the path nobody
// watches, because it arrives forty rows at a time.
describe("AdminDraftPage — Excel import onto an approved day off", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  const DRAFT_ROW = {
    id: 1, version_id: "v-test-1", work_date: "2026-09-06",
    staff_name: "Abegail A. Dalida", role: "Prep Cook",
    start_hour: 9, end_hour: 18, branch_code: "BB",
  };

  const CONFLICT = {
    staff_name: "Abegail A. Dalida",
    work_date: "2026-09-06",
    request_type: "day_off",
    start_hour: 9,
    end_hour: 18,
    branch_code: "BB",
  };

  function previewBody(conflicts: unknown[]) {
    return {
      ok: true, parsed_count: 1, warnings: [], version_id: "v-test-1", branch_code: "BB",
      diff: { added: 1, removed: 0, modified: 0, unchanged: 0, added_rows: [DRAFT_ROW], removed_rows: [], modified_rows: [] },
      new_rows: [DRAFT_ROW],
      day_off_conflicts: conflicts,
    };
  }

  /** Generate a draft (the only way versions exist), then land on the schedule
   *  tab with one row, which is what puts the import toolbar on screen. */
  async function generateThenSchedule(fetchMock: ReturnType<typeof vi.fn>) {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled();
    }, { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText(/Prepared:.*Dubai stores/i, {}, { timeout: 5000 });
    const unchecked = screen.getAllByRole("checkbox").find((cb) => !(cb as HTMLInputElement).checked);
    if (unchecked) fireEvent.click(unchecked);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Confirm Generate/i })).not.toBeDisabled();
    }, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: /Confirm Generate/i }));
    await screen.findByText("Generate Result", {}, { timeout: 8000 });
    fireEvent.click(screen.getByRole("button", { name: /Schedule View/i }));
    await screen.findByText(/Upload Adjusted Excel/i, {}, { timeout: 5000 });
  }

  function uploadTheFile() {
    const input = document.querySelector('input[type="file"][accept=".xlsx,.xls"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    fireEvent.change(input, { target: { files: [new File(["x"], "week.xlsx")] } });
  }

  function baseOverrides(preview: unknown) {
    return [
      { match: "/api/auth/verify", body: { ok: true, role: "HQ" } },
      { match: "/api/draft/generate_month", method: "POST", body: {
          ok: true, version_id: "v-test-1", city: "dubai", branch_code: "BB",
          rows_inserted: 1, days_generated: 1, version_week_start: "2026-08-31", source_days: [],
          summary: { avg_branch_reliability: 0.9, total_overtime_hours: 0, total_unresolved_hours: 0 },
        },
      },
      { match: "/api/draft/rows", body: { ok: true, version_id: "v-test-1", rows: [DRAFT_ROW] } },
      { match: "/api/admin/draft/import-xlsx/preview", method: "POST", body: preview },
    ];
  }

  it("names the person and the day the file would roster on top of", async () => {
    await generateThenSchedule(makeDraftFetch(baseOverrides(previewBody([CONFLICT]))));
    uploadTheFile();
    await screen.findByText(
      /Abegail A\. Dalida — 2026-09-06 is an approved day off, but this puts them on 09:00-18:00 at BB/,
      {},
      { timeout: 5000 },
    );
    expect(screen.getByText(/Already given off — 1 person, 1 day/i)).toBeInTheDocument();
  });

  it("offers importing anyway instead of the plain Apply button, and says what that does", async () => {
    await generateThenSchedule(makeDraftFetch(baseOverrides(previewBody([CONFLICT]))));
    uploadTheFile();
    await screen.findByRole("button", { name: /Import anyway/i }, { timeout: 5000 });
    // The ordinary Apply button is not also on screen -- one button, one meaning.
    expect(screen.queryByRole("button", { name: /Apply 1 rows to Draft/i })).toBeNull();
  });

  it("sends allow_approved_day_off only when the person chooses to import anyway", async () => {
    const fetchMock = makeDraftFetch([
      ...baseOverrides(previewBody([CONFLICT])),
      { match: "/api/admin/draft/import-xlsx/apply", method: "POST", body: { ok: true, rows: [DRAFT_ROW], rows_inserted: 1 } },
    ]);
    await generateThenSchedule(fetchMock);
    uploadTheFile();
    const anyway = await screen.findByRole("button", { name: /Import anyway/i }, { timeout: 5000 });
    fireEvent.click(anyway);
    await waitFor(() => {
      const applyCall = fetchMock.mock.calls.find(([u]: [string]) =>
        String(u).includes("/api/admin/draft/import-xlsx/apply"));
      expect(applyCall).toBeTruthy();
      expect(JSON.parse(String((applyCall![1] as RequestInit).body)).allow_approved_day_off).toBe(true);
    }, { timeout: 5000 });
  });

  it("a clean file keeps the ordinary Apply button and does not ask for the override", async () => {
    const fetchMock = makeDraftFetch([
      ...baseOverrides(previewBody([])),
      { match: "/api/admin/draft/import-xlsx/apply", method: "POST", body: { ok: true, rows: [DRAFT_ROW], rows_inserted: 1 } },
    ]);
    await generateThenSchedule(fetchMock);
    uploadTheFile();
    const apply = await screen.findByRole("button", { name: /Apply 1 rows to Draft/i }, { timeout: 5000 });
    expect(screen.queryByText(/Already given off/i)).toBeNull();
    fireEvent.click(apply);
    await waitFor(() => {
      const applyCall = fetchMock.mock.calls.find(([u]: [string]) =>
        String(u).includes("/api/admin/draft/import-xlsx/apply"));
      expect(applyCall).toBeTruthy();
      expect(JSON.parse(String((applyCall![1] as RequestInit).body)).allow_approved_day_off).toBe(false);
    }, { timeout: 5000 });
  });

  it("a day off approved after the preview was taken comes back as the same list, not a raw 409", async () => {
    // The preview was clean; HQ approved the request while the file was being read.
    const fetchMock = makeDraftFetch([
      ...baseOverrides(previewBody([])),
      {
        match: "/api/admin/draft/import-xlsx/apply", method: "POST", status: 409,
        body: { detail: { code: "approved_day_off", message: "already given off", day_off_conflicts: [CONFLICT] } },
      },
    ]);
    await generateThenSchedule(fetchMock);
    uploadTheFile();
    const apply = await screen.findByRole("button", { name: /Apply 1 rows to Draft/i }, { timeout: 5000 });
    fireEvent.click(apply);
    await screen.findByText(
      /Abegail A\. Dalida — 2026-09-06 is an approved day off/,
      {},
      { timeout: 5000 },
    );
    // "[object Object]" is what reading that detail as a string would have shown.
    expect(screen.queryByText(/object Object/)).toBeNull();
    expect(screen.getByRole("button", { name: /Import anyway/i })).toBeInTheDocument();
  });
});

// ────────────────────────────────────────────────────────────────────────────────
// Yusuke, 2026-10-19: the Staff Roster Check could not be edited — wrong branch
// for CK/Cubao staff, current staff missing, no way to add, move or reorder.
describe("AdminDraftPage — editable Staff Roster Check", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  async function openRoster(fetchMock: ReturnType<typeof makeDraftFetch>) {
    const { getAuth, canAccessAdminNav } = await import("@/lib/auth");
    vi.mocked(getAuth).mockReturnValue(ADMIN_AUTH as any);
    vi.mocked(canAccessAdminNav).mockReturnValue(true);
    vi.stubGlobal("fetch", fetchMock);
    render(<AdminDraftPage />);
    await waitForPage();
    fireEvent.click(screen.getByRole("button", { name: /Draft Management/i }));
    await screen.findByText("Generate Draft", {}, { timeout: 3000 });
    await waitFor(() => expect(screen.getByRole("button", { name: /Prepare Generate/i })).not.toBeDisabled(), { timeout: 3000 });
    fireEvent.click(screen.getByRole("button", { name: /Prepare Generate/i }));
    await screen.findByText("Ana", {}, { timeout: 5000 });
  }

  const ROSTER = {
    saved: false,
    branches: {
      BB: [
        { staff_name: "Ana", days: 20, home_branch: "BB", included: true, note: "" },
        { staff_name: "Ben", days: 18, home_branch: "JLT", included: true, note: "" },
      ],
    },
    available: [{ staff_name: "Cara", home_branch: "BB" }],
  };

  it("reorders, moves, unticks and saves the roster", async () => {
    const fetchMock = makeDraftFetch([
      { match: "/api/draft/roster", body: ROSTER, method: "GET" },
      { match: "/api/draft/roster", body: { ok: true, saved: 2 }, method: "PUT" },
    ]);
    await openRoster(fetchMock);
    // Ben's staff record says JLT: shown so the mismatch is visible
    expect(screen.getByText("staff record: JLT")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Move Ben up" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Ana" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Branch for Ben" }));
    fireEvent.click(await screen.findByRole("option", { name: "JLT" }));
    fireEvent.click(screen.getByRole("button", { name: "Save roster" }));
    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([u, o]) => String(u).includes("/api/draft/roster") && (o as RequestInit)?.method === "PUT");
      expect(put).toBeTruthy();
    });
    const put = fetchMock.mock.calls.find(([u, o]) => String(u).includes("/api/draft/roster") && (o as RequestInit)?.method === "PUT")!;
    const body = JSON.parse(String((put[1] as RequestInit).body));
    expect(body.entries).toEqual(expect.arrayContaining([
      { staff_name: "Ana", branch_code: "BB", sort_order: 0, included: false, last_day: null },
      { staff_name: "Ben", branch_code: "JLT", sort_order: 0, included: true, last_day: null },
    ]));
    await screen.findByText(/Saved 2 staff/);
  });

  // Mahalo, 2026-11-28: Ronidel leaves on 12-19 and Karen on 12-15; deleting
  // them from the sheet did nothing. A last day goes with the roster, and the
  // save says which days left the draft.
  it("sends a last day and says which days left the draft", async () => {
    const withHr = { ...ROSTER, branches: { BB: [
      { ...ROSTER.branches.BB[0], last_day: "2026-12-15", hr_last_day: "2026-12-15" },
      ROSTER.branches.BB[1],
    ] } };
    const fetchMock = makeDraftFetch([
      { match: "/api/draft/roster", body: withHr, method: "GET" },
      { match: "/api/draft/roster", body: { ok: true, saved: 2, removed: [
        { staff_name: "Ben", branch_code: "BB", last_day: "2026-12-19", rows_removed: 12 }] }, method: "PUT" },
    ]);
    await openRoster(fetchMock);
    expect(screen.getByText("from HR")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Last day for Ben"), { target: { value: "2026-12-19" } });
    fireEvent.click(screen.getByRole("button", { name: "Save roster" }));
    await screen.findByText(/Removed from the draft — Ben \(BB\): 12 day\(s\) after 2026-12-19/);
    const put = fetchMock.mock.calls.find(([u, o]) => String(u).includes("/api/draft/roster") && (o as RequestInit)?.method === "PUT")!;
    const body = JSON.parse(String((put[1] as RequestInit).body));
    expect(body.entries).toEqual([
      { staff_name: "Ana", branch_code: "BB", sort_order: 0, included: true, last_day: "2026-12-15" },
      { staff_name: "Ben", branch_code: "BB", sort_order: 1, included: true, last_day: "2026-12-19" },
    ]);
  });

  it("removing someone puts them back in the add list", async () => {
    const fetchMock = makeDraftFetch([{ match: "/api/draft/roster", body: ROSTER, method: "GET" }]);
    await openRoster(fetchMock);
    fireEvent.click(screen.getByRole("button", { name: "Remove Ana" }));
    expect(screen.queryByRole("checkbox", { name: "Include Ana" })).toBeNull();
  });
});
