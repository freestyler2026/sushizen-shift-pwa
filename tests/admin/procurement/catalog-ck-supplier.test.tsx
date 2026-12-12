// Yusuke Uejima, 2026-12-12: adding the CK's price for Salmon Main Portion on
// the Order Catalog, he chose Order Type "Store → CK" but "Central Kitchen" was
// not in the supplier list -- it is not a vendor. The supplier is now set for
// a Store → CK row.
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { chooseOption } from "../../select-dark";
import { supplierForOrderType } from "@/lib/catalog-ck-supplier";
import { mergeCkNames } from "@/components/admin/CkItemPicker";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getAuth: () => ({ staffName: "Yusuke Uejima", role: "HQ", permissions: [], city: "manila" }),
           canAccessProcurementAdmin: () => true };
});
const calls: { url: string; body: any }[] = [];
vi.mock("@/lib/procurementClient", () => ({
  defaultProcurementName: () => "Yusuke Uejima",
  defaultProcurementPin: () => "1234",
  procurementJson: vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.includes("/vendors")) return { rows: [{ registered_name: "Arvien Seafoods" }, { registered_name: "Three-S" }] };
    if (url.includes("/catalog/curated/upsert")) return { ok: true, updated: 1 };
    return { rows: [], categories: [] };
  }),
}));

import Page from "@/app/admin/procurement/catalog/page";

// The CK names the picker offers: the Item Master's Central Kitchen tab and
// CK Par Levels (Owner, 2026-12-13: pick the name, do not type it).
const ITEM_MASTER = [
  { item_name: "Salmon Main Portion", default_unit: "KG", is_active: true },
  { item_name: "Salmon Skin", default_unit: "KG", is_active: true },
  { item_name: "Old Sauce", default_unit: "KG", is_active: false },
];
const PAR_LEVELS = { rows: [{ item_name: "Salmon Skin", unit: "kg" }, { item_name: "Tare Base", unit: "L" }] };
const gets: string[] = [];
global.fetch = vi.fn(async (url: string) => {
  gets.push(String(url));
  const body = String(url).includes("/api/daily-inventory/items") ? ITEM_MASTER
    : String(url).includes("/api/admin/ck/par-levels") ? PAR_LEVELS : {};
  return { ok: true, status: 200, json: async () => body } as Response;
}) as unknown as typeof fetch;

beforeEach(() => { calls.length = 0; gets.length = 0; });

async function openAddItem() {
  render(<Page />);
  await waitFor(() => expect(calls.some((c) => c.url.includes("/vendors"))).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: /Add Item/ }));
}
const upserted = () => calls.find((c) => c.url.includes("/upsert"))?.body.rows[0];

describe("supplierForOrderType", () => {
  it("Store → CK takes Central Kitchen; leaving it clears it; other suppliers are kept", () => {
    expect(supplierForOrderType("", "CK")).toBe("Central Kitchen");
    expect(supplierForOrderType("Arvien Seafoods", "CK")).toBe("Central Kitchen");
    expect(supplierForOrderType("CK", "CK")).toBe("CK");
    expect(supplierForOrderType("Central Kitchen", "Supplier")).toBe("");
    expect(supplierForOrderType("Arvien Seafoods", "CK_WH_to_supplier")).toBe("Arvien Seafoods");
  });
});

describe("mergeCkNames", () => {
  it("one list, the Item Master's spelling and unit first, inactive items left out", () => {
    const out = mergeCkNames(ITEM_MASTER, PAR_LEVELS.rows);
    expect(out.map((n) => [n.name, n.unit, n.inItemMaster, n.inParLevels])).toEqual([
      ["Salmon Main Portion", "KG", true, false],
      ["Salmon Skin", "KG", true, true],
      ["Tare Base", "L", false, true],
    ]);
  });
});

describe("Order Catalog — Add Item for the CK's price list", () => {
  it("Store → CK: the supplier is Central Kitchen and the name is picked, with its unit", async () => {
    await openAddItem();
    chooseOption("Store → Supplier", "Store → CK");
    expect(screen.getByRole("textbox", { name: "Supplier" }).textContent).toBe("Central Kitchen");
    expect(screen.queryByRole("textbox", { name: "Item Name" })).toBeNull();
    await waitFor(() => expect(gets.some((u) => u.includes("source_type=ck") && u.includes("city=manila"))).toBe(true));
    expect(gets.some((u) => u.includes("/api/admin/ck/par-levels?city=manila&item_type=ck_produced"))).toBe(true);
    await waitFor(() => expect(screen.getByRole("combobox", { name: "CK item" }).hasAttribute("disabled")).toBe(false));
    chooseOption("— Pick a CK item —", /^Salmon Main Portion/);
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(upserted()).toBeTruthy());
    expect(upserted()).toMatchObject({ item_name: "Salmon Main Portion", unit: "KG", order_type: "CK", supplier_name: "Central Kitchen" });
  });

  it("the list says where each name is, and leaves out inactive Item Master items", async () => {
    await openAddItem();
    chooseOption("Store → Supplier", "Store → CK");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "CK item" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("combobox", { name: "CK item" }));
    const list = within(screen.getByRole("listbox"));
    expect(list.getByRole("option", { name: /^Salmon Skin .*KG · Item Master \+ CK Par Levels/ })).toBeTruthy();
    expect(list.getByRole("option", { name: /^Tare Base .*L · CK Par Levels only/ })).toBeTruthy();
    expect(list.queryByRole("option", { name: /Old Sauce/ })).toBeNull();
  });

  it("a name typed before choosing Store → CK is saved as the Item Master spells it", async () => {
    await openAddItem();
    fireEvent.change(screen.getByRole("textbox", { name: "Item Name" }), { target: { value: "salmon main portion " } });
    chooseOption("Store → Supplier", "Store → CK");
    await waitFor(() => expect(screen.getByRole("combobox", { name: "CK item" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(upserted()).toBeTruthy());
    expect(upserted().item_name).toBe("Salmon Main Portion");
  });

  it("a name the CK does not use is refused, and nothing is saved", async () => {
    await openAddItem();
    fireEvent.change(screen.getByRole("textbox", { name: "Item Name" }), { target: { value: "Salmon Mian Portion" } });
    chooseOption("Store → Supplier", "Store → CK");
    await waitFor(() => expect(screen.getByText(/is not on the Item Master or CK Par Levels, so a store/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(await screen.findByText(/"Salmon Mian Portion" is not on the Item Master or CK Par Levels. Pick the CK item/)).toBeTruthy();
    expect(upserted()).toBeUndefined();
  });

  it("switching back to Store → Supplier asks for a vendor and a typed name again", async () => {
    await openAddItem();
    chooseOption("Store → Supplier", "Store → CK");
    chooseOption("Store → CK", "Store → Supplier");
    expect(screen.queryByRole("textbox", { name: "Supplier" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Item Name" })).toBeTruthy();
    expect(screen.getAllByRole("combobox").some((el) => (el.textContent || "").includes("Select supplier"))).toBe(true);
  });
});
