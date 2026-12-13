// tests/admin/procurement/procurement-new-pages.test.tsx
// Tests for 4 procurement pages changed/added in this session:
//   - admin/procurement/page.tsx (root)
//   - price-checks/page.tsx
//   - risk-lab/page.tsx
//   - invoices/page.tsx

import React from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

// ── lucide-react ───────────────────────────────────────────────────────────────
const _icon = () => null;
vi.mock("lucide-react", async () =>
  (await import("#tests/lucide-mock")).lucideMock({
  AlertCircle: _icon, AlertTriangle: _icon, ArrowDown: _icon, ArrowLeft: _icon,
  ArrowUp: _icon, ArrowUpDown: _icon, BarChart3: _icon, Building2: _icon,
  Camera: _icon, CheckCircle: _icon, CheckCircle2: _icon, ChevronDown: _icon,
  ChevronRight: _icon, ChevronUp: _icon, Database: _icon, Download: _icon,
  ExternalLink: _icon, Inbox: _icon, Minus: _icon, Package: _icon, Plus: _icon,
  RefreshCw: _icon, Save: _icon, ScrollText: _icon, Search: _icon, Send: _icon,
  ShieldAlert: _icon, ShieldCheck: _icon, ShoppingCart: _icon, SquarePen: _icon,
  Tag: _icon, TrendingDown: _icon, TrendingUp: _icon, TriangleAlert: _icon,
  Upload: _icon, X: _icon,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/procurement",
  useParams: () => ({}),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, className }: any) => <a href={href} className={className}>{children}</a>,
}));

vi.mock("framer-motion", () => ({
  motion: { div: ({ children, ...p }: any) => <div {...p}>{children}</div> },
  AnimatePresence: ({ children }: any) => <>{children}</>,
}));

vi.mock("@/components/DatePicker", () => ({
  default: ({ value, onChange }: any) =>
    <input type="date" value={value} onChange={(e) => onChange(e.target.value)} />,
}));

vi.mock("@/components/MonthPicker", () => ({
  default: ({ value, onChange }: any) =>
    <input type="month" value={value} onChange={(e) => onChange(e.target.value)} />,
}));

vi.mock("@/components/DateRangePicker", () => ({
  default: ({ onFromChange, onToChange }: any) => <div data-testid="date-range-picker" />,
}));

vi.mock("@/components/ProcurementTabs", () => ({
  default: () => <div data-testid="procurement-tabs">ProcurementTabs</div>,
}));

vi.mock("@/components/ProcurementSessionBar", () => ({
  default: () => <div data-testid="session-bar">ProcurementSessionBar</div>,
}));

// ── Auth mock ──────────────────────────────────────────────────────────────────
let mockAuthReturn: any = null;

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getAuth: vi.fn(() => mockAuthReturn),
    refreshAuthFromApi: vi.fn(async () => mockAuthReturn),
    setAuth: vi.fn(),
    hasPermission: vi.fn(() => false),
  };
});

// ── procurementClient mock ─────────────────────────────────────────────────────
let mockProcurementJson = vi.fn(async () => ({ rows: [] }));

vi.mock("@/lib/procurementClient", () => ({
  procurementJson: (...args: any[]) => (mockProcurementJson as any)(...args),
  defaultProcurementName: vi.fn(() => "Jay"),
  defaultProcurementPin: vi.fn(() => "1234"),
  procurementTokenHeaders: vi.fn(async () => ({ Authorization: "Bearer tok" })),
  saveProcurementSession: vi.fn(),
  clearProcurementSession: vi.fn(),
}));

// ── Auth fixtures ──────────────────────────────────────────────────────────────
const HQ_AUTH = { accessToken: "tok", role: "HQ", city: "manila", staffName: "Jay", permissions: ["*"], pin: "1234" };
const DUBAI_AUTH = { accessToken: "tok", role: "DUBAI_MANAGEMENT", city: "dubai", staffName: "Ahmed", permissions: [], pin: "5678" };
const NO_AUTH = { accessToken: "tok", role: "STAFF", city: "manila", staffName: "Bob", permissions: [], pin: "" };

// ── global.fetch helper ────────────────────────────────────────────────────────
function makeFetch(body: unknown = { rows: [], summary: null }, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

// ════════════════════════════════════════════════════════════════════════════════
// Root AdminProcurementPage
// ════════════════════════════════════════════════════════════════════════════════
describe("AdminProcurementPage (root)", () => {
  let Page: React.ComponentType;

  beforeEach(async () => {
    vi.resetModules();
    vi.mock("@/lib/auth", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/auth")>();
      return {
        ...actual,
        getAuth: vi.fn(() => mockAuthReturn),
        refreshAuthFromApi: vi.fn(async () => mockAuthReturn),
        setAuth: vi.fn(),
        hasPermission: vi.fn(() => false),
      };
    });
    vi.mock("@/lib/procurementClient", () => ({
      procurementJson: (...args: any[]) => (mockProcurementJson as any)(...args),
      defaultProcurementName: vi.fn(() => "Jay"),
      defaultProcurementPin: vi.fn(() => "1234"),
      procurementTokenHeaders: vi.fn(async () => ({ Authorization: "Bearer tok" })),
      saveProcurementSession: vi.fn(),
      clearProcurementSession: vi.fn(),
    }));
    const mod = await import("@/app/admin/procurement/page");
    Page = mod.default;
    mockProcurementJson = vi.fn(async () => ({ rows: [] }));
    // Default: fetch succeeds with empty data
    global.fetch = makeFetch({ rows: [], summary: null });
  });

  it("shows access denied for NO_AUTH user", async () => {
    mockAuthReturn = NO_AUTH;
    render(<Page />);
    await screen.findByText(/Procurement Control is only available to authorized admin roles/i);
  });

  it("renders 'Procurement Control' heading for HQ_AUTH", async () => {
    mockAuthReturn = HQ_AUTH;
    global.fetch = makeFetch({ rows: [], summary: null });
    render(<Page />);
    await screen.findByText("Procurement Control");
  });

  it("shows 'No requests.' when fetch returns empty rows", async () => {
    mockAuthReturn = HQ_AUTH;
    global.fetch = makeFetch({ rows: [], summary: null });
    render(<Page />);
    await screen.findByText("No requests.");
  });

  it("shows KPI labels in cards section", async () => {
    mockAuthReturn = HQ_AUTH;
    global.fetch = makeFetch({ rows: [], summary: null });
    render(<Page />);
    // Wait for Procurement Control heading (page is allowed and rendered)
    await screen.findByText("Procurement Control");
    // All four KPI card labels should be present (may be multiple "Requests" elements)
    const allElements = screen.getAllByText("Requests");
    expect(allElements.length).toBeGreaterThan(0);
    expect(screen.getByText("Approval Inbox")).toBeInTheDocument();
    expect(screen.getByText("Open Exceptions")).toBeInTheDocument();
    expect(screen.getByText("Staff Count")).toBeInTheDocument();
  });
});

// ════════════════════════════════════════════════════════════════════════════════
// ProcurementPriceChecksPage
// ════════════════════════════════════════════════════════════════════════════════
describe("ProcurementPriceChecksPage", () => {
  let Page: React.ComponentType;

  beforeEach(async () => {
    vi.resetModules();
    vi.mock("@/lib/auth", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/auth")>();
      return {
        ...actual,
        getAuth: vi.fn(() => mockAuthReturn),
        refreshAuthFromApi: vi.fn(async () => mockAuthReturn),
        setAuth: vi.fn(),
        hasPermission: vi.fn(() => false),
      };
    });
    vi.mock("@/lib/procurementClient", () => ({
      procurementJson: (...args: any[]) => (mockProcurementJson as any)(...args),
      defaultProcurementName: vi.fn(() => "Jay"),
      defaultProcurementPin: vi.fn(() => "1234"),
      procurementTokenHeaders: vi.fn(async () => ({ Authorization: "Bearer tok" })),
      saveProcurementSession: vi.fn(),
      clearProcurementSession: vi.fn(),
    }));
    const mod = await import("@/app/admin/procurement/price-checks/page");
    Page = mod.default;
    mockProcurementJson = vi.fn(async () => ({ rows: [], variances: [], changes: [] }));
  });

  it("shows access denied for NO_AUTH user", async () => {
    mockAuthReturn = NO_AUTH;
    render(<Page />);
    await screen.findByText(/Supplier Price Checks are only available to authorized admin roles/i);
  });

  it("renders without error for HQ_AUTH", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    // Should not show access denied
    await waitFor(() => {
      expect(screen.queryByText(/only available to authorized admin roles/i)).toBeNull();
    });
  });

  it("shows tab button '① Invoice vs PO Variance'", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    await screen.findByText(/① Invoice vs PO Variance/i);
  });

  it("shows tab button '② Price Change History'", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    await screen.findByText(/② Price Change History/i);
  });
});

// ════════════════════════════════════════════════════════════════════════════════
// ProcurementRiskLabPage
// ════════════════════════════════════════════════════════════════════════════════
describe("ProcurementRiskLabPage", () => {
  let Page: React.ComponentType;

  beforeEach(async () => {
    vi.resetModules();
    vi.mock("@/lib/auth", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/auth")>();
      return {
        ...actual,
        getAuth: vi.fn(() => mockAuthReturn),
        refreshAuthFromApi: vi.fn(async () => mockAuthReturn),
        setAuth: vi.fn(),
        hasPermission: vi.fn(() => false),
      };
    });
    vi.mock("@/lib/procurementClient", () => ({
      procurementJson: (...args: any[]) => (mockProcurementJson as any)(...args),
      defaultProcurementName: vi.fn(() => "Jay"),
      defaultProcurementPin: vi.fn(() => "1234"),
      procurementTokenHeaders: vi.fn(async () => ({ Authorization: "Bearer tok" })),
      saveProcurementSession: vi.fn(),
      clearProcurementSession: vi.fn(),
    }));
    const mod = await import("@/app/admin/procurement/risk-lab/page");
    Page = mod.default;
    mockProcurementJson = vi.fn(async () => ({ rows: [] }));
  });

  it("shows access denied for NO_AUTH user", async () => {
    mockAuthReturn = NO_AUTH;
    render(<Page />);
    await screen.findByText(/Risk Lab is only available to authorized admin roles/i);
  });

  it("renders 'Risk Lab' heading for HQ_AUTH", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    await screen.findByText("Risk Lab");
  });

  it("shows 'Risk Threshold Settings' section", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    await screen.findByText("Risk Threshold Settings");
  });

  it("shows error when procurementJson throws", async () => {
    mockAuthReturn = HQ_AUTH;
    mockProcurementJson = vi.fn(async () => { throw new Error("Risk Lab load error"); });
    render(<Page />);
    await screen.findByText("Risk Lab load error");
  });
});

// ════════════════════════════════════════════════════════════════════════════════
// ProcurementInvoicesPage
// ════════════════════════════════════════════════════════════════════════════════
describe("ProcurementInvoicesPage", () => {
  let Page: React.ComponentType;

  beforeEach(async () => {
    vi.resetModules();
    vi.mock("@/lib/auth", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/auth")>();
      return {
        ...actual,
        getAuth: vi.fn(() => mockAuthReturn),
        refreshAuthFromApi: vi.fn(async () => mockAuthReturn),
        setAuth: vi.fn(),
        hasPermission: vi.fn(() => false),
      };
    });
    vi.mock("@/lib/procurementClient", () => ({
      procurementJson: (...args: any[]) => (mockProcurementJson as any)(...args),
      defaultProcurementName: vi.fn(() => "Jay"),
      defaultProcurementPin: vi.fn(() => "1234"),
      procurementTokenHeaders: vi.fn(async () => ({ Authorization: "Bearer tok" })),
      saveProcurementSession: vi.fn(),
      clearProcurementSession: vi.fn(),
    }));
    const mod = await import("@/app/admin/procurement/invoices/page");
    Page = mod.default;
    mockProcurementJson = vi.fn(async () => ({ rows: [], quality_summary: null }));
  });

  it("shows access denied for NO_AUTH user", async () => {
    mockAuthReturn = NO_AUTH;
    render(<Page />);
    await screen.findByText(/Invoice Hub is only available to authorized procurement admin roles/i);
  });

  it("renders 'Supplier Invoice Hub' heading for HQ_AUTH", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    await screen.findByText("Supplier Invoice Hub");
  });

  it("shows 'Valid Data' tab button", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    await screen.findByText(/Valid Data/i);
  });

  it("shows 'Problem Data' tab button", async () => {
    mockAuthReturn = HQ_AUTH;
    render(<Page />);
    await screen.findByText(/Problem Data/i);
  });

  it("shows the photo an invoice was registered from, and which photo is the rejected copy (Kanan, 2026-12-14)", async () => {
    mockAuthReturn = { ...HQ_AUTH, city: "dubai" };
    const ROW = { id: 1, market: "dubai", invoice_no: "SLI484517", invoice_date: "2026-11-09", supplier_name: "SUNBERRY",
      currency: "AED", invoice_amount: 387.58, line_count: 12, quantity_total: 36.9, updated_at: "2026-12-12 16:01",
      branch: "Arjan", po_number: "5937", photo_count: 1 };
    mockProcurementJson = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.startsWith("/api/admin/procurement/invoices?")) return { rows: [ROW], total: 1, total_amount: 387.58 };
      if (u.includes("/invoices/photo?")) return {
        photo: "data:image/jpeg;base64,AAAA", showing: "drive_invoices:7351", linked: true, linked_count: 1,
        photo_file_name: "2026-11-09_SLI484517.jpg", from_inbox: true, inbox_row: 7351, inbox_status: "approved",
        inbox_reviewed_by: "Caila Macararanga", inbox_reviewed_at: "2026-11-10 16:17:07",
        candidates: [
          { source: "drive_invoices:7351", read_invoice_no: "SLI484517", read_amount: 387.58, photo_date: "2026-11-09",
            linked: true, derived: true, number_matches: true, inbox_row: 7351, inbox_status: "approved" },
          { source: "drive_invoices:7388", read_invoice_no: "SLI484517", read_amount: 387.58, photo_date: "2026-11-09",
            number_matches: true, inbox_row: 7388, inbox_status: "rejected", duplicate_of: 7351 },
        ] };
      if (u.includes("invoice-detail")) return { market: "dubai", invoice_no: "SLI484517", summary: {}, lines: [] };
      return { rows: [] };
    }) as any;
    render(<Page />);
    expect(await screen.findByText(/📎 photo/)).toBeTruthy();
    fireEvent.click(screen.getAllByText("SLI484517")[0]);
    const badge = await screen.findByTestId("photo-from-inbox");
    expect(badge.textContent).toMatch(/Registered from this photo — Inbox #7351 \(2026-11-09_SLI484517.jpg\), approved by Caila Macararanga on 2026-11-10/);
    expect(screen.queryByText("Detach")).toBeNull();
    expect(screen.queryByText(/closest photograph/)).toBeNull();
    expect(screen.getByText(/Inbox #7388 · duplicate of #7351/)).toBeTruthy();
    expect(screen.getByText(/Inbox #7351 · approved/)).toBeTruthy();
  });

  it("keeps the link's city when the login city is another (ultra review 2026-10-22)", async () => {
    mockAuthReturn = { ...HQ_AUTH, city: "dubai" };
    window.history.pushState({}, "", "/admin/procurement/invoices?city=manila&invoice=842");
    try {
      render(<Page />);
      await screen.findByText("Supplier Invoice Hub");
      await new Promise((r) => setTimeout(r, 50));
      const paths = mockProcurementJson.mock.calls.map((c: any[]) => String(c[0]));
      const withMarket = paths.filter((u: string) => u.includes("market="));
      expect(withMarket.length).toBeGreaterThan(0);
      expect(withMarket.at(-1)).toContain("market=manila");
    } finally {
      window.history.pushState({}, "", "/");
    }
  });
});
