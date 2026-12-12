"use client";

/**
 * Item Master — one store's par and order step, edited in place.
 *
 * Yusuke Uejima, 2026-12-07: a store's par was changed by exporting that
 * store's Excel from Manage Items, editing it and importing it back. He asked
 * to change them on this page instead, a store at a time, as on CK Par Levels.
 *
 * The numbers are the ones the order uses (`par_for_branch_on_date`): the
 * store's own pattern for the day (TAFT_Sunday …) over the warehouse base for
 * that day. A day the store has no row for is shown with the base value in
 * grey, because that is what it orders against today.
 *
 * Saving goes through the same PUT the Excel import's screen twin uses, one
 * pattern per day, so these numbers still have a single writer.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Save, Search, Undo2 } from "lucide-react";

import { API_BASE } from "@/lib/api";
import { getAuthHeaders } from "@/lib/auth";
import { withCity, type CityParam } from "@/lib/daily-inventory-city";
import { GLASS_CARD, INPUT_CLASS, PRIMARY_BUTTON, SECONDARY_BUTTON, T_SECTION, TABLE_HEADER } from "@/lib/ui-tokens";

export interface StoreParItem {
  item_code: string;
  item_name: string;
  section: string;
  default_unit: string;
  is_commissary: boolean;
  is_active: boolean;
}

type DayMap = Record<string, number | null | undefined>;

interface GridRow {
  par: DayMap;
  step: DayMap;
  base_par: DayMap;
  base_step: DayMap;
}

export interface StoreParGrid {
  branch: string;
  days: string[];
  patterns: Record<string, string>;
  base_patterns: Record<string, string | null>;
  rows: Record<string, GridRow>;
  catalog_steps?: Record<string, number | null>;
}

interface SaveResult {
  written?: number;
  unchanged?: number;
  refused?: string[];
  no_par?: string[];
  step_not_applicable?: string[];
}

const DAY_SHORT: Record<string, string> = {
  Sunday: "Sun", Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed",
  Thursday: "Thu", Friday: "Fri", Saturday: "Sat", "": "Par",
};

export function branchLabel(b: string): string {
  return b.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

const fmt = (v: number | null | undefined) =>
  v == null ? "" : String(Number(v.toFixed(3)));

const parKey = (code: string, day: string) => `${code}|${day}`;

interface Props {
  city: CityParam;
  branch: string;
  /** Which Item Master tab is open: "supplier", "ck" or "warehouse". */
  sourceType: string;
  /** The items of the Item Master tab being looked at (Supplier / CK / Warehouse). */
  items: StoreParItem[];
  /** Category order, as the Item Master shows it. */
  sections: string[];
  sectionTitle: (sec: string) => string;
}

/** Branch name → the store code the supplier ordering list is kept under. */
export const SUPPLIER_ORDER_STORE: Record<string, string> = {
  PARANAQUE: "PAR", CUBAO: "CUB", TAFT: "TAFT",
};

/**
 * Supplier items are ordered from the store's supplier ordering list (Store Par
 * Levels: a weekday and a weekend par), not from the count-sheet par the CK and
 * Warehouse tabs edit -- in Manila that par is 0 on all but 3 supplier rows.
 * Editing it here would be a save that changes no order, so the Supplier tab
 * edits the list the order is built from.
 */
export default function ItemMasterStorePar(props: Props) {
  if (props.sourceType === "supplier") {
    return <SupplierOrderPar branch={props.branch} items={props.items} />;
  }
  return <CountSheetStorePar {...props} />;
}

function CountSheetStorePar({
  city, branch, items, sections, sectionTitle,
}: Props) {
  const [grid, setGrid] = useState<StoreParGrid | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  // Typed values, keyed "code|day" for par and by code for the step. Only the
  // cells somebody touched are here, so a save sends nothing else.
  const [parEdits, setParEdits] = useState<Record<string, string>>({});
  const [stepEdits, setStepEdits] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(
        API_BASE + withCity(`/api/daily-inventory/store-par?branch=${encodeURIComponent(branch)}`, city),
        { headers: getAuthHeaders(), cache: "no-store" },
      );
      const text = await res.text();
      if (!res.ok) throw new Error(`Could not read ${branchLabel(branch)}'s par (${res.status}).`);
      setGrid(JSON.parse(text) as StoreParGrid);
      setParEdits({});
      setStepEdits({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read this store's par.");
    } finally {
      setLoading(false);
    }
  }, [branch, city]);

  useEffect(() => { setNotice(""); void load(); }, [load]);

  const days = grid?.days ?? [];
  const active = useMemo(() => items.filter((i) => i.is_active), [items]);
  const hiddenInactive = items.length - active.length;
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? active.filter((i) => i.item_name.toLowerCase().includes(q) || i.item_code.toLowerCase().includes(q)) : active;
  }, [active, search]);

  const rowOf = (code: string): GridRow =>
    grid?.rows[code] ?? { par: {}, step: {}, base_par: {}, base_step: {} };

  /** The branch's own step, the same on every day (measured: no item differs). */
  const ownStep = (code: string): { value: number | null; mixed: boolean } => {
    const vals = days.map((d) => rowOf(code).step[d] ?? null);
    const set = new Set(vals.map((v) => (v == null ? "" : String(v))));
    return { value: vals.find((v) => v != null) ?? null, mixed: set.size > 1 };
  };

  const parChanged = (code: string, day: string) => {
    const typed = parEdits[parKey(code, day)];
    if (typed === undefined) return false;
    return typed.trim() !== fmt(rowOf(code).par[day]);
  };
  const stepChanged = (code: string) => {
    const typed = stepEdits[code];
    if (typed === undefined) return false;
    return typed.trim() !== fmt(ownStep(code).value);
  };

  const changedCount = useMemo(() => {
    let n = 0;
    for (const it of active) {
      for (const d of days) if (parChanged(it.item_code, d)) n++;
      if (!it.is_commissary && stepChanged(it.item_code)) n++;
    }
    return n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parEdits, stepEdits, grid, active]);

  async function save() {
    if (!grid || !changedCount) return;
    setError("");
    setNotice("");
    // A par cannot be blanked here: the column is required, and an empty box
    // that saved nothing would read like a save that worked.
    const blanked: string[] = [];
    const bad: string[] = [];
    const perDay: Record<string, { item_code: string; par_level: number | null; order_step?: number | null }[]> = {};
    for (const it of active) {
      const code = it.item_code;
      const r = rowOf(code);
      const stepTouched = !it.is_commissary && stepChanged(code);
      let step: number | null = null;
      if (stepTouched) {
        const t = stepEdits[code].trim();
        step = t === "" ? null : Number(t);
        if (step != null && (!Number.isFinite(step) || step < 0)) { bad.push(it.item_name); continue; }
      }
      for (const d of days) {
        const pTouched = parChanged(code, d);
        if (!pTouched && !stepTouched) continue;
        let par: number | null = r.par[d] ?? null;
        if (pTouched) {
          const t = parEdits[parKey(code, d)].trim();
          if (t === "") { blanked.push(`${it.item_name} (${DAY_SHORT[d]})`); continue; }
          par = Number(t);
          if (!Number.isFinite(par) || par < 0) { bad.push(it.item_name); continue; }
        } else if (par == null) {
          // A step on a day the store has no row for: the row is created with
          // the par the store orders against today, so nothing else moves.
          par = r.base_par[d] ?? null;
        }
        const entry: { item_code: string; par_level: number | null; order_step?: number | null } = { item_code: code, par_level: par };
        if (stepTouched) entry.order_step = step;
        (perDay[d] ??= []).push(entry);
      }
    }
    if (blanked.length || bad.length) {
      setError([
        blanked.length ? `A par cannot be left blank — type 0 for none: ${blanked.join(", ")}.` : "",
        bad.length ? `Not a number of 0 or more: ${[...new Set(bad)].join(", ")}.` : "",
      ].filter(Boolean).join(" "));
      return;
    }
    setSaving(true);
    const nameOf = (code: string) => items.find((i) => i.item_code === code)?.item_name ?? code;
    let written = 0;
    const noPar = new Set<string>();
    const refused = new Set<string>();
    const failed: string[] = [];
    try {
      for (const [day, list] of Object.entries(perDay)) {
        const pattern = grid.patterns[day];
        const res = await fetch(
          API_BASE + withCity(`/api/daily-inventory/par-patterns/${encodeURIComponent(pattern)}/items`, city),
          { method: "PUT", headers: getAuthHeaders(), body: JSON.stringify({ items: list }) },
        );
        if (!res.ok) { failed.push(`${DAY_SHORT[day]} (${res.status})`); continue; }
        const out = (await res.json()) as SaveResult;
        written += out.written ?? 0;
        (out.no_par ?? []).forEach((c) => noPar.add(nameOf(c)));
        (out.refused ?? []).forEach((c) => refused.add(nameOf(c)));
      }
      if (failed.length) setError(`Not saved for ${failed.join(", ")}. The other days were saved.`);
      setNotice([
        `Saved ${written} change${written === 1 ? "" : "s"} for ${branchLabel(branch)}.`,
        noPar.size ? `Step not saved — no par on that day yet, so type a par first: ${[...noPar].join(", ")}.` : "",
        refused.size ? `Not this city's items: ${[...refused].join(", ")}.` : "",
      ].filter(Boolean).join(" "));
      await load();
    } catch {
      setError("Save failed. Nothing after the error was saved; reload to see what was.");
    } finally {
      setSaving(false);
    }
  }

  const isBaseOnly = branch === "WAREHOUSE";

  return (
    <div className="space-y-4">
      <div className={`${GLASS_CARD} space-y-3 p-4`}>
        <p className="text-xs leading-relaxed text-zinc-400">
          What <span className="font-semibold text-zinc-200">{branchLabel(branch)}</span> orders against
          on each order day{days.length > 1 ? ` (${days.map((d) => DAY_SHORT[d]).join(" / ")})` : ""}.
          {isBaseOnly
            ? " Warehouse is also the base: a store with no par of its own on a day uses this one."
            : " A grey number is the warehouse base, used because this store has no par of its own for that day — typing one replaces it for this store only."}
          {" "}<span className="text-zinc-300">Order Step</span> rounds the order up (7 with a step of 3 orders 9);
          blank means no step for this store, 0 means no rounding. Central Kitchen items are rounded to the
          CK&rsquo;s pack size, which is the same for every store and is not set here.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input className={`${INPUT_CLASS} pl-9`} placeholder="Search items…" value={search}
              onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
          </div>
          <button type="button" onClick={() => { setParEdits({}); setStepEdits({}); }}
            disabled={!changedCount || saving}
            className={`${SECONDARY_BUTTON} flex items-center gap-1.5 text-xs disabled:opacity-40`}>
            <Undo2 className="h-3.5 w-3.5" />Discard
          </button>
          <button type="button" onClick={() => void save()} disabled={!changedCount || saving}
            className={`${PRIMARY_BUTTON} flex items-center gap-1.5 text-xs disabled:opacity-40`}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {changedCount ? `Save ${changedCount} change${changedCount === 1 ? "" : "s"}` : "Save"}
          </button>
        </div>
        {hiddenInactive > 0 && (
          <p className="text-[11px] text-zinc-500">{hiddenInactive} inactive item{hiddenInactive === 1 ? " is" : "s are"} not listed — they are not counted or ordered.</p>
        )}
      </div>

      {notice && <div role="status" className="rounded-2xl border border-emerald-500/25 bg-emerald-500/8 px-4 py-3 text-sm text-emerald-300">✓ {notice}</div>}
      {error && <div className="rounded-2xl border border-red-500/30 bg-red-500/8 px-4 py-3 text-sm text-red-300">{error}</div>}

      {loading && !grid ? (
        <div className={`${GLASS_CARD} flex items-center justify-center gap-2 py-10 text-zinc-500`}>
          <Loader2 className="h-4 w-4 animate-spin" />Loading…
        </div>
      ) : sections.map((sec) => {
        const secItems = shown.filter((i) => i.section === sec);
        if (!secItems.length) return null;
        return (
          <div key={sec} className={GLASS_CARD}>
            <div className="flex items-center justify-between border-b border-white/5 px-5 py-3">
              <h3 className={T_SECTION}>{sectionTitle(sec)}</h3>
              <span className="text-xs text-zinc-500">{secItems.length} items</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/5">
                    <th className={`${TABLE_HEADER} px-4 py-2 text-left`}>Item</th>
                    <th className={`${TABLE_HEADER} px-3 py-2 text-center`}>Unit</th>
                    {days.map((d) => (
                      <th key={d} className={`${TABLE_HEADER} px-2 py-2 text-center`}
                        title={`Par on ${d || "every day"} (${grid?.patterns[d] ?? ""})`}>
                        {days.length > 1 ? `Par ${DAY_SHORT[d]}` : "Par Level"}
                      </th>
                    ))}
                    <th className={`${TABLE_HEADER} px-2 py-2 text-center`}>Order Step</th>
                  </tr>
                </thead>
                <tbody>
                  {secItems.map((it) => {
                    const r = rowOf(it.item_code);
                    const own = ownStep(it.item_code);
                    const catStep = grid?.catalog_steps?.[it.item_code] ?? null;
                    return (
                      <tr key={it.item_code} className="border-b border-white/5 last:border-0">
                        <td className="px-4 py-2">
                          <div className="text-zinc-100">{it.item_name}</div>
                          <div className="text-[11px] text-zinc-600">{it.item_code}</div>
                        </td>
                        <td className="px-3 py-2 text-center text-xs text-zinc-400">{it.default_unit}</td>
                        {days.map((d) => {
                          const k = parKey(it.item_code, d);
                          const typed = parEdits[k];
                          const own = r.par[d];
                          const base = r.base_par[d];
                          const changed = parChanged(it.item_code, d);
                          return (
                            <td key={d} className="px-2 py-1.5">
                              <input
                                type="number" inputMode="decimal" step="any" min="0"
                                aria-label={`${DAY_SHORT[d]} par for ${it.item_name}`}
                                value={typed !== undefined ? typed : fmt(own)}
                                placeholder={own == null && base != null ? fmt(base) : "—"}
                                title={own == null
                                  ? (base != null ? `No par of its own on ${d} — orders against the warehouse base, ${fmt(base)}.` : "No par on this day.")
                                  : undefined}
                                onChange={(e) => setParEdits((p) => ({ ...p, [k]: e.target.value }))}
                                className={`w-24 rounded-lg border px-2 py-1 text-right text-sm tabular-nums text-white placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-violet-500 ${
                                  changed ? "border-amber-400/60 bg-amber-400/10" : "border-white/10 bg-white/5"}`}
                              />
                            </td>
                          );
                        })}
                        <td className="px-2 py-1.5 text-center">
                          {it.is_commissary ? (
                            <span className="text-xs tabular-nums text-zinc-400"
                              title="Central Kitchen item — rounded to the CK's pack size on its catalogue row, the same for every store.">
                              {catStep != null ? <>{fmt(catStep)} <span className="text-zinc-600">CK</span></> : <span className="text-zinc-600">—</span>}
                            </span>
                          ) : (
                            <input
                              type="number" inputMode="decimal" step="any" min="0"
                              aria-label={`Order step for ${it.item_name}`}
                              value={stepEdits[it.item_code] !== undefined ? stepEdits[it.item_code] : fmt(own.value)}
                              placeholder={own.mixed ? "mixed" : "—"}
                              title={own.mixed ? "The days have different steps; a value typed here is set on every day." : "Blank: no step for this store. 0: no rounding."}
                              onChange={(e) => setStepEdits((p) => ({ ...p, [it.item_code]: e.target.value }))}
                              className={`w-20 rounded-lg border px-2 py-1 text-right text-sm tabular-nums text-white placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-violet-500 ${
                                stepChanged(it.item_code) ? "border-amber-400/60 bg-amber-400/10" : "border-white/10 bg-white/5"}`}
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
      {!loading && grid && shown.length === 0 && (
        <div className={`${GLASS_CARD} py-10 text-center text-sm text-zinc-500`}>
          {active.length ? "No item matches that search." : "No active items on this tab."}
        </div>
      )}
    </div>
  );
}


// ── Supplier tab: the store's supplier ordering list ───────────────────────

interface SupplierRow {
  id: number;
  item_code: string;
  item_name: string;
  unit: string;
  supplier_name: string;
  par_level: number | null;
  par_level_weekday: number | null;
  par_level_weekend: number | null;
  order_step?: number | null;
  is_active: boolean;
  /** The Item Master item this row counts as (SUP-001 …). */
  daily_inv_item_code?: string | null;
}

type SupField = "par_level_weekday" | "par_level_weekend" | "order_step";
const SUP_FIELDS: { key: SupField; label: string; title: string }[] = [
  { key: "par_level_weekday", label: "Weekday Par", title: "Mon / Wed delivery (Sun / Tue order)" },
  { key: "par_level_weekend", label: "Weekend Par", title: "Friday delivery (Thu order) — carries Fri, Sat and Sun" },
  { key: "order_step", label: "Order Step", title: "The order is rounded up to a multiple of this. Blank: no rounding." },
];

const num = (v: unknown): number | null => (v == null || v === "" ? null : Number(v));

/**
 * The Ordered switch: Yusuke Uejima, 2026-12-12 -- Salmon moved from J&J
 * Seafoods to the CK. He turned it off on the Item Master, but this screen,
 * where a store's supplier list is edited, listed active rows only and had no
 * switch, so the stores kept ordering it. A row turned off stays (with its
 * history) and can be turned back on.
 */
function SupplierOrderPar({ branch, items }: { branch: string; items: StoreParItem[] }) {
  const store = SUPPLIER_ORDER_STORE[branch];
  const [rows, setRows] = useState<SupplierRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [onEdits, setOnEdits] = useState<Record<number, boolean>>({});

  const load = useCallback(async () => {
    if (!store) return;
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/store-supplier/catalog/${store}`, {
        headers: getAuthHeaders(), cache: "no-store",
      });
      if (!res.ok) throw new Error(`Could not read ${branchLabel(branch)}'s supplier list (${res.status}).`);
      const d = (await res.json()) as { items?: SupplierRow[] };
      setRows(d.items || []);
      setEdits({});
      setOnEdits({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the supplier list.");
    } finally {
      setLoading(false);
    }
  }, [store, branch]);

  useEffect(() => { setNotice(""); void load(); }, [load]);

  const key = (id: number, f: SupField) => `${id}|${f}`;
  const current = (r: SupplierRow, f: SupField) => fmt(num(r[f]));
  const changed = (r: SupplierRow, f: SupField) => {
    const t = edits[key(r.id, f)];
    return t !== undefined && t.trim() !== current(r, f);
  };
  const isOn = (r: SupplierRow) => onEdits[r.id] ?? r.is_active;
  const onChanged = (r: SupplierRow) => isOn(r) !== r.is_active;
  const changedCount = rows.reduce(
    (n, r) => n + SUP_FIELDS.filter((f) => changed(r, f.key)).length + (onChanged(r) ? 1 : 0), 0);
  /** Off on the Item Master but still on this store's supplier order. */
  const offInMaster = (r: SupplierRow) => {
    const it = r.daily_inv_item_code ? items.find((i) => i.item_code === r.daily_inv_item_code) : undefined;
    return !!it && !it.is_active;
  };

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? rows.filter((r) => r.item_name.toLowerCase().includes(q) || r.supplier_name.toLowerCase().includes(q)) : rows;
  }, [rows, search]);
  const bySupplier = useMemo(() => {
    const m: Record<string, SupplierRow[]> = {};
    for (const r of shown) (m[r.supplier_name] ??= []).push(r);
    // Rows that are off go last, under the ones still ordered.
    for (const list of Object.values(m)) list.sort((a, b) => Number(b.is_active) - Number(a.is_active));
    return Object.entries(m).sort(([a], [b]) => a.localeCompare(b));
  }, [shown]);

  async function save() {
    setError("");
    setNotice("");
    const blanked: string[] = [];
    const bad: string[] = [];
    const patches: { row: SupplierRow; body: Partial<Record<SupField, number | null>> & { is_active?: boolean } }[] = [];
    for (const r of rows) {
      const body: Partial<Record<SupField, number | null>> & { is_active?: boolean } = {};
      if (onChanged(r)) body.is_active = isOn(r);
      for (const { key: f } of SUP_FIELDS) {
        if (!changed(r, f)) continue;
        const t = edits[key(r.id, f)].trim();
        if (t === "") {
          if (f === "order_step") { body[f] = null; continue; }
          blanked.push(r.item_name); continue;
        }
        const v = Number(t);
        if (!Number.isFinite(v) || v < 0) { bad.push(r.item_name); continue; }
        body[f] = v;
      }
      if (Object.keys(body).length) patches.push({ row: r, body });
    }
    if (blanked.length || bad.length) {
      setError([
        blanked.length ? `A par cannot be left blank — type 0 for none: ${[...new Set(blanked)].join(", ")}.` : "",
        bad.length ? `Not a number of 0 or more: ${[...new Set(bad)].join(", ")}.` : "",
      ].filter(Boolean).join(" "));
      return;
    }
    setSaving(true);
    let saved = 0;
    const failed: string[] = [];
    try {
      for (const { row, body } of patches) {
        const res = await fetch(`${API_BASE}/api/admin/store-supplier/catalog/${store}/${row.id}`, {
          method: "PATCH", headers: getAuthHeaders(), body: JSON.stringify(body),
        });
        if (res.ok) saved++; else failed.push(`${row.item_name} (${res.status})`);
      }
      if (failed.length) setError(`Not saved: ${failed.join(", ")}.`);
      const offNow = patches.filter((p) => p.body.is_active === false && !failed.some((f) => f.startsWith(p.row.item_name)));
      if (saved) setNotice([
        `Saved ${saved} item${saved === 1 ? "" : "s"} for ${branchLabel(branch)}'s supplier orders.`,
        offNow.length ? `No longer ordered from the supplier: ${offNow.map((p) => p.row.item_name).join(", ")}.` : "",
      ].filter(Boolean).join(" "));
      await load();
    } finally {
      setSaving(false);
    }
  }

  if (!store) {
    return (
      <div className={`${GLASS_CARD} p-5 text-sm text-zinc-400`}>
        {branchLabel(branch)} has no supplier ordering list — supplier orders are made by the stores
        (Paranaque, Cubao, Taft). Pick a store, or open the Central Kitchen or Warehouse tab.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className={`${GLASS_CARD} space-y-3 p-4`}>
        <p className="text-xs leading-relaxed text-zinc-400">
          The par <span className="font-semibold text-zinc-200">{branchLabel(branch)}</span>&rsquo;s supplier
          orders are built from (the same list as Store Par Levels). Monday and Wednesday deliveries use the{" "}
          <span className="text-zinc-300">Weekday Par</span>; the Friday delivery uses the{" "}
          <span className="text-zinc-300">Weekend Par</span>, since it carries Friday to Sunday.{" "}
          <span className="text-zinc-300">Order Step</span> rounds the order up (short 1.8 with a step of 0.5
          orders 2); blank means no rounding.{" "}
          Untick <span className="text-zinc-300">Ordered</span> to stop ordering an item from its supplier for
          this store — for example one the Central Kitchen now buys. It stays on the list and can be ticked again.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input className={`${INPUT_CLASS} pl-9`} placeholder="Search items or suppliers…" value={search}
              onChange={(e) => setSearch(e.target.value)} aria-label="Search supplier items" />
          </div>
          <button type="button" onClick={() => { setEdits({}); setOnEdits({}); }} disabled={!changedCount || saving}
            className={`${SECONDARY_BUTTON} flex items-center gap-1.5 text-xs disabled:opacity-40`}>
            <Undo2 className="h-3.5 w-3.5" />Discard
          </button>
          <button type="button" onClick={() => void save()} disabled={!changedCount || saving}
            className={`${PRIMARY_BUTTON} flex items-center gap-1.5 text-xs disabled:opacity-40`}>
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            {changedCount ? `Save ${changedCount} change${changedCount === 1 ? "" : "s"}` : "Save"}
          </button>
        </div>
      </div>

      {notice && <div role="status" className="rounded-2xl border border-emerald-500/25 bg-emerald-500/8 px-4 py-3 text-sm text-emerald-300">✓ {notice}</div>}
      {error && <div className="rounded-2xl border border-red-500/30 bg-red-500/8 px-4 py-3 text-sm text-red-300">{error}</div>}

      {loading && !rows.length ? (
        <div className={`${GLASS_CARD} flex items-center justify-center gap-2 py-10 text-zinc-500`}>
          <Loader2 className="h-4 w-4 animate-spin" />Loading…
        </div>
      ) : !shown.length ? (
        <div className={`${GLASS_CARD} py-10 text-center text-sm text-zinc-500`}>
          {rows.length ? "No item matches that search." : `${branchLabel(branch)} has no supplier items yet. Add them on Store Par Levels.`}
        </div>
      ) : bySupplier.map(([supplier, list]) => (
        <div key={supplier} className={GLASS_CARD}>
          <div className="flex items-center justify-between border-b border-white/5 px-5 py-3">
            <h3 className={T_SECTION}>{supplier}</h3>
            <span className="text-xs text-zinc-500">{list.length} items</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/5">
                  <th className={`${TABLE_HEADER} px-4 py-2 text-left`}>Item</th>
                  <th className={`${TABLE_HEADER} px-3 py-2 text-center`}>Unit</th>
                  {SUP_FIELDS.map((f) => (
                    <th key={f.key} className={`${TABLE_HEADER} px-2 py-2 text-center`} title={f.title}>{f.label}</th>
                  ))}
                  <th className={`${TABLE_HEADER} px-3 py-2 text-center`}
                    title="Ticked: put on this store's supplier orders. Unticked: not ordered from the supplier.">Ordered</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className={`border-b border-white/5 last:border-0 ${isOn(r) ? "" : "opacity-60"}`}>
                    <td className="px-4 py-2">
                      <div className={isOn(r) ? "text-zinc-100" : "text-zinc-400 line-through decoration-zinc-600"}>{r.item_name}</div>
                      <div className="text-[11px] text-zinc-600">{r.item_code}</div>
                      {isOn(r) && offInMaster(r) && (
                        <div className="mt-0.5 text-[11px] text-amber-300">
                          Off on the Item Master, but still ordered from {r.supplier_name} here — untick Ordered to stop.
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-center text-xs text-zinc-400">{r.unit}</td>
                    {SUP_FIELDS.map(({ key: f, label }) => {
                      const k = key(r.id, f);
                      const isPar = f !== "order_step";
                      // A row with no weekday / weekend par orders against its
                      // plain par; show that in grey rather than an empty box.
                      const fallback = isPar && r[f] == null && r.par_level != null ? fmt(num(r.par_level)) : "—";
                      return (
                        <td key={f} className="px-2 py-1.5">
                          <input
                            type="number" inputMode="decimal" step="any" min="0"
                            aria-label={`${label} for ${r.item_name}`}
                            value={edits[k] !== undefined ? edits[k] : current(r, f)}
                            placeholder={fallback}
                            onChange={(e) => setEdits((p) => ({ ...p, [k]: e.target.value }))}
                            className={`${f === "order_step" ? "w-20" : "w-24"} rounded-lg border px-2 py-1 text-right text-sm tabular-nums text-white placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-violet-500 ${
                              changed(r, f) ? "border-amber-400/60 bg-amber-400/10" : "border-white/10 bg-white/5"}`}
                          />
                        </td>
                      );
                    })}
                    <td className="px-3 py-1.5 text-center">
                      <label className={`inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 ${
                        onChanged(r) ? "bg-amber-400/10 ring-1 ring-amber-400/60" : ""}`}>
                        <input type="checkbox" checked={isOn(r)}
                          aria-label={`Order ${r.item_name} from ${r.supplier_name}`}
                          onChange={(e) => {
                            const v = e.target.checked;
                            setOnEdits((p) => {
                              const n = { ...p };
                              if (v === r.is_active) delete n[r.id]; else n[r.id] = v;
                              return n;
                            });
                          }}
                          className="h-4 w-4 accent-violet-500" />
                      </label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
