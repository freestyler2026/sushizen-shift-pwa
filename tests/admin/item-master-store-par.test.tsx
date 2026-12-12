// tests/admin/item-master-store-par.test.tsx
//
// Yusuke Uejima, 2026-12-07: a store's par was changed by exporting its Excel
// from Manage Items, editing it and importing it back. The Item Master now
// edits one store's par per order day, and its order step, in place.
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
  };
});

import ItemMasterStorePar from "@/components/admin/ItemMasterStorePar";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const ITEMS = [
  { item_code: "WH034", item_name: "Sushi Box 12pc - Inner Box", section: "SUSHI BOX", default_unit: "PC", is_commissary: false, is_active: true },
  { item_code: "SUP-001", item_name: "Fresh Salmon Fillet", section: "SUPPLIER", default_unit: "KG", is_commissary: false, is_active: true },
  { item_code: "CK-1", item_name: "Sweet Mayo", section: "HOT_SAUCE", default_unit: "kg", is_commissary: true, is_active: true },
  { item_code: "OLD", item_name: "Retired Thing", section: "SUPPLIER", default_unit: "PC", is_commissary: false, is_active: false },
];

const GRID = {
  ok: true, branch: "TAFT", days: ["Sunday", "Tuesday", "Thursday"],
  patterns: { Sunday: "TAFT_Sunday", Tuesday: "TAFT_Tuesday", Thursday: "TAFT_Thursday" },
  base_patterns: { Sunday: "WAREHOUSE_Sunday", Tuesday: "WAREHOUSE_Tuesday", Thursday: "WAREHOUSE_Thursday" },
  rows: {
    WH034: { par: { Sunday: 150, Tuesday: 150, Thursday: 200 }, step: { Sunday: null, Tuesday: null, Thursday: null },
             base_par: { Sunday: 150, Tuesday: 150, Thursday: 150 }, base_step: {} },
    "SUP-001": { par: {}, step: {}, base_par: { Thursday: 4 }, base_step: { Thursday: null } },
    "CK-1": { par: { Sunday: 2, Tuesday: 2, Thursday: 3 }, step: {}, base_par: {}, base_step: {} },
  },
  catalog_steps: { "CK-1": 0.25 },
};

const calls: { url: string; method: string; body: any }[] = [];

function ok(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)) } as Response);
}

beforeEach(() => {
  calls.length = 0;
  mockFetch.mockReset();
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method || "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === "PUT") {
      const items = JSON.parse(String(init!.body)).items as { item_code: string; par_level: number | null }[];
      return ok({ ok: true, written: items.filter((i) => i.par_level != null).length, unchanged: 0, refused: [],
                  no_par: items.filter((i) => i.par_level == null).map((i) => i.item_code), step_not_applicable: [] });
    }
    return ok(GRID);
  });
});

function renderGrid() {
  render(<ItemMasterStorePar city="manila" branch="TAFT" sourceType="warehouse" items={ITEMS}
    sections={["SUSHI BOX", "SUPPLIER", "HOT_SAUCE"]} sectionTitle={(s) => s} />);
}

const box = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

describe("Item Master — a store's par and order step", () => {
  it("asks for that store, shows each order day, and the warehouse base where it has none", async () => {
    renderGrid();
    await screen.findByText("Sushi Box 12pc - Inner Box");
    expect(calls[0].url).toContain("/api/daily-inventory/store-par?branch=TAFT");
    expect(calls[0].url).toContain("city=manila");
    for (const h of ["Par Sun", "Par Tue", "Par Thu", "Order Step"]) {
      expect(screen.getAllByRole("columnheader", { name: h }).length).toBeGreaterThan(0);
    }
    expect(box("Thu par for Sushi Box 12pc - Inner Box").value).toBe("200");
    // Salmon has no Taft row: Thursday shows the base 4 in grey, not a value.
    const salmonThu = box("Thu par for Fresh Salmon Fillet");
    expect(salmonThu.value).toBe("");
    expect(salmonThu.placeholder).toBe("4");
    expect(screen.queryByText("Retired Thing")).toBeNull();
    expect(screen.getByText(/1 inactive item is not listed/)).toBeTruthy();
  });

  it("shows a CK item's step from the CK catalogue, with nothing to type", async () => {
    renderGrid();
    const row = (await screen.findByText("Sweet Mayo")).closest("tr")!;
    expect(within(row).getByText("0.25")).toBeTruthy();
    expect(screen.queryByLabelText("Order step for Sweet Mayo")).toBeNull();
  });

  it("saves a day's par and a step on every day, one pattern each", async () => {
    renderGrid();
    await screen.findByText("Sushi Box 12pc - Inner Box");
    fireEvent.change(box("Thu par for Sushi Box 12pc - Inner Box"), { target: { value: "180" } });
    fireEvent.change(box("Order step for Sushi Box 12pc - Inner Box"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 2 changes" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(3));
    const put = (p: string) => calls.find((c) => c.method === "PUT" && c.url.includes(`/par-patterns/${p}/items`))!.body;
    expect(put("TAFT_Thursday")).toEqual({ items: [{ item_code: "WH034", par_level: 180, order_step: 10 }] });
    expect(put("TAFT_Sunday")).toEqual({ items: [{ item_code: "WH034", par_level: 150, order_step: 10 }] });
    expect(put("TAFT_Tuesday")).toEqual({ items: [{ item_code: "WH034", par_level: 150, order_step: 10 }] });
    expect((await screen.findByRole("status")).textContent).toContain("Saved 3 changes for Taft.");
  });

  it("a par change alone does not touch the step", async () => {
    renderGrid();
    await screen.findByText("Sushi Box 12pc - Inner Box");
    fireEvent.change(box("Sun par for Sushi Box 12pc - Inner Box"), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 change" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const puts = calls.filter((c) => c.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(puts[0].body).toEqual({ items: [{ item_code: "WH034", par_level: 120 }] });
  });

  it("a step on days the store has no par keeps the base par, and says where none exists", async () => {
    renderGrid();
    await screen.findByText("Fresh Salmon Fillet");
    fireEvent.change(box("Order step for Fresh Salmon Fillet"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 change" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(3));
    const thu = calls.find((c) => c.method === "PUT" && c.url.includes("TAFT_Thursday"))!.body;
    expect(thu).toEqual({ items: [{ item_code: "SUP-001", par_level: 4, order_step: 2 }] });
    expect((await screen.findByRole("status")).textContent).toMatch(/no par on that day yet.*Fresh Salmon Fillet/);
  });

  it("refuses a blanked par before sending anything", async () => {
    renderGrid();
    await screen.findByText("Sushi Box 12pc - Inner Box");
    fireEvent.change(box("Tue par for Sushi Box 12pc - Inner Box"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 change" }));
    expect(await screen.findByText(/A par cannot be left blank — type 0 for none: Sushi Box 12pc - Inner Box \(Tue\)/)).toBeTruthy();
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });
});

// ── Supplier tab: the list supplier orders are built from ────────────────

const SUPPLIER_LIST = {
  ok: true, store: "TAFT",
  items: [
    { id: 31, item_code: "SEAFOOD-001", item_name: "Fresh Salmon Fillet (1pkt=1.5-1.8kg)", unit: "kg",
      supplier_name: "Three-S", par_level: 35, par_level_weekday: 28, par_level_weekend: 35, order_step: null, is_active: true,
      daily_inv_item_code: "SUP-001" },
    { id: 32, item_code: "VEG-001", item_name: "Cabbage", unit: "kg", supplier_name: "Veg Co",
      par_level: 2, par_level_weekday: null, par_level_weekend: null, order_step: 0.5, is_active: true },
    { id: 33, item_code: "VEG-OLD", item_name: "Old Lettuce", unit: "kg", supplier_name: "Veg Co",
      par_level: 1, par_level_weekday: 1, par_level_weekend: 1, order_step: null, is_active: false },
  ],
};

function mockSupplier() {
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method || "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === "PATCH") return ok({ ok: true, item: {} });
    return ok(SUPPLIER_LIST);
  });
}

describe("Item Master — Supplier tab edits the supplier ordering list", () => {
  it("reads the store's supplier list, not the count-sheet par", async () => {
    mockSupplier();
    render(<ItemMasterStorePar city="manila" branch="TAFT" sourceType="supplier" items={ITEMS}
      sections={["SUPPLIER"]} sectionTitle={(s) => s} />);
    await screen.findByText("Fresh Salmon Fillet (1pkt=1.5-1.8kg)");
    expect(calls[0].url).toContain("/api/admin/store-supplier/catalog/TAFT");
    expect(calls.some((c) => c.url.includes("/store-par?"))).toBe(false);
    expect(box("Weekday Par for Fresh Salmon Fillet (1pkt=1.5-1.8kg)").value).toBe("28");
    expect(box("Weekend Par for Fresh Salmon Fillet (1pkt=1.5-1.8kg)").value).toBe("35");
    // No weekday / weekend par: the plain par it orders against shows in grey.
    expect(box("Weekday Par for Cabbage").placeholder).toBe("2");
    expect(box("Order Step for Cabbage").value).toBe("0.5");
    // A row that is off is listed, unticked, so it can be turned back on.
    expect((screen.getByLabelText("Order Old Lettuce from Veg Co") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("Order Cabbage from Veg Co") as HTMLInputElement).checked).toBe(true);
  });

  // Yusuke, 2026-12-12: Salmon moved to the CK; this screen had no way to stop
  // a store ordering it from the supplier.
  it("unticking Ordered stops the supplier order, and turning one back on sends that", async () => {
    mockSupplier();
    render(<ItemMasterStorePar city="manila" branch="CUBAO" sourceType="supplier" items={ITEMS}
      sections={["SUPPLIER"]} sectionTitle={(s) => s} />);
    await screen.findByText("Cabbage");
    fireEvent.click(screen.getByLabelText("Order Fresh Salmon Fillet (1pkt=1.5-1.8kg) from Three-S"));
    fireEvent.click(screen.getByLabelText("Order Old Lettuce from Veg Co"));
    fireEvent.click(screen.getByRole("button", { name: "Save 2 changes" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    const patch = (id: number) => calls.find((c) => c.method === "PATCH" && c.url.endsWith(`/catalog/CUB/${id}`))!.body;
    expect(patch(31)).toEqual({ is_active: false });
    expect(patch(33)).toEqual({ is_active: true });
    expect((await screen.findByRole("status")).textContent)
      .toContain("No longer ordered from the supplier: Fresh Salmon Fillet (1pkt=1.5-1.8kg).");
  });

  it("ticking it back before saving is no change", async () => {
    mockSupplier();
    render(<ItemMasterStorePar city="manila" branch="CUBAO" sourceType="supplier" items={ITEMS}
      sections={["SUPPLIER"]} sectionTitle={(s) => s} />);
    await screen.findByText("Cabbage");
    const sw = screen.getByLabelText("Order Cabbage from Veg Co");
    fireEvent.click(sw);
    expect(screen.getByRole("button", { name: "Save 1 change" })).toBeTruthy();
    fireEvent.click(sw);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("an item off on the Item Master but still ordered here says so", async () => {
    mockSupplier();
    const offInMaster = ITEMS.map((i) => (i.item_code === "SUP-001" ? { ...i, is_active: false } : i));
    render(<ItemMasterStorePar city="manila" branch="CUBAO" sourceType="supplier" items={offInMaster}
      sections={["SUPPLIER"]} sectionTitle={(s) => s} />);
    expect(await screen.findByText(/Off on the Item Master, but still ordered from Three-S here/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Order Fresh Salmon Fillet (1pkt=1.5-1.8kg) from Three-S"));
    expect(screen.queryByText(/Off on the Item Master/)).toBeNull();
  });

  it("sends only the numbers that changed, one row at a time", async () => {
    mockSupplier();
    render(<ItemMasterStorePar city="manila" branch="CUBAO" sourceType="supplier" items={ITEMS}
      sections={["SUPPLIER"]} sectionTitle={(s) => s} />);
    await screen.findByText("Cabbage");
    expect(calls[0].url).toContain("/catalog/CUB");
    fireEvent.change(box("Weekend Par for Fresh Salmon Fillet (1pkt=1.5-1.8kg)"), { target: { value: "30" } });
    fireEvent.change(box("Order Step for Fresh Salmon Fillet (1pkt=1.5-1.8kg)"), { target: { value: "1" } });
    fireEvent.change(box("Order Step for Cabbage"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 3 changes" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(2));
    const patch = (id: number) => calls.find((c) => c.method === "PATCH" && c.url.endsWith(`/catalog/CUB/${id}`))!.body;
    expect(patch(31)).toEqual({ par_level_weekend: 30, order_step: 1 });
    expect(patch(32)).toEqual({ order_step: null });
    expect((await screen.findByRole("status")).textContent).toContain("Saved 2 items for Cubao's supplier orders.");
  });

  it("the warehouse has no supplier list to edit", () => {
    mockSupplier();
    render(<ItemMasterStorePar city="manila" branch="WAREHOUSE" sourceType="supplier" items={ITEMS}
      sections={["SUPPLIER"]} sectionTitle={(s) => s} />);
    expect(screen.getByText(/Warehouse has no supplier ordering list/)).toBeTruthy();
    expect(calls).toHaveLength(0);
  });
});
