// Yusuke Uejima, 2026-12-12: adding the CK's price for Salmon Main Portion on
// the Order Catalog, he chose Order Type "Store → CK" but "Central Kitchen" was
// not in the supplier list -- it is not a vendor. The supplier is now set for
// a Store → CK row.
import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { chooseOption } from "../../select-dark";
import { supplierForOrderType } from "@/lib/catalog-ck-supplier";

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

beforeEach(() => { calls.length = 0; });

describe("supplierForOrderType", () => {
  it("Store → CK takes Central Kitchen; leaving it clears it; other suppliers are kept", () => {
    expect(supplierForOrderType("", "CK")).toBe("Central Kitchen");
    expect(supplierForOrderType("Arvien Seafoods", "CK")).toBe("Central Kitchen");
    expect(supplierForOrderType("CK", "CK")).toBe("CK");
    expect(supplierForOrderType("Central Kitchen", "Supplier")).toBe("");
    expect(supplierForOrderType("Arvien Seafoods", "CK_WH_to_supplier")).toBe("Arvien Seafoods");
  });
});

describe("Order Catalog — Add Item for the CK's price list", () => {
  it("choosing Store → CK sets the supplier to Central Kitchen and saves it", async () => {
    render(<Page />);
    await waitFor(() => expect(calls.some((c) => c.url.includes("/vendors"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: /Add Item/ }));
    const dialog = screen.getByText("Add New Catalog Item").parentElement!;
    fireEvent.change(within(dialog).getAllByRole("textbox")[0], { target: { value: "Salmon Main Portion" } });
    chooseOption("Store → Supplier", "Store → CK");
    const sup = screen.getByRole("textbox", { name: "Supplier" });
    expect(sup.textContent).toBe("Central Kitchen");
    expect(screen.getByText(/the store buys from the Central Kitchen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(calls.some((c) => c.url.includes("/upsert"))).toBe(true));
    const row = calls.find((c) => c.url.includes("/upsert"))!.body.rows[0];
    expect(row).toMatchObject({ item_name: "Salmon Main Portion", order_type: "CK", supplier_name: "Central Kitchen" });
  });

  it("switching back to Store → Supplier asks for a vendor again", async () => {
    render(<Page />);
    await waitFor(() => expect(calls.some((c) => c.url.includes("/vendors"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: /Add Item/ }));
    chooseOption("Store → Supplier", "Store → CK");
    chooseOption("Store → CK", "Store → Supplier");
    expect(screen.queryByRole("textbox", { name: "Supplier" })).toBeNull();
    expect(screen.getAllByRole("combobox").some((el) => (el.textContent || "").includes("Select supplier"))).toBe(true);
  });
});
