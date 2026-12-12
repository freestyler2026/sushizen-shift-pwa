"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { canAccessProcurementAdmin, getAuth } from "@/lib/auth";
import { defaultProcurementName, defaultProcurementPin, procurementJson } from "@/lib/procurementClient";
import {
  GLASS_CARD,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  INPUT_CLASS,
  SELECT_CLASS,
  T_PAGE_TITLE,
  T_CARD_TITLE,
  T_LABEL,
  T_CAPTION,
  BADGE_WARNING,
  BADGE_INFO,
} from "@/lib/ui-tokens";
import { countsInWholeThings } from "@/lib/order-step";
import { RefreshCw, AlertCircle, CheckCircle, Search, Zap, Package, Plus, Trash2, Wrench } from "lucide-react";
import { useRouter } from "next/navigation";
import SelectDark from "@/components/SelectDark";
import { CK_SUPPLIER, isCkType, supplierForOrderType } from "@/lib/catalog-ck-supplier";
import CkItemPicker, { findCkName, type CkName } from "@/components/admin/CkItemPicker";

type CatalogRow = {
  id: string;
  city: string;
  catalog_category: string;
  store_scope: string;
  supplier_name: string;
  sku: string;
  item_name: string;
  unit: string;
  unit_price: number;
  currency_code: string;
  sort_order: number;
  active: boolean;
  section: string;
  order_type: string;
  min_stock_qty: string;
  package_spec: string;
  fast_running: boolean;
  min_order_qty: number | null;
  order_step: number | null;
};

const ORDER_TYPE_LABELS: Record<string, string> = {
  CK: "Store → CK",
  WH: "Store → WH",
  Supplier: "Store → Supplier",
  CK_WH_to_supplier: "CK/WH → Supplier",
  "": "—",
};

const ORDER_TYPE_BADGE: Record<string, string> = {
  CK: "bg-blue-500/20 text-blue-300",
  WH: "bg-amber-500/20 text-amber-300",
  Supplier: "bg-violet-500/20 text-violet-300",
  CK_WH_to_supplier: "bg-emerald-500/20 text-emerald-300",
};

export default function ProcurementCatalogPage() {
  const router = useRouter();
  const auth = useMemo(() => getAuth(), []);
  const [allowed, setAllowed] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [requestedBy, setRequestedBy] = useState(defaultProcurementName());
  const [pin, setPin] = useState(defaultProcurementPin());
  const [city, setCity] = useState("manila");

  const [rows, setRows] = useState<CatalogRow[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Filters
  const [filterOrderType, setFilterOrderType] = useState("");
  const [filterStore, setFilterStore] = useState("");
  const [filterSearch, setFilterSearch] = useState("");
  const [filterFastRunning, setFilterFastRunning] = useState(false);
  const [filterNoStep, setFilterNoStep] = useState(false);
  const [activeOnly, setActiveOnly] = useState(true);

  // Edit modal
  const [editRow, setEditRow] = useState<CatalogRow | null>(null);
  const [editForm, setEditForm] = useState<Partial<CatalogRow>>({});
  const [saving, setSaving] = useState(false);
  // The CK item names the picker loaded, to refuse a Store → CK name not in them.
  const [ckNames, setCkNames] = useState<CkName[] | null>(null);

  // Delete confirmation
  const [deleteConfirm, setDeleteConfirm] = useState<CatalogRow | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Fix duplicates
  const [mergingDups, setMergingDups] = useState(false);

  // Vendor Master list (for supplier dropdown)
  const [vendorList, setVendorList] = useState<{ name: string }[]>([]);

  const loadVendors = useCallback(async () => {
    if (!requestedBy || !pin) return;
    try {
      const qs = new URLSearchParams({ city, status: "ACTIVE", limit: "500" });
      const data = await procurementJson<{ rows: { registered_name: string; trade_name?: string }[] }>(
        `/api/admin/procurement/vendors?${qs}`,
        { method: "GET" },
        requestedBy,
        pin,
      );
      const names = (Array.isArray(data?.rows) ? data.rows : []).map((v) => ({
        name: (v.trade_name || v.registered_name || "").trim(),
      })).filter((v) => v.name).sort((a, b) => a.name.localeCompare(b.name));
      setVendorList(names);
    } catch {
      // non-critical — fall back to free text if vendor fetch fails
    }
  }, [requestedBy, pin, city]);

  useEffect(() => {
    if (allowed) void loadVendors();
  }, [allowed, loadVendors]);

  // Supplier management tab
  const [suppliersTab, setSuppliersTab] = useState(false);
  const [suppliers, setSuppliers] = useState<{ supplier_name: string; active_count: number; inactive_count: number }[]>([]);
  const [suppliersBusy, setSuppliersBusy] = useState(false);
  const [renameModal, setRenameModal] = useState<{ old: string } | null>(null);
  const [renameTo, setRenameTo] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [deactivateConfirm, setDeactivateConfirm] = useState<string | null>(null);
  const [deleteSupplierConfirm, setDeleteSupplierConfirm] = useState<string | null>(null);

  useEffect(() => {
    const localAuth = auth ?? getAuth();
    const role = localAuth?.role || "";
    if (canAccessProcurementAdmin(localAuth, "manila") || canAccessProcurementAdmin(localAuth, "dubai") || role === "HQ" || role === "ADMIN") {
      setAllowed(true);
    } else if (localAuth) {
      router.replace("/week");
    }
    setAuthChecked(true);
  }, [auth, router]);

  const load = useCallback(async () => {
    if (!requestedBy || !pin) return;
    setBusy(true);
    setError("");
    try {
      const qs = new URLSearchParams({ city, active_only: activeOnly ? "true" : "false", limit: "5000" });
      const data = await procurementJson<{ rows: CatalogRow[]; categories: string[] }>(
        `/api/admin/procurement/catalog/curated?${qs}`,
        { method: "GET" },
        requestedBy,
        pin,
      );
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setCategories(Array.isArray(data?.categories) ? data.categories : []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [requestedBy, pin, city, activeOnly]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const filtered = useMemo(() => {
    const q = filterSearch.toLowerCase();
    return rows.filter((r) => {
      if (filterOrderType && r.order_type !== filterOrderType) return false;
      if (filterStore && r.store_scope !== filterStore && filterStore !== "ALL") return false;
      if (filterFastRunning && !r.fast_running) return false;
      if (filterNoStep && !(r.order_step == null && countsInWholeThings(r.unit))) return false;
      if (!activeOnly && false) return false;
      if (q && !r.item_name.toLowerCase().includes(q) && !r.supplier_name.toLowerCase().includes(q) && !r.section.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filterOrderType, filterStore, filterFastRunning, filterNoStep, filterSearch, activeOnly]);

  // How many items the order generator will not round. The chip that used to
  // sit on each of these rows put an amber badge on 424 of 700 -- a wall, not a
  // signal. One number and a filter is the same information, read.
  const noStepCount = useMemo(
    () => rows.filter(
      (r) => (activeOnly ? r.active : true) && r.order_step == null && countsInWholeThings(r.unit),
    ).length,
    [rows, activeOnly],
  );

  const stores = useMemo(() => {
    const s = new Set(rows.map((r) => r.store_scope));
    return Array.from(s).sort();
  }, [rows]);

  const orderTypes = useMemo(() => {
    const s = new Set(rows.map((r) => r.order_type).filter(Boolean));
    return Array.from(s).sort();
  }, [rows]);

  // Group-by mode: "order_type" (default) or "supplier"
  const [groupBy, setGroupBy] = useState<"order_type" | "supplier">("supplier");

  const grouped = useMemo(() => {
    const map = new Map<string, CatalogRow[]>();
    for (const r of filtered) {
      const key = groupBy === "supplier"
        ? (r.supplier_name || "(No Supplier)")
        : `${r.order_type}__${r.store_scope}__${r.catalog_category || r.section || "(Other)"}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(r);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered, groupBy]);

  const loadSuppliers = useCallback(async () => {
    if (!requestedBy || !pin) return;
    setSuppliersBusy(true);
    setError("");
    try {
      const qs = new URLSearchParams({ approver_name: requestedBy, pin, city });
      const data = await procurementJson<{ suppliers: { supplier_name: string; active_count: number; inactive_count: number }[] }>(
        `/api/admin/procurement/catalog/suppliers?${qs}`,
        { method: "GET" },
        requestedBy,
        pin,
      );
      setSuppliers(Array.isArray(data?.suppliers) ? data.suppliers : []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSuppliersBusy(false);
    }
  }, [requestedBy, pin, city]);

  async function renameSupplier() {
    if (!renameModal || !renameTo.trim()) return;
    setRenameBusy(true);
    setError("");
    try {
      await procurementJson(
        "/api/admin/procurement/catalog/supplier/rename-global",
        {
          method: "POST",
          body: JSON.stringify({
            approver_name: requestedBy,
            pin,
            city,
            old_supplier_name: renameModal.old,
            new_supplier_name: renameTo.trim(),
          }),
        },
        requestedBy,
        pin,
      );
      setSuccessMsg(`Renamed "${renameModal.old}" → "${renameTo.trim()}"`);
      setRenameModal(null);
      setRenameTo("");
      await loadSuppliers();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRenameBusy(false);
    }
  }

  async function deactivateSupplier(supplierName: string) {
    setError("");
    try {
      await procurementJson(
        "/api/admin/procurement/catalog/supplier/deactivate",
        {
          method: "POST",
          body: JSON.stringify({ approver_name: requestedBy, pin, city, supplier_name: supplierName }),
        },
        requestedBy,
        pin,
      );
      setSuccessMsg(`All items from "${supplierName}" deactivated.`);
      setDeactivateConfirm(null);
      await loadSuppliers();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function reactivateSupplier(supplierName: string) {
    setError("");
    try {
      await procurementJson(
        "/api/admin/procurement/catalog/supplier/reactivate",
        {
          method: "POST",
          body: JSON.stringify({ approver_name: requestedBy, pin, city, supplier_name: supplierName }),
        },
        requestedBy,
        pin,
      );
      setSuccessMsg(`All items from "${supplierName}" reactivated.`);
      await loadSuppliers();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function deleteSupplier(supplierName: string) {
    setError("");
    try {
      await procurementJson(
        "/api/admin/procurement/catalog/supplier/delete",
        {
          method: "POST",
          body: JSON.stringify({ approver_name: requestedBy, pin, city, supplier_name: supplierName }),
        },
        requestedBy,
        pin,
      );
      setSuccessMsg(`Supplier "${supplierName}" and all its items permanently deleted.`);
      setDeleteSupplierConfirm(null);
      await loadSuppliers();
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function openEdit(row: CatalogRow) {
    setEditRow(row);
    setEditForm({ ...row });
    setSuccessMsg("");
    setError("");
  }

  function openAddNew() {
    const blank: Partial<CatalogRow> = {
      id: "",
      city,
      catalog_category: "",
      store_scope: "ALL",
      supplier_name: "",
      sku: "",
      item_name: "",
      unit: "",
      unit_price: 0,
      currency_code: city === "dubai" ? "AED" : "PHP",
      sort_order: 0,
      active: true,
      section: "",
      order_type: "Supplier",
      min_stock_qty: "",
      package_spec: "",
      fast_running: false,
      min_order_qty: null,
      order_step: null,
    };
    setEditRow({} as CatalogRow); // non-null sentinel to open modal
    setEditForm(blank);
    setSuccessMsg("");
    setError("");
  }

  async function deleteItem(row: CatalogRow) {
    setDeleteBusy(true);
    setError("");
    try {
      await procurementJson(
        "/api/admin/procurement/catalog/item/delete",
        {
          method: "POST",
          body: JSON.stringify({ approver_name: requestedBy, pin, city, item_id: row.id }),
        },
        requestedBy,
        pin,
      );
      setSuccessMsg(`Deleted: "${row.item_name}"`);
      setDeleteSupplierConfirm(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleQuickToggleActive(row: CatalogRow) {
    if (!requestedBy || !pin) {
      setError("Enter Approver Name and PIN first, then load the catalog.");
      return;
    }
    const label = row.active ? "deactivate" : "activate";
    if (!window.confirm(`${row.active ? "Deactivate" : "Activate"} "${row.item_name}"?`)) return;
    setError("");
    try {
      await procurementJson(
        "/api/admin/procurement/catalog/curated/upsert",
        {
          method: "POST",
          body: JSON.stringify({
            approver_name: requestedBy,
            pin,
            rows: [{ ...row, active: !row.active, city }],
          }),
        },
        requestedBy,
        pin,
      );
      setSuccessMsg(`"${row.item_name}" ${label}d.`);
      setRows((prev) => prev.map((r) => r.id === row.id ? { ...r, active: !row.active } : r));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : `Failed to ${label} item.`);
    }
  }

  async function saveEdit() {
    if (!editRow || !editForm.item_name) return;
    // A Store → CK row is found by its name when a store orders from the CK.
    // A name the CK does not use prices nothing, so it is refused -- except a
    // row already saved under it and left as it was, which can still be
    // opened to fix its price or switch it off.
    let itemName = editForm.item_name;
    if (isCkType(editForm.order_type)) {
      const hit = ckNames ? findCkName(ckNames, itemName) : null;
      const unchanged = !!editRow.id && editRow.item_name === itemName && isCkType(editRow.order_type);
      if (hit) itemName = hit.name;
      else if (!unchanged) {
        setError(ckNames
          ? `"${itemName}" is not on the Item Master or CK Par Levels. Pick the CK item from the list.`
          : "The CK item list has not loaded yet. Wait a moment and save again.");
        return;
      }
    }
    setSaving(true);
    setError("");
    try {
      await procurementJson(
        "/api/admin/procurement/catalog/curated/upsert",
        {
          method: "POST",
          body: JSON.stringify({
            approver_name: requestedBy,
            pin,
            rows: [{
              ...editForm,
              item_name: itemName,
              supplier_name: isCkType(editForm.order_type) && !(editForm.supplier_name ?? "").trim()
                ? CK_SUPPLIER : editForm.supplier_name,
              city,
            }],
          }),
        },
        requestedBy,
        pin,
      );
      setSuccessMsg(`"${itemName}" updated.`);
      setEditRow(null);
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function fixDuplicates() {
    if (!requestedBy || !pin) { setError("Enter approver name and PIN first."); return; }
    setMergingDups(true);
    setError("");
    setSuccessMsg("");
    try {
      const data = await procurementJson<{ ok: boolean; groups: number; deleted: number }>(
        "/api/admin/procurement/catalog/curated/merge-duplicates",
        {
          method: "POST",
          body: JSON.stringify({ approver_name: requestedBy, pin, city }),
        },
        requestedBy,
        pin,
      );
      if (data?.deleted === 0) {
        setSuccessMsg("No duplicates found — catalog is clean.");
      } else {
        setSuccessMsg(`Fixed ${data?.groups ?? 0} duplicate group(s), removed ${data?.deleted ?? 0} redundant item(s).`);
      }
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Fix duplicates failed.");
    } finally {
      setMergingDups(false);
    }
  }

  if (!authChecked) return null;
  if (!allowed) return null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className={T_PAGE_TITLE}>Order Catalog</h1>
          <p className={T_CAPTION}>
            Master catalog of all items across store order types (CK, WH, Supplier, CK/WH→Supplier).
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={openAddNew} className={PRIMARY_BUTTON}>
            <Plus className="h-4 w-4" />
            Add Item
          </button>
          <button
            onClick={() => void fixDuplicates()}
            disabled={mergingDups || busy}
            className="flex items-center gap-1.5 rounded-lg border border-orange-400/50 bg-orange-500/10 px-3 py-2 text-sm font-semibold text-orange-300 hover:bg-orange-500/20 disabled:opacity-50"
            title="Find and merge duplicate catalog entries (keeps highest-price row)"
          >
            <Wrench className={`h-4 w-4 ${mergingDups ? "animate-spin" : ""}`} />
            Fix Duplicates
          </button>
          <button onClick={() => void load()} disabled={busy} className={SECONDARY_BUTTON}>
            <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Auth row */}
      <div className={`${GLASS_CARD} p-4`}>
        <div className="flex flex-wrap gap-3">
          <div>
            <label className={`${T_LABEL} mb-1 block`}>City</label>
            <SelectDark
              className={SELECT_CLASS}
              value={city}
              onChange={setCity}
              options={[
                { value: "manila", label: "Manila" },
                { value: "dubai", label: "Dubai" },
              ]}
            />
          </div>
          <div>
            <label className={`${T_LABEL} mb-1 block`}>Approver Name</label>
            <input className={INPUT_CLASS} value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} placeholder="Name" />
          </div>
          <div>
            <label className={`${T_LABEL} mb-1 block`}>PIN</label>
            <input className={INPUT_CLASS} type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="PIN" />
          </div>
          <div className="flex items-end">
            <button onClick={() => void load()} disabled={busy} className={PRIMARY_BUTTON}>
              {busy ? "Loading…" : "Load Catalog"}
            </button>
          </div>
        </div>
      </div>

      {/* Tab switcher */}
      {rows.length > 0 && (
        <div className="flex gap-1 border-b border-white/10 -mb-2">
          <button
            onClick={() => setSuppliersTab(false)}
            className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 ${!suppliersTab ? "border-violet-400 text-white" : "border-transparent text-zinc-400 hover:text-zinc-200"}`}
          >
            Catalog Items
          </button>
          <button
            onClick={() => { setSuppliersTab(true); void loadSuppliers(); }}
            className={`px-4 py-2 text-sm font-medium transition-colors border-b-2 ${suppliersTab ? "border-violet-400 text-white" : "border-transparent text-zinc-400 hover:text-zinc-200"}`}
          >
            Supplier Management
          </button>
        </div>
      )}

      {/* Stats */}
      {rows.length > 0 && !suppliersTab && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "Total Items", value: rows.length, icon: Package },
            { label: "Showing", value: filtered.length, icon: Search },
            { label: "Fast Running", value: rows.filter((r) => r.fast_running).length, icon: Zap },
            { label: "Categories", value: categories.length, icon: RefreshCw },
          ].map(({ label, value, icon: Icon }) => (
            <div key={label} className={`${GLASS_CARD} flex items-center gap-3 p-4`}>
              <Icon className="h-5 w-5 text-violet-400 shrink-0" />
              <div>
                <p className="text-xl font-bold text-white">{value}</p>
                <p className={T_CAPTION}>{label}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      {rows.length > 0 && !suppliersTab && (
        <div className={`${GLASS_CARD} p-4`}>
          <div className="flex flex-wrap gap-3 items-end">
            {/* Group-by toggle */}
            <div>
              <label className={`${T_LABEL} mb-1 block`}>Group by</label>
              <div className="flex rounded-lg border border-white/10 overflow-hidden">
                <button
                  onClick={() => setGroupBy("supplier")}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${groupBy === "supplier" ? "bg-violet-600 text-white" : "text-zinc-400 hover:text-zinc-200"}`}
                >
                  Supplier
                </button>
                <button
                  onClick={() => setGroupBy("order_type")}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors ${groupBy === "order_type" ? "bg-violet-600 text-white" : "text-zinc-400 hover:text-zinc-200"}`}
                >
                  Order Type
                </button>
              </div>
            </div>
            {groupBy === "order_type" && (
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Order Type</label>
                <SelectDark
                  className={SELECT_CLASS}
                  value={filterOrderType}
                  onChange={setFilterOrderType}
                  options={[
                    { value: "", label: "All types" },
                    ...orderTypes.map((t) => ({ value: t, label: ORDER_TYPE_LABELS[t] ?? t })),
                  ]}
                />
              </div>
            )}
            {groupBy === "order_type" && (
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Store</label>
                <SelectDark
                  className={SELECT_CLASS}
                  value={filterStore}
                  onChange={setFilterStore}
                  options={[
                    { value: "", label: "All stores" },
                    ...stores.map((s) => ({ value: s, label: s })),
                  ]}
                />
              </div>
            )}
            <div className="flex-1 min-w-40">
              <label className={`${T_LABEL} mb-1 block`}>Search</label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                <input
                  className={`${INPUT_CLASS} pl-9`}
                  placeholder="Item name, supplier, section…"
                  value={filterSearch}
                  onChange={(e) => setFilterSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="flex items-center gap-2 pb-0.5">
              <input
                id="nostep-filter"
                type="checkbox"
                checked={filterNoStep}
                onChange={(e) => setFilterNoStep(e.target.checked)}
                className="accent-violet-500"
              />
              <label htmlFor="nostep-filter" className={`${T_LABEL} cursor-pointer`}>
                No order step ({noStepCount})
              </label>
            </div>
            <div className="flex items-center gap-2 pb-0.5">
              <input
                id="fr-filter"
                type="checkbox"
                checked={filterFastRunning}
                onChange={(e) => setFilterFastRunning(e.target.checked)}
                className="accent-violet-500"
              />
              <label htmlFor="fr-filter" className={`${T_LABEL} cursor-pointer`}>
                Fast Running only
              </label>
            </div>
            <div className="flex items-center gap-2 pb-0.5">
              <input
                id="active-filter"
                type="checkbox"
                checked={activeOnly}
                onChange={(e) => setActiveOnly(e.target.checked)}
                className="accent-violet-500"
              />
              <label htmlFor="active-filter" className={`${T_LABEL} cursor-pointer`}>
                Active only
              </label>
            </div>
          </div>
        </div>
      )}

      {/* Alerts */}
      {error && (
        <div className="flex items-center gap-2 rounded-xl bg-red-500/10 px-4 py-3 text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl bg-green-500/10 px-4 py-3 text-green-300">
          <CheckCircle className="h-4 w-4 shrink-0" />
          {successMsg}
        </div>
      )}

      {/* ── Supplier Management panel ── */}
      {suppliersTab && (
        <div className={GLASS_CARD}>
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <h2 className="text-sm font-semibold text-white">Suppliers — {city === "dubai" ? "Dubai" : "Manila"}</h2>
            <button onClick={() => void loadSuppliers()} disabled={suppliersBusy} className={SECONDARY_BUTTON}>
              <RefreshCw className={`h-4 w-4 ${suppliersBusy ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
          {suppliersBusy ? (
            <p className="p-6 text-center text-zinc-400">Loading…</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/5 text-left text-xs text-zinc-500">
                  <th className="px-4 py-2">Supplier Name</th>
                  <th className="px-3 py-2 text-right">Active Items</th>
                  <th className="px-3 py-2 text-right">Inactive</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.supplier_name} className="border-b border-white/5 hover:bg-white/3 transition-colors">
                    <td className="px-4 py-2.5 font-medium text-white">
                      {s.supplier_name === "(blank)" ? <span className="text-zinc-500 italic">(no supplier name)</span> : s.supplier_name}
                      {s.active_count === 0 && s.inactive_count > 0 && (
                        <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">Hidden — deactivated</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right text-green-400">{s.active_count}</td>
                    <td className="px-3 py-2.5 text-right text-zinc-500">{s.inactive_count}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => { setRenameModal({ old: s.supplier_name }); setRenameTo(s.supplier_name); }}
                          className="rounded px-2 py-1 text-xs text-violet-400 hover:bg-violet-500/10 transition-colors"
                        >
                          Rename
                        </button>
                        {s.inactive_count > 0 && s.supplier_name !== "(blank)" && (
                          <button
                            onClick={() => void reactivateSupplier(s.supplier_name)}
                            className="rounded px-2 py-1 text-xs text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                          >
                            Reactivate All
                          </button>
                        )}
                        {s.active_count > 0 && s.supplier_name !== "(blank)" && (
                          <button
                            onClick={() => setDeactivateConfirm(s.supplier_name)}
                            className="rounded px-2 py-1 text-xs text-red-400 hover:bg-red-500/10 transition-colors"
                          >
                            Deactivate All
                          </button>
                        )}
                        {s.active_count === 0 && s.inactive_count > 0 && s.supplier_name !== "(blank)" && (
                          <button
                            onClick={() => setDeleteSupplierConfirm(s.supplier_name)}
                            className="rounded px-2 py-1 text-xs text-red-600 hover:bg-red-500/10 transition-colors font-semibold"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className={`px-4 py-2 ${BADGE_INFO} text-xs rounded-none rounded-b-xl`}>
            💡 Rename merges the old name into the new one (all active + inactive items updated). Deactivate hides all items from order forms. Delete permanently removes all deactivated items (irreversible).
          </p>
        </div>
      )}

      {/* Catalog table grouped */}
      {!suppliersTab && grouped.length > 0 && grouped.map(([groupKey, groupRows]) => {
        const isSupplierView = groupBy === "supplier";
        const [orderType, storeScope, category] = isSupplierView ? ["", "", ""] : groupKey.split("__");
        // Collect unique order types within this supplier group (for badge display)
        const groupOrderTypes = isSupplierView
          ? Array.from(new Set(groupRows.map((r) => r.order_type).filter(Boolean)))
          : [];
        return (
          <div key={groupKey} className={GLASS_CARD}>
            <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
              {isSupplierView ? (
                <>
                  <span className="text-sm font-semibold text-white">{groupKey}</span>
                  <div className="flex gap-1">
                    {groupOrderTypes.map((ot) => (
                      <span key={ot} className={`rounded px-1.5 py-0.5 text-xs font-medium ${ORDER_TYPE_BADGE[ot] ?? "bg-zinc-700 text-zinc-300"}`}>
                        {ORDER_TYPE_LABELS[ot] ?? ot}
                      </span>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <span className={`rounded px-2 py-0.5 text-xs font-medium ${ORDER_TYPE_BADGE[orderType] ?? "bg-zinc-700 text-zinc-300"}`}>
                    {ORDER_TYPE_LABELS[orderType] ?? orderType}
                  </span>
                  <span className="text-sm font-semibold text-white">{storeScope}</span>
                  <span className="text-zinc-400">·</span>
                  <span className="text-sm text-zinc-300">{category}</span>
                </>
              )}
              <span className={`ml-auto ${T_CAPTION}`}>{groupRows.length} items</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/5 text-left text-xs text-zinc-500">
                    <th className="px-4 py-2">Item Name</th>
                    {isSupplierView ? (
                      <th className="px-3 py-2">Category / Section</th>
                    ) : (
                      <th className="px-3 py-2">Supplier</th>
                    )}
                    <th className="px-3 py-2">Unit</th>
                    <th className="px-3 py-2">Unit Price</th>
                    <th className="px-3 py-2">Order Step</th>
                    <th className="px-3 py-2">Min Stock</th>
                    <th className="px-3 py-2">Pkg</th>
                    <th className="px-3 py-2">FR</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {groupRows.map((r) => (
                    <tr key={r.id} className="border-b border-white/5 hover:bg-white/3 transition-colors">
                      <td className="px-4 py-2 font-medium text-white">
                        {r.item_name}
                      </td>
                      <td className="px-3 py-2 text-zinc-300">
                        {isSupplierView
                          ? (r.catalog_category || r.section || "—")
                          : (r.supplier_name || "—")}
                      </td>
                      <td className="px-3 py-2 text-zinc-400">{r.unit || "—"}</td>
                      <td className="px-3 py-2 text-zinc-300">
                        {r.unit_price > 0 ? `${city === "dubai" ? "AED" : "₱"}${r.unit_price.toLocaleString()}` : "—"}
                      </td>
                      <td className="px-3 py-2">
                        {r.order_step != null ? (
                          <span className="text-zinc-300">{r.order_step}</span>
                        ) : (
                          <span
                            className="text-zinc-600"
                            title={
                              countsInWholeThings(r.unit)
                                ? "No rounding. A shortfall of 29.998 packets is ordered as 29.998."
                                : "No rounding."
                            }
                          >
                            —
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-zinc-400">{r.min_stock_qty || "—"}</td>
                      <td className="px-3 py-2 text-zinc-400">{r.package_spec || "—"}</td>
                      <td className="px-3 py-2">
                        {r.fast_running ? (
                          <span className={BADGE_WARNING}>⚡ FR</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">
                        <button
                          onClick={() => void handleQuickToggleActive(r)}
                          title={r.active ? "Click to deactivate" : "Click to activate"}
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold transition-colors ${
                            r.active
                              ? "border border-emerald-500/40 bg-emerald-500/20 text-emerald-300 hover:bg-red-500/20 hover:text-red-300 hover:border-red-500/40"
                              : "border border-zinc-600/40 bg-zinc-700/60 text-zinc-400 hover:bg-emerald-500/20 hover:text-emerald-300 hover:border-emerald-500/40"
                          }`}
                        >
                          {r.active ? "Active" : "Inactive"}
                        </button>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1">
                          <button
                            onClick={() => openEdit(r)}
                            className="rounded px-2 py-1 text-xs text-violet-400 hover:bg-violet-500/10 transition-colors"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => setDeleteConfirm(r)}
                            className="rounded px-1.5 py-1 text-xs text-red-400 hover:bg-red-500/10 transition-colors"
                            title="Delete this item"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {!suppliersTab && rows.length === 0 && !busy && (
        <div className={`${GLASS_CARD} p-8 text-center`}>
          <Package className="mx-auto mb-3 h-8 w-8 text-zinc-600" />
          <p className="text-zinc-400">No catalog items found. Enter credentials and click Load Catalog.</p>
        </div>
      )}

      {/* Delete Item Confirm */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-zinc-900 border border-white/10 p-6 space-y-4">
            <h2 className="text-sm font-semibold text-red-400">Delete Catalog Item</h2>
            <p className="text-sm text-zinc-300">
              Permanently delete <span className="text-white font-medium">&ldquo;{deleteConfirm.item_name}&rdquo;</span>
              {deleteConfirm.supplier_name ? <> from <span className="text-white font-medium">{deleteConfirm.supplier_name}</span></> : ""}?
              This cannot be undone.
            </p>
            <div className="flex justify-end gap-3 pt-1">
              <button onClick={() => setDeleteConfirm(null)} disabled={deleteBusy} className={SECONDARY_BUTTON}>Cancel</button>
              <button
                onClick={() => void deleteItem(deleteConfirm)}
                disabled={deleteBusy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-2 text-sm font-medium text-red-300 hover:bg-red-950/50 transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                {deleteBusy ? "Deleting…" : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Supplier Modal */}
      {renameModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-zinc-900 border border-white/10 p-6 space-y-4">
            <h2 className="text-sm font-semibold text-white">Rename Supplier</h2>
            <p className={T_CAPTION}>Current name: <span className="text-white font-medium">{renameModal.old}</span></p>
            <div>
              <label className={`${T_LABEL} mb-1 block`}>New Name</label>
              <input
                className={INPUT_CLASS}
                value={renameTo}
                onChange={(e) => setRenameTo(e.target.value)}
                placeholder="Enter new supplier name…"
                autoFocus
              />
            </div>
            <p className={`${T_CAPTION} text-amber-400/80`}>
              ⚠️ This renames all items (active + inactive) from this supplier across all categories.
            </p>
            <div className="flex justify-end gap-3 pt-1">
              <button onClick={() => { setRenameModal(null); setRenameTo(""); }} className={SECONDARY_BUTTON}>Cancel</button>
              <button
                onClick={() => void renameSupplier()}
                disabled={renameBusy || !renameTo.trim() || renameTo.trim() === renameModal.old}
                className={PRIMARY_BUTTON}
              >
                {renameBusy ? "Saving…" : "Rename"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deactivate Confirm */}
      {deactivateConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-zinc-900 border border-white/10 p-6 space-y-4">
            <h2 className="text-sm font-semibold text-red-400">Deactivate Supplier Items</h2>
            <p className="text-sm text-zinc-300">
              This will hide ALL items from <span className="text-white font-medium">{deactivateConfirm}</span> from all order forms. Items remain in the database and can be reactivated.
            </p>
            <div className="flex justify-end gap-3 pt-1">
              <button onClick={() => setDeactivateConfirm(null)} className={SECONDARY_BUTTON}>Cancel</button>
              <button
                onClick={() => void deactivateSupplier(deactivateConfirm)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/30 bg-red-950/30 px-4 py-2 text-sm font-medium text-red-300 hover:bg-red-950/50 transition-colors"
              >
                Deactivate All Items
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Supplier Modal */}
      {deleteSupplierConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-zinc-900 border border-white/10 p-6 space-y-4">
            <h2 className="text-sm font-semibold text-red-400">Delete Supplier Permanently</h2>
            <p className="text-sm text-zinc-300">
              This will <span className="text-red-400 font-semibold">permanently delete</span> all items from{" "}
              <span className="text-white font-medium">{deleteSupplierConfirm}</span> from the database. This cannot be undone.
            </p>
            <p className="text-xs text-amber-400/80">
              ⚠️ Only suppliers with all items deactivated can be deleted. Active items are blocked automatically.
            </p>
            <div className="flex justify-end gap-3 pt-1">
              <button onClick={() => setDeleteSupplierConfirm(null)} className={SECONDARY_BUTTON}>Cancel</button>
              <button
                onClick={() => void deleteSupplier(deleteSupplierConfirm)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-red-600/50 bg-red-950/50 px-4 py-2 text-sm font-semibold text-red-300 hover:bg-red-950/70 transition-colors"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit / Add Modal */}
      {editRow !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-zinc-900 border border-white/10 p-6 space-y-4">
            <h2 className={T_CARD_TITLE}>{editForm.id ? "Edit Catalog Item" : "Add New Catalog Item"}</h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className={`${T_LABEL} mb-1 block`}>Order Type</label>
                <SelectDark
                  className={SELECT_CLASS}
                  value={editForm.order_type ?? ""}
                  onChange={(v) => setEditForm((f) => ({ ...f, order_type: v, supplier_name: supplierForOrderType(f.supplier_name, v) }))}
                  options={[
                    { value: "CK", label: "Store → CK" },
                    { value: "WH", label: "Store → WH" },
                    { value: "Supplier", label: "Store → Supplier" },
                    { value: "CK_WH_to_supplier", label: "CK/WH → Supplier" },
                  ]}
                />
              </div>
              <div className="col-span-2">
                <label className={`${T_LABEL} mb-1 block`}>Item Name</label>
                {isCkType(editForm.order_type) ? (
                  <CkItemPicker
                    city={city}
                    value={editForm.item_name ?? ""}
                    priced={new Set(rows.filter((r) => isCkType(r.order_type) && r.active && r.id !== editForm.id)
                      .map((r) => r.item_name.trim().toLowerCase()))}
                    onLoaded={setCkNames}
                    onPick={(n) => setEditForm((f) => ({ ...f, item_name: n.name, unit: n.unit || f.unit }))}
                  />
                ) : (
                  <input className={INPUT_CLASS} aria-label="Item Name" value={editForm.item_name ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, item_name: e.target.value }))} />
                )}
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Supplier</label>
                {isCkType(editForm.order_type) ? (
                  <div>
                    <div className={`${INPUT_CLASS} flex items-center text-zinc-300`} aria-label="Supplier" role="textbox" aria-readonly="true">
                      {(editForm.supplier_name ?? "").trim() || CK_SUPPLIER}
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-500">Store → CK: the store buys from the Central Kitchen. Set for you.</p>
                  </div>
                ) : vendorList.length > 0 ? (
                  <SelectDark
                    className={SELECT_CLASS}
                    value={editForm.supplier_name ?? ""}
                    onChange={(v) => setEditForm((f) => ({ ...f, supplier_name: v }))}
                    options={[
                      { value: "", label: "— Select supplier —" },
                      ...(editForm.supplier_name && !vendorList.some((v) => v.name === editForm.supplier_name)
                        ? [{ value: editForm.supplier_name, label: `${editForm.supplier_name} (current)` }]
                        : []),
                      ...vendorList.map((v) => ({ value: v.name, label: v.name })),
                    ]}
                  />
                ) : (
                  <input className={INPUT_CLASS} value={editForm.supplier_name ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, supplier_name: e.target.value }))} placeholder="Loading vendors…" />
                )}
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Category</label>
                <input className={INPUT_CLASS} value={editForm.catalog_category ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, catalog_category: e.target.value }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Section</label>
                <input className={INPUT_CLASS} value={editForm.section ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, section: e.target.value }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Unit</label>
                <input className={INPUT_CLASS} value={editForm.unit ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, unit: e.target.value }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Unit Price ({city === "dubai" ? "AED" : "₱"})</label>
                <input className={INPUT_CLASS} type="number" value={editForm.unit_price ?? 0} onChange={(e) => setEditForm((f) => ({ ...f, unit_price: parseFloat(e.target.value) || 0 }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Min Stock Qty</label>
                <input className={INPUT_CLASS} value={editForm.min_stock_qty ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, min_stock_qty: e.target.value }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Package Spec</label>
                <input className={INPUT_CLASS} value={editForm.package_spec ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, package_spec: e.target.value }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Min Order Qty</label>
                <input className={INPUT_CLASS} type="number" min="0" step="0.001" placeholder="e.g. 1" value={editForm.min_order_qty ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, min_order_qty: e.target.value === "" ? null : parseFloat(e.target.value) }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Order Step</label>
                <input className={INPUT_CLASS} type="number" min="0" step="0.001" placeholder="e.g. 0.25" value={editForm.order_step ?? ""} onChange={(e) => setEditForm((f) => ({ ...f, order_step: e.target.value === "" ? null : parseFloat(e.target.value) }))} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1 block`}>Store Scope</label>
                <SelectDark
                  className={SELECT_CLASS}
                  value={editForm.store_scope ?? "ALL"}
                  onChange={(v) => setEditForm((f) => ({ ...f, store_scope: v }))}
                  options={[
                    { value: "ALL", label: "ALL" },
                    ...(city === "dubai"
                      ? [
                          { value: "B Bay", label: "Business Bay" },
                          { value: "JLT", label: "JLT" },
                          { value: "Arjan", label: "Arjan" },
                          { value: "Al Mina", label: "Al Mina" },
                          { value: "Al Barsha", label: "Al Barsha" },
                          { value: "Central Kitchen", label: "Central Kitchen" },
                          { value: "Warehouse", label: "Warehouse" },
                        ]
                      : [
                          { value: "Paranaque", label: "Paranaque" },
                          { value: "Taft", label: "Taft" },
                          { value: "Cubao", label: "Cubao" },
                          { value: "Central Kitchen", label: "Central Kitchen" },
                        ]),
                  ]}
                />
              </div>
              <div className="col-span-2 flex items-center gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={editForm.fast_running ?? false} onChange={(e) => setEditForm((f) => ({ ...f, fast_running: e.target.checked }))} className="accent-violet-500" />
                  <span className={T_LABEL}>Fast Running</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={editForm.active ?? true} onChange={(e) => setEditForm((f) => ({ ...f, active: e.target.checked }))} className="accent-violet-500" />
                  <span className={T_LABEL}>Active</span>
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <button onClick={() => setEditRow(null)} className={SECONDARY_BUTTON}>Cancel</button>
              <button onClick={() => void saveEdit()} disabled={saving} className={PRIMARY_BUTTON}>
                {saving ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
