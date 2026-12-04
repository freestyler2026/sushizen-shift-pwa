// tests/admin/ck-par-level-supplier-step.test.tsx
//
// Yusuke Uejima, 2026-12-04:
//  1. Gyudon Sauce was not on CK-Produced and he asked how to add it. It had
//     been deleted, and adding it again saved the numbers onto the switched-off
//     row and never showed it. The server now brings the row back; the screen
//     says so, and offers the names from the CK count so the stock links.
//  2. Supplier Orders had no Order Step. It now has the same column as
//     CK-Produced, and the Direct Purchase draft takes the rounded quantity.
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getAuth: () => ({ staffName: "Tester", role: "HQ", permissions: [], city: "manila" }),
    getAuthHeaders: () => ({ "Content-Type": "application/json" }),
    getUploadHeaders: () => ({}),
  };
});

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const SUPPLIER_ROWS = [
  { id: "thigh", city: "manila", item_type: "supplier", item_name: "CHICKEN THIGH",
    unit: "BOX", par_level: 12, current_stock: 1.5, category: "Meat",
    supplier: "BurgeFoods", notes: null, updated_at: "2026-12-04",
    catalog_unit_price: 2000, catalog_unit: "BOX", qty_convertible: true, qty_factor: 1,
    price_source: "supplier", order_step: 1, to_produce: 11, to_produce_raw: 10.5 },
  { id: "salt", city: "manila", item_type: "supplier", item_name: "SALT",
    unit: "SACK", par_level: 1, current_stock: 0.6, category: "Dry Goods",
    supplier: "CHGL Store", notes: null, updated_at: "2026-12-04",
    catalog_unit_price: 500, catalog_unit: "SACK", qty_convertible: true, qty_factor: 1,
    price_source: "supplier", order_step: null, to_produce: 0.4, to_produce_raw: 0.4 },
];

function jsonOk(body: unknown) {
  return Promise.resolve({
    ok: true, status: 200,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  } as Response);
}

const calls: { url: string; method: string; body: any }[] = [];

beforeEach(() => {
  calls.length = 0;
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method || "GET";
    let body: any = null;
    try { body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body; } catch { /* form */ }
    calls.push({ url: u, method, body });
    if (u.includes("/api/admin/ck/par-levels/vendors")) return jsonOk({ vendors: [] });
    if (u.includes("/api/admin/ck/par-levels/add")) {
      return jsonOk({ ok: true, inserted: 0, updated: 1, reactivated: ["Gyudon Sauce"] });
    }
    if (method === "PUT") return jsonOk({ ok: true, row: {} });
    if (u.includes("/api/admin/ck/par-levels")) {
      return jsonOk({
        rows: u.includes("item_type=supplier") ? SUPPLIER_ROWS : [],
        stock_date: "2026-12-04",
        unlisted_count_items: [
          { item_name: "Gyudon Sauce", unit: "kg", category: "HOT_SAUCE" },
          { item_name: "Katsudon Sauce", unit: "kg", category: "HOT_SAUCE" },
        ],
      });
    }
    return jsonOk({});
  });
});

async function renderPage() {
  const Page = (await import("@/app/admin/ck/par-levels/page")).default;
  render(<Page />);
}

describe("CK par levels — Supplier Orders order step", () => {
  it("shows the Order Step column on Supplier Orders, and saves a new one", async () => {
    await renderPage();
    fireEvent.click(await screen.findByText(/Supplier Orders/));
    await screen.findByText("CHICKEN THIGH");
    expect(screen.getByRole("columnheader", { name: "Order Step" })).toBeTruthy();

    const salt = screen.getByText("SALT").closest("tr")!;
    fireEvent.click(within(salt).getByTitle(/No rounding — the order asks/));
    const input = within(salt).getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url.includes("/par-levels/salt"))).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ order_step: 1 });
  });

  it("shows To Order rounded up to the step, with the raw shortfall beside it", async () => {
    await renderPage();
    fireEvent.click(await screen.findByText(/Supplier Orders/));
    const thigh = (await screen.findByText("CHICKEN THIGH")).closest("tr")!;
    expect(within(thigh).getByTitle(/10.5 short, rounded up to a multiple of 1/).textContent).toContain("11");
  });

  it("drafts the Direct Purchase Order with the rounded quantity", async () => {
    await renderPage();
    fireEvent.click(await screen.findByText(/Supplier Orders/));
    fireEvent.click(await screen.findByText(/Create Direct Purchase Orders \(2 suppliers\)/));
    await screen.findByText("Your PIN (required to create orders)");
    expect((screen.getByLabelText("Quantity for CHICKEN THIGH") as HTMLInputElement).value).toBe("11");
    expect((screen.getByLabelText("Quantity for SALT") as HTMLInputElement).value).toBe("0.4");
    expect(screen.getByText("10.5 short, rounded up to a step of 1")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Quantity for CHICKEN THIGH"), { target: { value: "12" } });
    expect(screen.getByText(/suggested: 11/)).toBeTruthy();
  });
});

describe("CK par levels — adding an item", () => {
  it("offers the counted names, fills the unit, and says a deleted item is back", async () => {
    await renderPage();
    fireEvent.click(await screen.findByText("+ Add Item"));
    expect(screen.getByText(/2 counted items are on neither list/)).toBeTruthy();
    const options = Array.from(document.querySelectorAll("#ck-unlisted-count-items option")).map(
      (o) => (o as HTMLOptionElement).value);
    expect(options).toEqual(["Gyudon Sauce", "Katsudon Sauce"]);

    fireEvent.change(screen.getByPlaceholderText("e.g. Gyudon Sauce"), { target: { value: "Gyudon Sauce" } });
    expect((screen.getByPlaceholderText("e.g. kg, pc, g") as HTMLInputElement).value).toBe("kg");
    fireEvent.change(screen.getByPlaceholderText("e.g. 10"), { target: { value: "5" } });
    fireEvent.change(screen.getByPlaceholderText(/Made at a time/), { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Item" }));

    await waitFor(() => expect(screen.getByTestId("add-notice").textContent).toContain(
      "Gyudon Sauce had been removed from the list and is back"));
    const add = calls.find((c) => c.url.includes("/par-levels/add"))!;
    expect(add.body).toMatchObject({ item_type: "ck_produced", item_name: "Gyudon Sauce", unit: "kg",
                                     par_level: 5, order_step: 0.5 });
  });

  it("sends no order step when the field is left blank, so an existing one is kept", async () => {
    await renderPage();
    fireEvent.click(await screen.findByText("+ Add Item"));
    fireEvent.change(screen.getByPlaceholderText("e.g. Gyudon Sauce"), { target: { value: "Katsudon Sauce" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Item" }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("/par-levels/add"))).toBe(true));
    expect("order_step" in calls.find((c) => c.url.includes("/par-levels/add"))!.body).toBe(false);
  });
});
