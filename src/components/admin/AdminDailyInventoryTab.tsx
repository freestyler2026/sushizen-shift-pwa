"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronRight, AlertTriangle, CheckCircle2, Clock, ArrowLeft,
  Plus, Trash2, Settings2, Loader2, RefreshCw, Package,
} from "lucide-react";

import SelectDark from "@/components/SelectDark";
import { EVERY_CITY, STORE_BRANCHES, asInventoryCity, withCity, worksInEveryCity } from "@/lib/daily-inventory-city";
import StoreStockView, { STOCK_BRANCHES } from "@/components/admin/StoreStockView";
import ItemMasterStorePar, { branchLabel } from "@/components/admin/ItemMasterStorePar";
import { getAuth, getAuthHeaders, getUploadHeaders, refreshAuthFromApi } from "@/lib/auth";
import { IncomingNote, incomingFor as incomingLinesFor, type IncomingPayload } from "@/components/IncomingNote";
import {
  GLASS_CARD,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  INPUT_CLASS,
  SELECT_CLASS,
  T_LABEL,
  T_SECTION,
  TABLE_HEADER,
  TABLE_ROW,
  TABLE_CELL,
  BADGE_SUCCESS,
  BADGE_WARNING,
  BADGE_ERROR,
} from "@/lib/ui-tokens";

const API_BASE = "";

// withCity lives in @/lib/daily-inventory-city so the test can call the real
// function rather than re-implement the rule beside it. It takes the city as an
// argument with no default: this file holds a city picker, and the constant that
// used to stand in for it quietly overrode what the person had selected.


type CityKey = "manila" | "dubai";

// 支店の一覧は @/lib/daily-inventory-city に1つだけ置く。
// ここと StoreStockView がそれぞれ写しを持っていて、片方にしかドバイが
// 入っていなかった（教訓62）。
const CITY_BRANCHES: Record<CityKey, string[]> = STORE_BRANCHES;

// Keep for backward compat (auto-save, par-pattern lookup etc. that only Manila uses)
const BRANCHES = CITY_BRANCHES.manila;
const SHIFTS = ["AM", "PM", "OVERNIGHT"] as const;
const UNITS = [
  "kg", "g", "ml", "L",
  "Box", "Bag", "Bottle", "Sack", "Can", "Tin",
  "pcs", "pkt", "Tray", "Case",
  "Portion", "Batch", "Block", "Slab",
  // Legacy/abbreviated forms kept for backward compatibility with existing items
  "KG", "BTL", "PKT", "PCS", "CAN", "PTN", "LTR", "BOX",
] as const;

type SourceType = "ck" | "supplier" | "warehouse";

const SOURCE_TABS: { id: SourceType; label: string; color: string }[] = [
  { id: "supplier",  label: "Supplier",          color: "sky"    },
  { id: "ck",        label: "Central Kitchen",  color: "violet" },
  { id: "warehouse", label: "Warehouse",         color: "amber"  },
];

// Sections used internally by CK only — not delivered to store kitchens.
// Kitchen staff entering inventory via the CK tab should not see these.
// Normalize underscores to spaces before comparing (DB stores both "HOT_SAUCE_BASE" and "HOT SAUCE BASE").
const CK_INTERNAL_SECTIONS = new Set([
  "HOT SAUCE BASE", "INGREDIENTS", "KITCHEN", "MEAT ITEMS",
  "RAMEN ITEMS", "SUSHI SAUCE BASE", "VEGETABLE",
]);
const isCkInternalSection = (section: string) =>
  CK_INTERNAL_SECTIONS.has((section || "").toUpperCase().replace(/_/g, " ").trim());

// The category list decides the order on every screen that groups by
// category. Defined once: the count form and the Item Master disagreeing
// about the order is the whole thing this was meant to fix.
function orderSections(sectionNames: string[], list: InvSection[]): string[] {
  const rank = new Map(list.map((x, idx) => [x.name, idx]));
  return [...new Set(sectionNames)].sort(
    (a, b) => (rank.get(a) ?? 9999) - (rank.get(b) ?? 9999) || a.localeCompare(b)
  );
}

// Two categories can render to the same pretty label (DRY_ITEMS and DRY ITEMS
// both read "Dry Items"), which is exactly the pair someone is trying to merge.
// Show the stored name when the label would not tell them apart.
function sectionLabel(sec: string, all: string[]): string {
  const pretty = fmtSection(sec);
  return all.some((o) => o !== sec && fmtSection(o) === pretty) ? sec : pretty;
}

type InvSection = {
  name: string;
  sort_order: number;
  is_active: boolean;
  live_items: number;
  total_items: number;
};

const SOURCE_SECTION_LABELS: Record<string, string> = {
  COLD_SUSHI:      "Cold Sushi",
  COLD_SECTION:    "Cold Section",
  HOT_GRILL:       "Hot Grill",
  HOT_FRY:         "Hot Fry",
  HOT_RAMEN:       "Hot Ramen",
  HOT_SECTION:     "Hot Section",
  FROZEN_ITEMS:    "Frozen Items",
  DRY_ITEMS:       "Dry Items",
  INGREDIENTS:     "Ingredients",
  OTHER_ITEMS:     "Other Items",
  DRINK:           "Drink",
  SUPPLIER:        "Supplier",
  WAREHOUSE:       "Warehouse",
  KITCHEN:         "Kitchen",
};
function fmtSection(sec: string): string {
  return SOURCE_SECTION_LABELS[sec] ??
    sec.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}


interface InvItem {
  id: number;
  item_code: string;
  section: string;
  item_name: string;
  default_unit: string;
  min_level: number | null;
  par_level: number | null;
  sort_order: number;
  is_commissary: boolean;
  is_active: boolean;
  source_type: string;
  supplier_name?: string;
  unit_cost?: number;
  /** Dubai: the range of par the stores order to (their own patterns). Where it
   *  differs from par_level, the Item Master figure is not the one in use yet. */
  store_par_min?: number | null;
  store_par_max?: number | null;
  store_par_count?: number | null;
}

interface EntryState {
  qty: string;
  unit: string;
  note: string;
}

type EntryMap = Record<string, EntryState>;

interface ReportHeader {
  id: number;
  branch: string;
  report_date: string;
  shift: string;
  staff_name: string;
  status: string;
  submitted_at: string | null;
}

interface ReportEntry {
  id: number;
  report_id: number;
  item_code: string;
  qty: number | null;
  unit: string | null;
  note: string | null;
}

interface ReportDetail extends ReportHeader {
  entries: ReportEntry[];
}

function todayYmd() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function isManager(auth: ReturnType<typeof getAuth>): boolean {
  const r = (auth?.role || "").toUpperCase();
  return ["ADMIN", "HQ", "MANILA_MANAGEMENT", "DUBAI_MANAGEMENT"].includes(r);
}

function mergeFetchHeaders(init?: RequestInit): Headers {
  const out = new Headers(getAuthHeaders());
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => { out.set(key, value); });
  }
  return out;
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const run = () => fetch(`${API_BASE}${path}`, { ...init, headers: mergeFetchHeaders(init), cache: "no-store" });
  let res = await run();
  let text = await res.text();
  if (!res.ok && res.status === 401) {
    const current = getAuth();
    if (current?.pin && (text.includes("Invalid access token") || !current.accessToken)) {
      await refreshAuthFromApi(current, { includeMfa: true });
      res = await run();
      text = await res.text();
    }
  }
  return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
}

function StatusBadge({ qty, minLevel, parLevel }: { qty: string; minLevel: number | null; parLevel: number | null }) {
  const num = parseFloat(qty);
  if (!qty || Number.isNaN(num)) return <span className="text-xs text-zinc-600">—</span>;
  if (minLevel !== null && num < minLevel) return <span className={BADGE_ERROR}>LOW</span>;
  if (parLevel !== null && num < parLevel) return <span className={BADGE_WARNING}>WARN</span>;
  return <span className={BADGE_SUCCESS}>OK</span>;
}

function DetailStatusBadge({ qty, minLevel, parLevel }: { qty: number | null; minLevel: number | null; parLevel: number | null }) {
  if (qty === null) return <span className="text-xs text-zinc-600">—</span>;
  if (minLevel !== null && Number(qty) < Number(minLevel)) return <span className={BADGE_ERROR}>LOW</span>;
  if (parLevel !== null && Number(qty) < Number(parLevel)) return <span className={BADGE_WARNING}>WARN</span>;
  return <span className={BADGE_SUCCESS}>OK</span>;
}


function formatDate(d: string) {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${parseInt(day, 10)} ${months[parseInt(m, 10) - 1]} ${y}`;
}

// 支店名を並べない。一覧は @/lib/daily-inventory-city に1つだけ（教訓62）。
function cityFromBranch(branch: string): CityKey {
  const b = branch.toUpperCase();
  return STORE_BRANCHES.dubai.some((d) => b.includes(d)) ? "dubai" : "manila";
}

// `supplier` is set in Dubai, where each supplier gets its own request.
type GeneratedPR = { type: string; request_no: string; case_no: string; request_id: string; supplier?: string };

// The reverse of _PROC_STORE_TO_BRANCH on the backend. Only the branches that
// place supplier orders of their own appear: WH has no Daily Inventory branch to
// map to, so it returns nothing rather than borrowing CK's figures.
const BRANCH_TO_STORE: Record<string, string> = {
  "CENTRAL KITCHEN": "CK",
  PARANAQUE: "PAR",
  CUBAO: "CUB",
  TAFT: "TAFT",
};

function ReportDetailView({ detail, items, onBack }: { detail: ReportDetail; items: InvItem[]; onBack: () => void }) {
  // The report belongs to a branch, and the branch names the city. Nothing
  // on this view asks the person which city they meant, because the report
  // already answered.
  const city = cityFromBranch(detail.branch);

  // And the item list is read for THAT city, here, rather than taken on trust
  // from whatever the page loaded earlier. The parent loads it once at mount
  // for the viewer's own city, so Yusuke -- HQ, registered to Dubai -- opened a
  // Paranaque report against Dubai's 337 items, of which exactly 0 match its
  // 127 entries. The tabs then read "Supplier 22 · Central Kitchen 0 ·
  // Warehouse 0": the 22 were Manila supplier items the form view happened to
  // have merged in, and the 105 Central Kitchen lines he had recorded were
  // simply not in the list being matched against. A Manila account saw all of
  // it, which is why it looked like a permissions problem.
  const [cityItems, setCityItems] = useState<InvItem[] | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await apiFetch(withCity("/api/daily-inventory/items?active_only=false", city));
        if (!alive || !res.ok) return;
        const data = JSON.parse((await res.text()) || "[]") as InvItem[];
        if (Array.isArray(data)) setCityItems(data);
      } catch { /* fall back to what the page already had */ }
    })();
    return () => { alive = false; };
  }, [city, detail.id]);
  // Until it arrives, the list the page already held. It is the wrong city's
  // when the viewer is from the other one, which is the whole bug -- so the
  // counts below are drawn from `items` only while this is loading.
  items = cityItems ?? items;
  const entryMap: Record<string, ReportEntry> = {};
  detail.entries.forEach((e) => { entryMap[e.item_code] = e; });

  const [detailSourceTab, setDetailSourceTab] = useState<SourceType>("supplier");
  // What is already on its way. Read here rather than left to the person to ask
  // the kitchen, which is what happens today before every order.
  const [incoming, setIncoming] = useState<IncomingPayload | null>(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [orderQtys, setOrderQtys] = useState<Record<string, string>>({});
  const [orderSelected, setOrderSelected] = useState<Record<string, boolean>>({});
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderError, setOrderError] = useState("");
  const [generatedPRs, setGeneratedPRs] = useState<GeneratedPR[]>([]);
  // Lines the order was created with no price. The endpoint has always returned
  // these by name and nothing showed them, so a blank first surfaced weeks later
  // on the delivery note -- where somebody types a figure in by hand and two
  // branches end up charged differently for the same tin.
  const [unpricedLines, setUnpricedLines] = useState<{ item_name: string; unit: string }[]>([]);
  // 「値段が無い」と「値段はあるが単位が違う」を同じ見た目にしない。後者は
  // カタログに金額が入っているので「登録してください」は嘘になる（教訓97）。
  const [unitMismatch, setUnitMismatch] = useState<
    { item_name: string; inventory_unit: string; catalog_unit: string }[]
  >([]);
  // パック表記から単価を割り出した行。黙って計算するとどこから来た金額か
  // 分からないので、割り出したことと元の値を出す。
  // 「カタログに行が無い」と「行はあるが単価が空」は対応が別。前者は登録、
  // 後者は単価の記入。混ぜると登録済みのものを登録しろと言うことになる（教訓97）。
  const [noPriceAtUnit, setNoPriceAtUnit] = useState<
    { item_name: string; inventory_unit: string; catalog_unit: string; supplier_name: string }[]
  >([]);
  const [pricedFromPack, setPricedFromPack] = useState<
    { item_name: string; inventory_unit: string; catalog_unit: string; package_spec: string;
      catalog_price: number; derived_price: number }[]
  >([]);
  // 頼んだ数と違う数を発注した品。最低発注量も刻みも正しい処理だが、
  // 黙って効くと「自分が入れた数と発注書が違う」になる（教訓73）。
  const [qtyAdjusted, setQtyAdjusted] = useState<
    { item_name: string; unit: string; asked: number; ordered: number; why: string }[]
  >([]);

  const incomingStore = BRANCH_TO_STORE[(detail.branch || "").toUpperCase()] || "";
  useEffect(() => {
    if (!incomingStore) { setIncoming(null); return; }
    let alive = true;
    void (async () => {
      try {
        const r = await apiFetch(
          `/api/admin/procurement/incoming-stock?city=${cityFromBranch(detail.branch)}`
          + `&store=${encodeURIComponent(incomingStore)}`);
        if (!alive) return;
        setIncoming(r.ok ? ((await r.json()) as IncomingPayload) : null);
      } catch {
        if (alive) setIncoming(null);
      }
    })();
    return () => { alive = false; };
  }, [incomingStore, detail.branch]);

  const incomingFor = (itemName: string) => incomingLinesFor(incoming, itemName);

  // Direct Purchase from supplier WARN/LOW items
  const [dpModalOpen, setDpModalOpen] = useState(false);
  const [dpCreatePin, setDpCreatePin] = useState("");
  const [dpCreating, setDpCreating] = useState(false);
  const [dpCreateResult, setDpCreateResult] = useState<{ vendor: string; ok: boolean; msg: string }[]>([]);
  const [dpOrderQtys, setDpOrderQtys] = useState<Record<string, string>>({});
  const [dpOrderSelected, setDpOrderSelected] = useState<Record<string, boolean>>({});

  // Par patterns
  const [patterns, setPatterns] = useState<string[]>([]);
  const [activePattern, setActivePattern] = useState("");
  const [patternLookup, setPatternLookup] = useState<Record<string, number>>({});
  const [modalOrderItems, setModalOrderItems] = useState<{ item: InvItem; entry: ReportEntry }[]>([]);

  useEffect(() => {
    // par の合成（WAREHOUSE_<曜日> を土台に <支店>_<曜日> で上書き）は
    // サーバに1つ置いた。ここで同じ合成をもう一度書くと、在庫表示と
    // この画面が同じ品について別の par を出す（教訓62）。
    if (!detail.report_date || !detail.branch) return;
    apiFetch(withCity("/api/daily-inventory/par-patterns", city))
      .then((r) => r.json())
      .then((d: { patterns?: string[] }) => setPatterns(d.patterns || []))
      .catch(() => {});
    apiFetch(withCity(`/api/daily-inventory/par?branch=${encodeURIComponent(detail.branch)}&date=${encodeURIComponent(detail.report_date)}`, city))
      .then((r) => r.json())
      .then((d: { par?: Record<string, number>; patterns_used?: string[] }) => {
        setPatternLookup(d.par || {});
        const used = d.patterns_used || [];
        setActivePattern(used.length ? used[used.length - 1] : "");
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function handlePatternChange(name: string) {
    setActivePattern(name);
    if (!name) { setPatternLookup({}); return; }
    try {
      const r = await apiFetch(withCity(`/api/daily-inventory/par-patterns/${encodeURIComponent(name)}/items`, city));
      const d = await r.json() as { items?: { item_code: string; par_level: number }[] };
      const lookup: Record<string, number> = {};
      (d.items || []).forEach((it) => { lookup[it.item_code] = it.par_level; });
      setPatternLookup(lookup);
    } catch {}
  }

  function openOrderModal() {
    const qtys: Record<string, string> = {};
    const sel: Record<string, boolean> = {};
    const newModalItems: { item: InvItem; entry: ReportEntry }[] = [];
    items.filter((item) => item.source_type === detailSourceTab).forEach((item) => {
      const entry = entryMap[item.item_code];
      if (!entry || entry.qty === null) return;
      const par = (activePattern && patternLookup[item.item_code] !== undefined)
        ? patternLookup[item.item_code]
        : item.par_level;
      if (par === null || par === undefined) {
        // Warehouse items without par level: include in modal unselected so user can manually request
        if (item.source_type === "warehouse") {
          newModalItems.push({ item, entry });
          qtys[item.item_code] = "";
          sel[item.item_code] = false;
        }
        return;
      }
      if (Number(entry.qty) < par) {
        const deficit = Math.max(0, Math.round((par - Number(entry.qty)) * 1000) / 1000);
        newModalItems.push({ item, entry });
        qtys[item.item_code] = deficit > 0 ? String(deficit) : "";
        sel[item.item_code] = deficit > 0;
      }
    });
    setModalOrderItems(newModalItems);
    setOrderQtys(qtys); setOrderSelected(sel); setOrderError(""); setGeneratedPRs([]); setOrderModalOpen(true);
  }

  function getEffectivePar(item: InvItem): number | null {
    if (activePattern && patternLookup[item.item_code] !== undefined) return patternLookup[item.item_code];
    return item.par_level;
  }

  // Which par the order uses. The store's own pattern overrides the Item Master,
  // and the two read the same on screen otherwise (Business Bay ordered PD Shrimp
  // to 7.28 kg while the Item Master said 2).
  function parSourceLabel(item: InvItem): string {
    // "store par", not a pattern's name: Manila merges a warehouse base under the
    // branch's own, and the last pattern used is not always where a figure came from.
    if (activePattern && patternLookup[item.item_code] !== undefined) return " (store par)";
    return item.par_level != null ? " (Item Master par)" : "";
  }

  // Computed after patternLookup is available so effective par (pattern override) is used
  const lowItems: { item: InvItem; entry: ReportEntry }[] = [];
  const warnItems: { item: InvItem; entry: ReportEntry }[] = [];
  items.forEach((item) => {
    const entry = entryMap[item.item_code];
    if (!entry || entry.qty === null) return;
    const effectivePar = getEffectivePar(item);
    if (item.min_level !== null && Number(entry.qty) < Number(item.min_level)) lowItems.push({ item, entry });
    else if (effectivePar !== null && Number(entry.qty) < effectivePar) warnItems.push({ item, entry });
  });

  const orderItems = [...lowItems, ...warnItems];

  async function submitGenerateOrder() {
    const auth = getAuth();
    const requestedBy = auth?.staffName || detail.staff_name || "";
    if (!requestedBy) { setOrderError("Could not identify current user."); return; }
    const selectedItems = modalOrderItems.filter(({ item }) => orderSelected[item.item_code])
      .map(({ item }) => ({ item_code: item.item_code, order_qty: parseFloat(orderQtys[item.item_code] || "0") }))
      .filter((x) => x.order_qty > 0);
    if (!selectedItems.length) { setOrderError("Select at least one item with a quantity > 0."); return; }
    setOrderBusy(true); setOrderError("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/reports/${detail.id}/generate-order`, city), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requested_by: requestedBy, items: selectedItems }),
      });
      const json = await res.json() as {
        ok?: boolean; created?: GeneratedPR[]; detail?: unknown;
        unpriced?: { item_name: string; unit: string }[];
        price_unit_mismatch?: { item_name: string; inventory_unit: string; catalog_unit: string }[];
        price_from_pack?: { item_name: string; inventory_unit: string; catalog_unit: string;
                            package_spec: string; catalog_price: number; derived_price: number }[];
        no_price_at_unit?: { item_name: string; inventory_unit: string; catalog_unit: string;
                             supplier_name: string }[];
        qty_adjusted?: { item_name: string; unit: string; asked: number; ordered: number;
                         why: string }[];
      };
      if (!res.ok) {
        const msg = typeof json.detail === "string" ? json.detail : "Failed to generate order";
        throw new Error(msg);
      }
      setGeneratedPRs((json.created as GeneratedPR[]) || []);
      setUnpricedLines(Array.isArray(json.unpriced) ? json.unpriced : []);
      setUnitMismatch(Array.isArray(json.price_unit_mismatch) ? json.price_unit_mismatch : []);
      setPricedFromPack(Array.isArray(json.price_from_pack) ? json.price_from_pack : []);
      setNoPriceAtUnit(Array.isArray(json.no_price_at_unit) ? json.no_price_at_unit : []);
      setQtyAdjusted(Array.isArray(json.qty_adjusted) ? json.qty_adjusted : []);
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Unknown error");
    } finally { setOrderBusy(false); }
  }

  const dpOrderGroups = (() => {
    const groups: Record<string, { item: InvItem; entry: ReportEntry; qty: number }[]> = {};
    [...lowItems, ...warnItems].forEach(({ item, entry }) => {
      if (item.source_type !== "supplier") return;
      const sup = (item.supplier_name || "").trim();
      if (!sup || sup === "—" || sup === "-") return;
      if (entry.qty === null) return;
      const par = getEffectivePar(item);
      if (par === null) return;
      const toOrder = Math.max(0, Math.round((par - Number(entry.qty)) * 1000) / 1000);
      if (toOrder <= 0) return;
      if (!groups[sup]) groups[sup] = [];
      groups[sup].push({ item, entry, qty: toOrder });
    });
    return groups;
  })();

  function openDpModal() {
    const qtys: Record<string, string> = {};
    const sel: Record<string, boolean> = {};
    Object.values(dpOrderGroups).flat().forEach(({ item, qty }) => {
      qtys[item.item_code] = String(qty);
      sel[item.item_code] = true;
    });
    setDpOrderQtys(qtys);
    setDpOrderSelected(sel);
    setDpCreatePin("");
    setDpCreateResult([]);
    setDpModalOpen(true);
  }

  async function handleDpCreateOrders() {
    if (!dpCreatePin) return;
    const auth = getAuth();
    const today = todayYmd();
    setDpCreating(true);
    const results: { vendor: string; ok: boolean; msg: string }[] = [];
    for (const [vendorName, group] of Object.entries(dpOrderGroups)) {
      const selectedItems = group
        .filter(({ item }) => dpOrderSelected[item.item_code])
        .map(({ item }) => ({
          item_name: item.item_name,
          category: item.section,
          qty: parseFloat(dpOrderQtys[item.item_code] || "0"),
          unit: item.default_unit,
          unit_price: 0,
        }))
        .filter((x) => x.qty > 0);
      if (!selectedItems.length) continue;
      const fd = new FormData();
      fd.append("approver_name", auth?.staffName || "");
      fd.append("pin", dpCreatePin);
      fd.append("city", cityFromBranch(detail.branch));
      fd.append("store_code", detail.branch.toUpperCase().replace(/\s+/g, "_").slice(0, 20));
      fd.append("vendor_name", vendorName);
      fd.append("request_date", today);
      fd.append("notes", `Auto-created from Daily Inventory ${detail.branch} (${today})`);
      fd.append("items_json", JSON.stringify(selectedItems));
      try {
        const res = await fetch(`${API_BASE}/api/admin/procurement/direct-purchase`, {
          method: "POST",
          headers: new Headers(getUploadHeaders()),
          body: fd,
        });
        const data = await res.json() as { request_no?: string; detail?: string };
        if (!res.ok) throw new Error(data.detail || "Failed");
        results.push({ vendor: vendorName, ok: true, msg: data.request_no || "Created" });
      } catch (e) {
        results.push({ vendor: vendorName, ok: false, msg: e instanceof Error ? e.message : "Error" });
      }
    }
    setDpCreating(false);
    setDpCreateResult(results);
  }

  const filteredItems = items.filter((i) => i.source_type === detailSourceTab);
  const sections = [...new Set(filteredItems.map((i) => i.section))];
  const hasCostData = filteredItems.some((i) => {
    const entry = entryMap[i.item_code];
    return (i.unit_cost ?? 0) > 0 && entry !== undefined;
  });
  const grandTotalValue = filteredItems.reduce((sum, item) => {
    const entry = entryMap[item.item_code];
    if (!entry || entry.qty === null || !(item.unit_cost ?? 0)) return sum;
    return sum + Number(entry.qty) * Number(item.unit_cost);
  }, 0);
  const filledCount = detail.entries.filter((e) => e.qty !== null).length;
  const entryCountByType = (st: string) =>
    items.filter((i) => i.source_type === st && entryMap[i.item_code] !== undefined).length;
  const warehouseEntryCount = items.filter(
    (i) => i.source_type === "warehouse" && entryMap[i.item_code] && entryMap[i.item_code].qty !== null
  ).length;

  return (
    <div className="space-y-5">
      <div className={`${GLASS_CARD} p-5`}>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className={T_LABEL}>Report Detail</p>
            <h2 className="mt-1 text-xl font-semibold text-white">
              {detail.branch} — {formatDate(detail.report_date)} · {detail.shift}
            </h2>
            <p className="mt-1 text-sm text-zinc-400">Staff: {detail.staff_name}</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <span className={detail.status === "SUBMITTED" ? BADGE_SUCCESS : BADGE_WARNING}>
              {detail.status === "SUBMITTED" ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
              {detail.status}
            </span>
            {detail.submitted_at && <p className="text-xs text-zinc-500">Submitted {new Date(detail.submitted_at).toLocaleString()}</p>}
          </div>
        </div>
        <div className="flex items-center gap-4 border-t border-white/5 pt-3">
          <p className="text-sm text-zinc-400"><span className="font-semibold text-white">{filledCount}</span> items recorded</p>
          {lowItems.length > 0 && <span className={BADGE_ERROR}>{lowItems.length} LOW</span>}
          {warnItems.length > 0 && <span className={BADGE_WARNING}>{warnItems.length} WATCH</span>}
        </div>
      </div>

      {orderItems.length > 0 && (
        <div className="rounded-2xl border border-red-500/30 bg-red-500/8 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-400" />
              <p className="text-sm font-semibold text-red-300">
                Below Par — {orderItems.length} item{orderItems.length > 1 ? "s" : ""} need restocking
              </p>
            </div>
            {detail.status === "SUBMITTED" && (
              <div className="flex items-center gap-2 flex-wrap">
                {patterns.length > 0 && (
                  <select
                    value={activePattern}
                    onChange={(e) => void handlePatternChange(e.target.value)}
                    className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1.5 text-xs text-zinc-300 focus:outline-none focus:ring-1 focus:ring-violet-500"
                  >
                    <option value="">Default Par</option>
                    {patterns.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                )}
                <button onClick={openOrderModal} className="rounded-lg border border-red-400/40 bg-red-500/15 px-3 py-1.5 text-xs font-semibold text-red-200 transition hover:bg-red-500/25">
                  Generate Purchase Request
                </button>
                {/* Not in Dubai: Generate Purchase Request already makes one request per
                    supplier there, and this path sends the branch name as the store
                    code (BUSINESS_BAY, not BB) with price 0. Never used in either
                    city (2026-10-17). */}
                {city !== "dubai" && Object.keys(dpOrderGroups).length > 0 && (
                  <button onClick={openDpModal}
                    className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25">
                    Create Direct Purchase ({Object.keys(dpOrderGroups).length} supplier{Object.keys(dpOrderGroups).length > 1 ? "s" : ""})
                  </button>
                )}
              </div>
            )}
          </div>
          <ul className="space-y-1">
            {lowItems.map(({ item, entry }) => (
              <li key={item.item_code} className="text-xs text-red-200/80">
                <span className="font-medium text-red-200">{item.item_name}</span>
                {" "}— {entry.qty} {entry.unit ?? item.default_unit}
                {getEffectivePar(item) !== null && <span className="text-red-400/70"> (par {getEffectivePar(item)})</span>}
              </li>
            ))}
            {warnItems.map(({ item, entry }) => (
              <li key={item.item_code} className="text-xs text-amber-200/80">
                <span className="font-medium text-amber-200">{item.item_name}</span>
                {" "}— {entry.qty} {entry.unit ?? item.default_unit}
                {getEffectivePar(item) !== null && <span className="text-amber-400/70"> (par {getEffectivePar(item)})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Warehouse restock request — shown when Warehouse tab is active and items were recorded */}
      {detailSourceTab === "warehouse" && warehouseEntryCount > 0 && detail.status === "SUBMITTED" && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/8 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-amber-400" />
              <p className="text-sm font-semibold text-amber-300">
                {warehouseEntryCount} warehouse item{warehouseEntryCount > 1 ? "s" : ""} recorded — request restock?
              </p>
            </div>
            <button onClick={openOrderModal} className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25">
              Generate Purchase Request
            </button>
          </div>
        </div>
      )}

      {orderModalOpen && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-slate-900 shadow-2xl">
            <div className="border-b border-white/8 px-6 py-4">
              <h3 className="text-base font-semibold text-white">Generate Purchase Request</h3>
              <p className="mt-0.5 text-xs text-zinc-400">
                {detail.branch} · {formatDate(detail.report_date)}
                {activePattern && <span className="ml-2 rounded bg-violet-500/20 px-1.5 py-0.5 text-violet-300">{activePattern}</span>}
              </p>
            </div>
            {generatedPRs.length > 0 ? (
              <div className="px-6 py-5 space-y-3">
                <p className="text-sm font-semibold text-emerald-300">Draft orders created!</p>
                <p className="text-xs text-amber-300/80">Each order is saved as <strong>DRAFT</strong>. Go to the Hub, review quantities, then click <strong>Submit</strong>.</p>
                {unpricedLines.length > 0 && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 px-4 py-3">
                    <p className="text-xs font-semibold text-amber-200">
                      {unpricedLines.length} line(s) have no price — the catalogue has no entry
                      under this exact name and unit.
                    </p>
                    <ul className="mt-1.5 space-y-0.5">
                      {unpricedLines.map((u) => (
                        <li key={`${u.item_name}-${u.unit}`} className="text-[11px] text-amber-300/90">
                          {u.item_name} <span className="text-amber-400/70">({u.unit})</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1.5 text-[11px] text-amber-300/70">
                      Report these rather than typing a price on the delivery note — a figure
                      entered there applies to one branch only.
                    </p>
                  </div>
                )}
                {qtyAdjusted.length > 0 && (
                  <div className="rounded-xl border border-sky-500/40 bg-sky-950/25 px-4 py-3">
                    <p className="text-xs font-semibold text-sky-200">
                      {qtyAdjusted.length} line{qtyAdjusted.length !== 1 ? "s were" : " was"}{" "}
                      ordered in a different quantity than you asked for.
                    </p>
                    <ul className="mt-1.5 space-y-0.5">
                      {qtyAdjusted.map((a) => (
                        <li key={`qa-${a.item_name}-${a.unit}`} className="text-[11px] text-sky-300/90">
                          {a.item_name}: asked {a.asked} {a.unit} &rarr;{" "}
                          <span className="font-semibold">ordered {a.ordered} {a.unit}</span>
                          <span className="text-sky-400/70"> — {a.why}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1.5 text-[11px] text-sky-300/70">
                      The order carries the quantity above, not the one on the count sheet. A branch
                      step is set on Store Par Levels; a catalogue step on Cost Calculation.
                    </p>
                  </div>
                )}
                {noPriceAtUnit.length > 0 && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 px-4 py-3">
                    <p className="text-xs font-semibold text-amber-200">
                      {noPriceAtUnit.length} line{noPriceAtUnit.length !== 1 ? "s are" : " is"} in
                      the catalogue with the right unit, but that row carries no price.
                    </p>
                    <ul className="mt-1.5 space-y-0.5">
                      {noPriceAtUnit.map((m) => (
                        <li key={`np-${m.item_name}-${m.inventory_unit}`} className="text-[11px] text-amber-300/90">
                          {m.item_name} <span className="text-amber-400/70">({m.catalog_unit})</span>
                          {m.supplier_name ? ` — ${m.supplier_name}` : ""}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1.5 text-[11px] text-amber-300/70">
                      Do not register these — they are registered. Fill in the unit price on that
                      catalogue row.
                    </p>
                  </div>
                )}
                {unitMismatch.length > 0 && (
                  <div className="rounded-xl border border-orange-500/40 bg-orange-950/25 px-4 py-3">
                    <p className="text-xs font-semibold text-orange-200">
                      {unitMismatch.length} line{unitMismatch.length !== 1 ? "s are" : " is"} priced
                      by a different unit in the catalogue, so no price was taken.
                    </p>
                    <ul className="mt-1.5 space-y-0.5">
                      {unitMismatch.map((m) => (
                        <li key={`${m.item_name}-${m.inventory_unit}`} className="text-[11px] text-orange-300/90">
                          {m.item_name} — counted in <strong>{m.inventory_unit}</strong>, catalogue
                          sells it by <strong>{m.catalog_unit || "—"}</strong>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1.5 text-[11px] text-orange-300/70">
                      Do not register a second catalogue row. Either count it in the unit the
                      catalogue uses, or fill that row&rsquo;s <strong>package spec</strong> with what
                      one pack holds (&ldquo;25kg&rdquo;, &ldquo;500g&rdquo;) — the price is then worked out
                      from it. A price copied across units is wrong by the size of the pack.
                    </p>
                  </div>
                )}
                {pricedFromPack.length > 0 && (
                  <div className="rounded-xl border border-sky-500/30 bg-sky-950/20 px-4 py-3">
                    <p className="text-xs font-semibold text-sky-200">
                      {pricedFromPack.length} line{pricedFromPack.length !== 1 ? "s were" : " was"} priced
                      from the pack, not straight from the catalogue:
                    </p>
                    <ul className="mt-1.5 space-y-0.5">
                      {pricedFromPack.map((m) => (
                        <li key={`${m.item_name}-${m.inventory_unit}`} className="text-[11px] text-sky-300/90">
                          {m.item_name} — ₱{m.catalog_price.toFixed(2)} per {m.catalog_unit} of {m.package_spec}
                          {" → "}
                          <strong>₱{m.derived_price.toFixed(2)} per {m.inventory_unit}</strong>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {generatedPRs.map((pr) => (
                  <div key={pr.request_id} className="flex items-center justify-between rounded-xl border border-white/8 bg-white/5 px-4 py-3">
                    <div><p className="text-xs font-semibold text-zinc-300">{pr.type} Order{pr.supplier ? ` — ${pr.supplier}` : ""}</p><p className="text-xs text-zinc-500">{pr.request_no}</p></div>
                    <a href="/admin/procurement/hub" className="rounded-lg border border-violet-500/40 bg-violet-500/15 px-3 py-1 text-xs font-semibold text-violet-200 hover:bg-violet-500/25">Review →</a>
                  </div>
                ))}
                <div className="pt-2 flex justify-end"><button onClick={() => setOrderModalOpen(false)} className={SECONDARY_BUTTON}>Close</button></div>
              </div>
            ) : (
              <div className="px-6 py-4 space-y-3 max-h-[60vh] overflow-y-auto">
                {/* What the incoming figures do and do not cover. Both counts are
                    stated because a quantity that quietly leaves things out is
                    worse than one that says what it left out. */}
                {incoming && (incoming.line_count > 0 || incoming.stale_excluded > 0) && (
                  <div className="rounded-xl border border-sky-500/25 bg-sky-950/20 px-3 py-2">
                    <p className="text-[11px] text-sky-200">
                      <span className="font-semibold">Incoming</span> shows orders already placed and
                      not yet received, in the unit they were ordered in —{" "}
                      <span className="text-amber-300">⚠</span> means the sheet counts that item
                      differently, so convert before adding.
                    </p>
                    <p className="mt-1 text-[11px] text-sky-300/80">
                      {incoming.line_count} line(s) on their way
                      {incoming.not_on_sheet.length > 0
                        && ` · ${incoming.not_on_sheet.length} not counted on this sheet (${incoming.not_on_sheet.map((l) => l.item_name).join(", ")})`}
                      {incoming.stale_excluded > 0
                        && ` · ${incoming.stale_excluded} order(s) more than ${incoming.stale_days} days past their delivery date are not counted — those need closing, not re-ordering`}
                    </p>
                  </div>
                )}
                {modalOrderItems.filter(({ item }) => !item.is_commissary).length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">Supplier Items</p>
                    {modalOrderItems.filter(({ item }) => !item.is_commissary).map(({ item, entry }) => (
                      <div key={item.item_code} className="mb-2 flex items-center gap-3">
                        <input type="checkbox" checked={!!orderSelected[item.item_code]}
                          onChange={(e) => setOrderSelected((p) => ({ ...p, [item.item_code]: e.target.checked }))}
                          className="h-4 w-4 rounded border-zinc-600 accent-violet-500" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-zinc-200">{item.item_name}</p>
                          <p className="text-xs text-zinc-500">
                            Stock: {entry.qty} / Par: {getEffectivePar(item)} {entry.unit ?? item.default_unit}{parSourceLabel(item)}
                            <IncomingNote lines={incomingFor(item.item_name)} />
                          </p>
                        </div>
                        <input type="number" min="0" step="0.001" value={orderQtys[item.item_code] ?? ""} placeholder="qty"
                          onChange={(e) => setOrderQtys((p) => ({ ...p, [item.item_code]: e.target.value }))}
                          className="w-20 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-right text-sm text-white focus:outline-none focus:ring-1 focus:ring-violet-500" />
                        <span className="text-xs text-zinc-500 w-10">{entry.unit ?? item.default_unit}</span>
                      </div>
                    ))}
                  </div>
                )}
                {modalOrderItems.filter(({ item }) => item.is_commissary).length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">Central Kitchen Items</p>
                    {modalOrderItems.filter(({ item }) => item.is_commissary).map(({ item, entry }) => (
                      <div key={item.item_code} className="mb-2 flex items-center gap-3">
                        <input type="checkbox" checked={!!orderSelected[item.item_code]}
                          onChange={(e) => setOrderSelected((p) => ({ ...p, [item.item_code]: e.target.checked }))}
                          className="h-4 w-4 rounded border-zinc-600 accent-violet-500" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-zinc-200">{item.item_name}</p>
                          <p className="text-xs text-zinc-500">
                            Stock: {entry.qty} / Par: {getEffectivePar(item)} {entry.unit ?? item.default_unit}{parSourceLabel(item)}
                            <IncomingNote lines={incomingFor(item.item_name)} />
                          </p>
                        </div>
                        <input type="number" min="0" step="0.001" value={orderQtys[item.item_code] ?? ""} placeholder="qty"
                          onChange={(e) => setOrderQtys((p) => ({ ...p, [item.item_code]: e.target.value }))}
                          className="w-20 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-right text-sm text-white focus:outline-none focus:ring-1 focus:ring-violet-500" />
                        <span className="text-xs text-zinc-500 w-10">{entry.unit ?? item.default_unit}</span>
                      </div>
                    ))}
                  </div>
                )}
                {modalOrderItems.length === 0 && (
                  <p className="text-xs text-zinc-500 py-2">No items are below par for this pattern.</p>
                )}
                {orderError && <p className="text-xs text-red-400">{orderError}</p>}
              </div>
            )}
            {generatedPRs.length === 0 && (
              <div className="flex justify-end gap-3 border-t border-white/8 px-6 py-4">
                <button onClick={() => setOrderModalOpen(false)} className={SECONDARY_BUTTON} disabled={orderBusy}>Cancel</button>
                <button onClick={() => void submitGenerateOrder()} className={PRIMARY_BUTTON} disabled={orderBusy}>
                  {orderBusy ? "Generating…" : "Generate Orders"}
                </button>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Direct Purchase modal */}
      {dpModalOpen && createPortal(
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-slate-900 shadow-2xl">
            <div className="border-b border-white/8 px-6 py-4">
              <h3 className="text-base font-semibold text-white">Create Direct Purchase Orders</h3>
              <p className="mt-0.5 text-xs text-zinc-400">{detail.branch} · {formatDate(detail.report_date)} · {Object.keys(dpOrderGroups).length} supplier{Object.keys(dpOrderGroups).length > 1 ? "s" : ""}</p>
            </div>
            {dpCreateResult.length > 0 ? (
              <div className="px-6 py-5 space-y-3">
                <p className="text-sm font-semibold text-emerald-300">Orders processed!</p>
                <p className="text-xs text-amber-300/80">Unit prices are set to 0 — update them in Procurement before approving.</p>
                {dpCreateResult.map((r) => (
                  <div key={r.vendor} className="flex items-center justify-between rounded-xl border border-white/8 bg-white/5 px-4 py-3">
                    <div>
                      <p className="text-xs font-semibold text-zinc-300">{r.vendor}</p>
                      <p className={`text-xs ${r.ok ? "text-emerald-400" : "text-red-400"}`}>{r.ok ? `✓ ${r.msg}` : `✕ ${r.msg}`}</p>
                    </div>
                    {r.ok && <a href="/admin/procurement/hub" className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/25">Review →</a>}
                  </div>
                ))}
                <div className="pt-2 flex justify-end"><button onClick={() => setDpModalOpen(false)} className={SECONDARY_BUTTON}>Close</button></div>
              </div>
            ) : (
              <>
                <div className="px-6 py-4 space-y-3 max-h-[60vh] overflow-y-auto">
                  <p className="text-xs text-zinc-500">Orders will be created per supplier for checked items. Unit prices will be set to 0 — update before approving in Procurement.</p>
                  {Object.entries(dpOrderGroups).map(([vendor, group]) => (
                    <div key={vendor} className="rounded-xl border border-white/8 bg-white/5">
                      <div className="flex items-center justify-between px-4 py-2.5 border-b border-white/8">
                        <p className="text-xs font-semibold text-sky-300">{vendor}</p>
                        <span className="text-[10px] text-zinc-500">
                          {group.filter(({ item }) => dpOrderSelected[item.item_code]).length}/{group.length} items
                        </span>
                      </div>
                      <div className="divide-y divide-white/5">
                        {group.map(({ item, entry }) => {
                          const par = getEffectivePar(item);
                          const unit = entry.unit ?? item.default_unit;
                          const checked = dpOrderSelected[item.item_code] ?? true;
                          return (
                            <div key={item.item_code} className={`flex items-center gap-3 px-4 py-2.5 ${!checked ? "opacity-40" : ""}`}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => setDpOrderSelected((p) => ({ ...p, [item.item_code]: e.target.checked }))}
                                className="h-4 w-4 flex-shrink-0 rounded accent-sky-400 cursor-pointer"
                              />
                              <div className="flex-1 min-w-0">
                                <p className="text-xs font-medium text-zinc-200 truncate">{item.item_name}</p>
                                <p className="text-[10px] text-zinc-500">
                                  Stock: {Number(entry.qty).toLocaleString()} {unit}
                                  {par !== null && <> / Par: {par} {unit}</>}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.001"
                                  value={dpOrderQtys[item.item_code] ?? ""}
                                  onChange={(e) => setDpOrderQtys((p) => ({ ...p, [item.item_code]: e.target.value }))}
                                  disabled={!checked}
                                  className="w-20 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-right text-xs text-white focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-40"
                                />
                                <span className="text-[10px] text-zinc-500 w-8">{unit}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <div className="space-y-1 pt-1">
                    <p className="text-xs text-zinc-400">Your PIN (required to create orders)</p>
                    <input
                      type="password"
                      value={dpCreatePin}
                      onChange={(e) => setDpCreatePin(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter" && dpCreatePin) void handleDpCreateOrders(); }}
                      placeholder="Enter PIN"
                      className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>
                </div>
                {(() => {
                  const activeVendors = Object.entries(dpOrderGroups).filter(([, group]) =>
                    group.some(({ item }) => dpOrderSelected[item.item_code] && parseFloat(dpOrderQtys[item.item_code] || "0") > 0)
                  ).length;
                  return (
                    <div className="flex justify-end gap-3 border-t border-white/8 px-6 py-4">
                      <button onClick={() => setDpModalOpen(false)} className={SECONDARY_BUTTON} disabled={dpCreating}>Cancel</button>
                      <button
                        onClick={() => void handleDpCreateOrders()}
                        className="rounded-xl border border-sky-500/40 bg-sky-500/20 px-4 py-2 text-sm font-semibold text-sky-200 transition hover:bg-sky-500/30 disabled:opacity-50"
                        disabled={dpCreating || !dpCreatePin || activeVendors === 0}
                      >
                        {dpCreating ? "Creating…" : `Create ${activeVendors} Order${activeVendors !== 1 ? "s" : ""}`}
                      </button>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Source type tabs */}
      <div className="flex gap-1.5">
        {SOURCE_TABS.map((tab) => {
          const count = entryCountByType(tab.id);
          const active = detailSourceTab === tab.id;
          const activeClass = tab.id === "ck"
            ? "border-violet-500/40 bg-violet-500/20 text-violet-200"
            : tab.id === "supplier"
            ? "border-sky-500/40 bg-sky-500/20 text-sky-200"
            : "border-amber-500/40 bg-amber-500/20 text-amber-200";
          const badgeActive = tab.id === "ck"
            ? "bg-violet-500/30"
            : tab.id === "supplier"
            ? "bg-sky-500/30"
            : "bg-amber-500/30";
          return (
            <button key={tab.id} type="button"
              onClick={() => setDetailSourceTab(tab.id as SourceType)}
              className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all ${
                active ? activeClass : "border-white/10 bg-white/3 text-zinc-400 hover:text-zinc-200"
              }`}>
              {tab.label}
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] ${active ? badgeActive : "bg-white/10"}`}>{count}</span>
            </button>
          );
        })}
      </div>

      {hasCostData && grandTotalValue > 0 && (
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/8 px-5 py-3 flex items-center justify-between">
          <span className="text-sm font-semibold text-emerald-300">Total Inventory Value</span>
          <span className="font-mono text-lg font-bold text-emerald-200">{grandTotalValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
      )}

      {sections.map((sec) => {
        const sectionItems = filteredItems.filter((i) => i.section === sec);
        const sectionEntries = sectionItems.filter((i) => entryMap[i.item_code]);
        if (sectionEntries.length === 0) return null;
        const sectionValue = sectionItems.reduce((sum, item) => {
          const entry = entryMap[item.item_code];
          if (!entry || entry.qty === null || !(item.unit_cost ?? 0)) return sum;
          return sum + Number(entry.qty) * Number(item.unit_cost);
        }, 0);
        return (
          <div key={sec} className={GLASS_CARD}>
            <div className="flex items-center justify-between border-b border-white/5 px-5 py-3">
              <h3 className={T_SECTION}>{fmtSection(sec)}</h3>
              <div className="flex items-center gap-3">
                {hasCostData && sectionValue > 0 && (
                  <span className="text-xs font-mono text-emerald-300">{sectionValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                )}
                <span className="text-xs text-zinc-500">{sectionEntries.length} entries</span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/5">
                    <th className={`${TABLE_HEADER} px-5 py-3 text-left`}>Item</th>
                    <th className={`${TABLE_HEADER} px-3 py-3 text-right`}>Qty</th>
                    <th className={`${TABLE_HEADER} px-3 py-3 text-left`}>Unit</th>
                    {hasCostData && <th className={`${TABLE_HEADER} px-3 py-3 text-right`}>Cost</th>}
                    {hasCostData && <th className={`${TABLE_HEADER} px-3 py-3 text-right`}>Value</th>}
                    <th className={`${TABLE_HEADER} px-3 py-3 text-center`}>Status</th>
                    <th className={`${TABLE_HEADER} px-5 py-3 text-left`}>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {sectionItems.map((item) => {
                    const entry = entryMap[item.item_code];
                    if (!entry) return null;
                    const effectivePar = getEffectivePar(item);
                    const isLow = item.min_level !== null && entry.qty !== null && Number(entry.qty) < Number(item.min_level);
                    const isWarn = !isLow && effectivePar !== null && entry.qty !== null && Number(entry.qty) < effectivePar;
                    const unitCost = Number(item.unit_cost ?? 0);
                    const lineValue = (unitCost > 0 && entry.qty !== null) ? Number(entry.qty) * unitCost : null;
                    return (
                      <tr key={item.item_code} className={[TABLE_ROW, isLow ? "bg-red-500/5" : isWarn ? "bg-amber-500/5" : ""].join(" ")}>
                        <td className={`${TABLE_CELL} px-5`}>
                          <span className={isLow ? "text-red-300" : isWarn ? "text-amber-300" : "text-zinc-200"}>{item.item_name}</span>
                          {effectivePar !== null && <span className="ml-2 text-xs text-zinc-600">par {effectivePar}</span>}
                        </td>
                        <td className={`${TABLE_CELL} px-3 text-right font-mono`}>{entry.qty ?? "—"}</td>
                        <td className={`${TABLE_CELL} px-3 text-zinc-400`}>{entry.unit ?? item.default_unit}</td>
                        {hasCostData && <td className={`${TABLE_CELL} px-3 text-right font-mono text-zinc-500 text-xs`}>{unitCost > 0 ? unitCost.toFixed(2) : "—"}</td>}
                        {hasCostData && <td className={`${TABLE_CELL} px-3 text-right font-mono text-zinc-300 text-xs`}>{lineValue !== null ? lineValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</td>}
                        <td className={`${TABLE_CELL} px-3 text-center`}><DetailStatusBadge qty={entry.qty} minLevel={item.min_level} parLevel={effectivePar} /></td>
                        <td className={`${TABLE_CELL} px-5 text-zinc-500`}>{entry.note || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      <button type="button" onClick={onBack} className={`${SECONDARY_BUTTON} flex items-center gap-2 text-sm`}>
        <ArrowLeft className="h-4 w-4" />Back to History
      </button>
    </div>
  );
}

// ── Item Master Management ─────────────────────────────────────────────────

interface ItemMasterProps {
  onBack: () => void;
  city: CityKey;
}

function ItemMasterView({ onBack, city }: ItemMasterProps) {
  const [sourceFilter, setSourceFilter] = useState<SourceType>("ck");
  // Whose par the table shows: "" is the item's own default, a branch is that
  // store's par and order step per order day, edited in place (Yusuke,
  // 2026-12-07 -- it used to mean exporting the store's Excel and importing it).
  const [parBranch, setParBranch] = useState("");
  const [parBranches, setParBranches] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    apiFetch(withCity("/api/daily-inventory/store-par/branches", city))
      .then((r) => r.json() as Promise<{ branches?: string[] }>)
      .then((d) => { if (live) { setParBranches(d.branches || []); setParBranch((b) => (d.branches || []).includes(b) ? b : ""); } })
      .catch(() => { if (live) setParBranches([]); });
    return () => { live = false; };
  }, [city]);
  const [items, setItems] = useState<InvItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [seeding, setSeeding] = useState(false);

  // Categories. The list is the master: what may be picked, in what order it
  // shows. Items still carry the name as text, so nothing downstream changed.
  const [sectionList, setSectionList] = useState<InvSection[]>([]);
  const [renameFrom, setRenameFrom] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [sectionBusy, setSectionBusy] = useState(false);
  const [movingCode, setMovingCode] = useState<string | null>(null);
  const [posCode, setPosCode] = useState<string | null>(null);
  const [posVal, setPosVal] = useState("");
  // Enter commits and closes the box, which then blurs -- and the blur handler
  // would commit the same move a second time, against a list that has not
  // reloaded yet. This remembers the row Enter already dealt with.
  const posHandledRef = useRef<string | null>(null);

  // Add item form
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState("");
  const [addSection, setAddSection] = useState("");
  const [addSectionNew, setAddSectionNew] = useState(false);
  const [addUnit, setAddUnit] = useState("KG");
  const [addMinLevel, setAddMinLevel] = useState("");
  const [addParLevel, setAddParLevel] = useState("");
  const [addCost, setAddCost] = useState("");
  const [addBusy, setAddBusy] = useState(false);

  // Inline edit par level
  const [editParCode, setEditParCode] = useState<string | null>(null);
  const [editParVal, setEditParVal] = useState("");
  const [editParBusy, setEditParBusy] = useState(false);
  const [editUnitCode, setEditUnitCode] = useState<string | null>(null);
  const [editUnitVal, setEditUnitVal] = useState("");
  const [editUnitBusy, setEditUnitBusy] = useState(false);

  // Inline edit unit cost
  const [editCostCode, setEditCostCode] = useState<string | null>(null);
  const [editCostVal, setEditCostVal] = useState("");
  const [editCostBusy, setEditCostBusy] = useState(false);

  // Pattern-based par lookup for display (WAREHOUSE_* patterns)
  const [patternLookup, setPatternLookup] = useState<Record<string, number>>({});

  // Purge retired items
  const [purging, setPurging] = useState(false);

  // Excel import/export
  const [importing, setImporting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [replaceMode, setReplaceMode] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Par patterns management
  const [patternNames, setPatternNames] = useState<string[]>([]);
  const [patternsOpen, setPatternsOpen] = useState(false);
  const [newPatternName, setNewPatternName] = useState("");
  const [patternImportTarget, setPatternImportTarget] = useState<string | null>(null);
  const [patternBusy, setPatternBusy] = useState<string | null>(null);
  const [patternMsg, setPatternMsg] = useState("");
  const patternImportRef = useRef<HTMLInputElement>(null);
  const weekdayImportRef = useRef<HTMLInputElement>(null);
  const [weekdayImportBusy, setWeekdayImportBusy] = useState(false);

  // Supplier name inline edit (supplier source type only)
  const [vendors, setVendors] = useState<string[]>([]);
  const [editingSupCode, setEditingSupCode] = useState<string | null>(null);
  const [suppValue, setSuppValue] = useState("");
  const [savingSup, setSavingSup] = useState(false);

  async function loadItems() {
    setLoading(true); setError("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items?source_type=${sourceFilter}&active_only=false`, city));
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      const data = JSON.parse(text) as InvItem[];
      setItems(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally { setLoading(false); }
  }

  async function loadSections() {
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/sections", city));
      if (!res.ok) return;                     // the list still works without it
      const data = JSON.parse(await res.text()) as InvSection[];
      setSectionList(Array.isArray(data) ? data : []);
    } catch { /* ordering falls back to alphabetical */ }
  }


  async function handleRenameSection(from: string) {
    const to = renameVal.trim().toUpperCase().replace(/\s+/g, " ");
    if (!to || to === from) { setRenameFrom(null); return; }
    const merging = sectionList.some((x) => x.name === to);
    // From the category list, not from `items`: this tab holds one source
    // type, and the rename moves every item in the category. Counting what is
    // on screen would under-report in the dialog whose job is the count.
    const count = sectionList.find((x) => x.name === from)?.total_items
      ?? items.filter((i) => i.section === from).length;
    // The count form hides these categories on every tab, so items renamed
    // into one stop being counted. Nothing else on this screen would say so.
    const leavesTheCount = isCkInternalSection(to) && !isCkInternalSection(from);
    const countWarning = leavesTheCount
      ? `\n\nWARNING: ${to} is not counted on the Daily Inventory form. These ${count} item(s) will stop appearing there.`
      : "";
    // Name the consequence before it happens. Afterwards nothing knows which
    // items arrived from where, so "are you sure" on its own would be a trap.
    const ok = window.confirm(
      merging
        ? `${to} already exists.\n\nThis MERGES ${from} into ${to}: ${count} item(s) move across and ${from} disappears.\nThere is no undo that knows which items came from where.${countWarning}\n\nContinue?`
        : `Rename ${from} to ${to}?\n\n${count} item(s) move with it. Past inventory records are not affected — they are tied to the item code, not the category.${countWarning}`
    );
    if (!ok) return;
    setSectionBusy(true); setError("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/sections/rename", city), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_name: from, to_name: to }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Rename failed");
      const d = JSON.parse(text) as { items_moved: number; merged: boolean };
      setMsg(d.merged
        ? `Merged ${from} into ${to} — ${d.items_moved} item(s) moved.`
        : `Renamed ${from} to ${to} — ${d.items_moved} item(s) moved.`);
      setRenameFrom(null);
      await loadItems(); await loadSections();
    } catch (e) { setError(e instanceof Error ? e.message : "Rename failed"); }
    finally { setSectionBusy(false); }
  }

  async function handleMoveSection(name: string, dir: -1 | 1) {
    // Reorder against the full list, not the categories this tab happens to
    // show: the endpoint renumbers what it is given, and renumbering a subset
    // would drop the rest on top of them.
    const order = sectionList.map((x) => x.name);
    const i = order.indexOf(name);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    setSectionBusy(true); setError("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/sections/reorder", city), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ names: order }),
      });
      if (!res.ok) throw new Error((await res.text()) || "Reorder failed");
      await loadSections();
    } catch (e) { setError(e instanceof Error ? e.message : "Reorder failed"); }
    finally { setSectionBusy(false); }
  }

  async function handleMoveItem(sec: string, code: string, dir: -1 | 1) {
    const order = items.filter((i) => i.section === sec).map((i) => i.item_code);
    const i = order.indexOf(code);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    setSectionBusy(true); setError("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/items/reorder", city), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section: sec, item_codes: order }),
      });
      if (!res.ok) throw new Error((await res.text()) || "Reorder failed");
      await loadItems();
    } catch (e) { setError(e instanceof Error ? e.message : "Reorder failed"); }
    finally { setSectionBusy(false); }
  }

  async function handleMoveItemToPosition(sec: string, code: string, raw: string) {
    // One arrow per place is fine for a nudge and useless for the real job:
    // INGREDIENTS holds 57 items, so bringing one to the top is 56 clicks.
    // Typing the position moves it in two taps, with no drag library.
    const order = items.filter((i) => i.section === sec).map((i) => i.item_code);
    const from = order.indexOf(code);
    const want = parseInt(raw, 10);
    if (from < 0 || !Number.isFinite(want)) { setPosCode(null); return; }
    const to = Math.max(0, Math.min(order.length - 1, want - 1));
    if (to === from) { setPosCode(null); return; }
    order.splice(to, 0, ...order.splice(from, 1));
    setSectionBusy(true); setError("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/items/reorder", city), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section: sec, item_codes: order }),
      });
      if (!res.ok) throw new Error((await res.text()) || "Reorder failed");
      setPosCode(null);
      await loadItems();
    } catch (e) { setError(e instanceof Error ? e.message : "Reorder failed"); }
    finally { setSectionBusy(false); }
  }

  async function handleMoveItemToSection(code: string, to: string) {
    if (!to) { setMovingCode(null); return; }
    const from = items.find((i) => i.item_code === code)?.section || "";
    if (isCkInternalSection(to) && !isCkInternalSection(from)) {
      // Moving into one of these takes the item off the Daily Inventory form
      // on every tab. It is a legitimate destination for a CK-internal item,
      // so this asks rather than refuses -- but it does not happen silently.
      const ok = window.confirm(
        `${to} is not counted on the Daily Inventory form.\n\nMoving this item there means staff will no longer see it when they do the daily count.\n\nContinue?`
      );
      if (!ok) { setMovingCode(null); return; }
    }
    setSectionBusy(true); setError("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/${encodeURIComponent(code)}`, city), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section: to }),
      });
      if (!res.ok) throw new Error((await res.text()) || "Move failed");
      setMovingCode(null);
      await loadItems(); await loadSections();
    } catch (e) { setError(e instanceof Error ? e.message : "Move failed"); }
    finally { setSectionBusy(false); }
  }

  useEffect(() => { void loadItems(); void loadSections(); }, [sourceFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (sourceFilter !== "supplier") return;
    apiFetch(`/api/admin/ck/par-levels/vendors?city=${city}`)
      .then((r) => r.json())
      .then((d: { vendors?: string[] }) => setVendors(d.vendors || []))
      .catch(() => {});
  }, [sourceFilter, city]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    apiFetch(withCity("/api/daily-inventory/par-patterns", city))
      .then((r) => r.json())
      .then((d: { patterns?: string[] }) => setPatternNames(d.patterns || []))
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const whPats = patternNames.filter((n) => n.startsWith("WAREHOUSE_"));
    if (!whPats.length) return;
    void Promise.all(
      whPats.map((name) =>
        apiFetch(withCity(`/api/daily-inventory/par-patterns/${encodeURIComponent(name)}/items`, city))
          .then((r) => r.json() as Promise<{ items?: { item_code: string; par_level: number }[] }>)
          .catch(() => ({ items: [] as { item_code: string; par_level: number }[] }))
      )
    ).then((results) => {
      const merged: Record<string, number> = {};
      results.forEach((r) => { (r.items || []).forEach((it) => { merged[it.item_code] = it.par_level; }); });
      setPatternLookup(merged);
    });
  }, [patternNames]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handlePatternDelete(name: string) {
    if (!window.confirm(`Delete pattern "${name}"? This cannot be undone.`)) return;
    setPatternBusy(name); setPatternMsg("");
    try {
      await apiFetch(withCity(`/api/daily-inventory/par-patterns/${encodeURIComponent(name)}`, city), { method: "DELETE" });
      setPatternNames((prev) => prev.filter((p) => p !== name));
      setPatternMsg(`Pattern "${name}" deleted.`);
    } catch { setPatternMsg("Delete failed."); }
    finally { setPatternBusy(null); }
  }

  async function handlePatternImportFile(file: File) {
    if (!patternImportTarget) return;
    setPatternBusy(patternImportTarget); setPatternMsg("");
    try {
      const auth = getAuth();
      const fd = new FormData(); fd.append("file", file);
      const res = await fetch(withCity(`/api/daily-inventory/par-patterns/${encodeURIComponent(patternImportTarget)}/import-excel`, city), {
        method: "POST",
        headers: { Authorization: `Bearer ${auth?.accessToken || ""}` },
        body: fd,
      });
      // ⚠️ ここは `d.upserted` を読んでいた。**そのキーはAPIに無い**
      // （2026-10-03 `edab378c` で written/unchanged/refused に変わった）ので、
      // 何件入っても「0 items imported」と出ていた。サーバーの数字を読む（教訓15）。
      const d = await res.json() as {
        ok?: boolean; errors?: string[];
        written?: number; unchanged?: number; refused?: string[];
        no_par?: string[]; step_not_applicable?: string[];
      };
      if (!res.ok) throw new Error("Import failed");
      setPatternNames((prev) => prev.includes(patternImportTarget) ? prev : [...prev, patternImportTarget].sort());
      setPatternMsg([
        `"${patternImportTarget}": ${d.written ?? 0} saved.`,
        d.unchanged ? `${d.unchanged} already that number.` : "",
        d.refused?.length ? `Not this city's items: ${d.refused.join(", ")}.` : "",
        d.no_par?.length ? `Left blank with no par to keep: ${d.no_par.join(", ")}.` : "",
        // 埋めたのに効かない、を黙って起こさない。CKの小分け単位はカタログ側。
        d.step_not_applicable?.length
          ? `Step not saved for Central Kitchen items — the CK's pack size is on its catalogue row, not per branch: ${d.step_not_applicable.join(", ")}.`
          : "",
        d.errors?.length ? `Errors: ${d.errors.join(", ")}` : "",
      ].filter(Boolean).join(" "));
    } catch { setPatternMsg("Import failed."); }
    finally { setPatternBusy(null); setPatternImportTarget(null); }
  }

  async function handlePatternDownload(name: string) {
    setPatternBusy(name);
    try {
      const auth = getAuth();
      const res = await fetch(withCity(`/api/daily-inventory/par-patterns/${encodeURIComponent(name)}/template`, city), {
        headers: { Authorization: `Bearer ${auth?.accessToken || ""}` },
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url;
      a.download = `par_pattern_${name.replace(/[^\w\-]/g, "_")}.xlsx`;
      a.click(); URL.revokeObjectURL(url);
    } catch { setPatternMsg("Download failed."); }
    finally { setPatternBusy(null); }
  }

  function handleCreatePattern() {
    const name = newPatternName.trim();
    if (!name) return;
    setPatternImportTarget(name);
    setNewPatternName("");
    patternImportRef.current?.click();
  }

  async function handleWeekdayTemplateDownload() {
    try {
      const auth = getAuth();
      const res = await fetch(withCity("/api/daily-inventory/par-patterns/weekday-template", city), {
        headers: { Authorization: `Bearer ${auth?.accessToken || ""}` },
      });
      if (!res.ok) { setPatternMsg("Template download failed."); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url;
      a.download = "weekday_par_template.xlsx";
      a.click(); URL.revokeObjectURL(url);
    } catch { setPatternMsg("Template download failed."); }
  }

  async function handleWeekdayImportFile(file: File) {
    setWeekdayImportBusy(true); setPatternMsg("");
    try {
      const auth = getAuth();
      const fd = new FormData(); fd.append("file", file);
      const res = await fetch(withCity("/api/daily-inventory/par-patterns/import-weekday-excel", city), {
        method: "POST",
        headers: { Authorization: `Bearer ${auth?.accessToken || ""}` },
        body: fd,
      });
      const text = await res.text();
      if (!res.ok) {
        let detail = text;
        try { detail = (JSON.parse(text) as { detail?: string }).detail || text; } catch { /* use raw text */ }
        setPatternMsg(`Weekly par import failed: ${detail}`);
        return;
      }
      const d = JSON.parse(text) as { ok?: boolean; patterns_updated?: string[]; counts?: Record<string, number>; unmatched_names?: string[] };
      const total = Object.values(d.counts || {}).reduce((s, v) => s + v, 0);
      const updated = (d.patterns_updated || []).length;
      const unmatchedNames = d.unmatched_names || [];
      let msg = `Weekly par imported: ${updated} pattern${updated !== 1 ? "s" : ""} updated, ${total} item entries total.`;
      if (unmatchedNames.length > 0) {
        msg += ` ${unmatchedNames.length} item name${unmatchedNames.length !== 1 ? "s" : ""} not matched — names must exactly match the DB. Unmatched: ${unmatchedNames.join(", ")}`;
      }
      setPatternMsg(msg);
      // Refresh pattern list
      apiFetch(withCity("/api/daily-inventory/par-patterns", city))
        .then((r) => r.json())
        .then((data: { patterns?: string[] }) => setPatternNames(data.patterns || []))
        .catch(() => {});
    } catch (e) { setPatternMsg(`Weekly par import failed: ${String(e)}`); }
    finally { setWeekdayImportBusy(false); }
  }

  async function handleSeedExcel() {
    if (!window.confirm("This will import 103 CK items + 23 Supplier items from the Excel master list. Existing items with the same code will be updated. Continue?")) return;
    setSeeding(true); setError(""); setMsg("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/items/seed-excel", city), { method: "POST" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Seed failed");
      const data = JSON.parse(text) as { upserted?: number };
      setMsg(`Seeded ${data.upserted ?? "?"} items from Excel master list.`);
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Seed failed");
    } finally { setSeeding(false); }
  }

  async function handleAddItem() {
    if (!addName.trim()) return;
    setAddBusy(true); setError("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/items", city), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_name: addName.trim(),
          section: addSection.trim().toUpperCase() || (sourceFilter === "ck" ? "CK_ITEMS" : sourceFilter.toUpperCase()),
          default_unit: addUnit,
          min_level: addMinLevel ? parseFloat(addMinLevel) : null,
          par_level: addParLevel ? parseFloat(addParLevel) : null,
          source_type: sourceFilter,
          is_commissary: sourceFilter === "ck",
          unit_cost: addCost ? parseFloat(addCost) : null,
        }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Create failed");
      setAddName(""); setAddSection(""); setAddUnit("KG"); setAddMinLevel(""); setAddParLevel(""); setAddCost("");
      setAddOpen(false);
      // Also the categories: "+ New category" makes one, and without this it
      // is missing from the picker until the tab is switched -- so the very
      // next item cannot be put in the category just created.
      await loadItems(); await loadSections();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create failed");
    } finally { setAddBusy(false); }
  }

  async function handleSaveCost(itemCode: string) {
    const val = parseFloat(editCostVal);
    const cost = Number.isNaN(val) ? 0 : Math.max(0, val);
    setEditCostBusy(true);
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/${encodeURIComponent(itemCode)}`, city), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit_cost: cost }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Update failed");
      setItems((prev) => prev.map((it) => it.item_code === itemCode ? { ...it, unit_cost: cost } : it));
      setEditCostCode(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    } finally { setEditCostBusy(false); }
  }

  async function handleSaveUnit(itemCode: string) {
    const unit = editUnitVal.trim();
    if (!unit) { setEditUnitCode(null); return; }
    setEditUnitBusy(true);
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/${encodeURIComponent(itemCode)}`, city), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ default_unit: unit }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Update failed");
      setItems((prev) => prev.map((it) => it.item_code === itemCode ? { ...it, default_unit: unit } : it));
      setEditUnitCode(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    } finally { setEditUnitBusy(false); }
  }

  async function handleSaveSupplierName(itemCode: string, value: string) {
    setSavingSup(true);
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/${encodeURIComponent(itemCode)}`, city), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplier_name: value || null }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Update failed");
      setItems((prev) => prev.map((it) => it.item_code === itemCode ? { ...it, supplier_name: value } : it));
      setEditingSupCode(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    } finally { setSavingSup(false); }
  }

  async function handleSaveParLevel(itemCode: string) {
    const val = parseFloat(editParVal);
    if (Number.isNaN(val)) { setEditParCode(null); return; }
    setEditParBusy(true);
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/${encodeURIComponent(itemCode)}`, city), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ par_level: val }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Update failed");
      // Dubai: the server writes it to every store's par too, and says how many.
      let stores = 0;
      try { stores = Number((JSON.parse(text) as { item?: { stores_updated?: number } }).item?.stores_updated ?? 0); } catch { /* not JSON */ }
      setItems((prev) => prev.map((it) => it.item_code === itemCode
        ? { ...it, par_level: val, ...(stores > 0 ? { store_par_min: val, store_par_max: val } : {}) }
        : it));
      if (stores > 0) setMsg(`Par saved for all ${stores} stores.`);
      setEditParCode(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    } finally { setEditParBusy(false); }
  }

  async function handleToggleActive(itemCode: string, currentActive: boolean) {
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/set-active`, city), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_code: itemCode, is_active: !currentActive }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Update failed");
      setItems((prev) => prev.map((it) => it.item_code === itemCode ? { ...it, is_active: !currentActive } : it));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Toggle failed");
    }
  }

  async function handleDelete(itemCode: string, itemName: string) {
    if (!window.confirm(`Deactivate "${itemName}"? It will no longer appear in the inventory form.`)) return;
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/${encodeURIComponent(itemCode)}`, city), { method: "DELETE" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Delete failed");
      setItems((prev) => prev.map((it) => it.item_code === itemCode ? { ...it, is_active: false } : it));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  }

  async function handlePurgeRetired() {
    const retiredCount = items.filter((i) => !i.is_active && i.item_name.startsWith("[Retired]")).length;
    if (!window.confirm(`Permanently delete ${retiredCount} [Retired] items? This cannot be undone.`)) return;
    setPurging(true); setError(""); setMsg("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/items/purge-retired", city), { method: "POST" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Purge failed");
      const data = JSON.parse(text) as { deleted?: number };
      setMsg(`Deleted ${data.deleted ?? "?"} retired items.`);
      setItems((prev) => prev.filter((i) => !(i.item_name.startsWith("[Retired]") && !i.is_active)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Purge failed");
    } finally { setPurging(false); }
  }

  async function handleDownloadTemplate(srcType?: string) {
    setDownloading(true); setError("");
    const src = srcType || sourceFilter || "";
    const qs = src ? `?source_type=${encodeURIComponent(src)}` : "";
    const filename = src ? `daily_inventory_${src}_template.xlsx` : "daily_inventory_template.xlsx";
    try {
      // Use fetch directly — apiFetch reads body as text which corrupts binary Excel data
      const res = await fetch(withCity(`${API_BASE}/api/daily-inventory/items/template-excel${qs}`, city), {
        headers: new Headers(getAuthHeaders()),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Download failed");
    } finally { setDownloading(false); }
  }

  async function handleImportExcel(file: File) {
    if (!file) return;
    setImporting(true); setError(""); setMsg("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const srcParam = sourceFilter ? `&source_type=${encodeURIComponent(sourceFilter)}` : "";
      const url = `${API_BASE}/api/daily-inventory/items/import-excel${replaceMode ? `?deactivate_others=true${srcParam}` : sourceFilter ? `?source_type=${encodeURIComponent(sourceFilter)}` : ""}`;
      // Use fetch directly with getUploadHeaders — apiFetch injects Content-Type: application/json
      // which overrides the multipart/form-data boundary the browser must set for file uploads
      // withCity on the variable, not the literal: this is replace mode, which
      // deactivates every active item NOT in the uploaded file.
      const res = await fetch(withCity(url, city), {
        method: "POST",
        headers: new Headers(getUploadHeaders()),
        body: formData,
        cache: "no-store",
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Import failed");
      const data = JSON.parse(text) as { upserted?: number; total_processed?: number; skipped_blank?: number; deactivated?: number };
      const deactivatedNote = (data.deactivated ?? 0) > 0 ? ` · ${data.deactivated} old items deactivated.` : "";
      setMsg(`Import complete: ${data.upserted ?? data.total_processed ?? "?"} items upserted.${deactivatedNote}`);
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const [restoring, setRestoring] = useState(false);
  async function handleRestoreCommissary() {
    if (!confirm("Restore CK commissary items deactivated within the last 7 days?\nThis will reactivate items used by CK Inventory.\n\nNote: [Retired] items and items deactivated more than 7 days ago will NOT be restored.")) return;
    setRestoring(true); setError(""); setMsg("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/restore-commissary`, city), { method: "POST" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Restore failed");
      const data = JSON.parse(text) as { restored?: number };
      setMsg(`CK items restored: ${data.restored ?? 0} items reactivated.`);
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Restore failed");
    } finally {
      setRestoring(false);
    }
  }

  const [cleaning, setCleaning] = useState(false);
  async function handleCleanupCommissary() {
    if (!confirm(
      "Fix CK item issues caused by over-broad restore?\n\n" +
      "This will:\n" +
      "  1. Re-deactivate [Retired] items that were accidentally restored\n" +
      "  2. Remove cross-section duplicates (keeps the entry with prior usage history)\n\n" +
      "Continue?"
    )) return;
    setCleaning(true); setError(""); setMsg("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/cleanup-commissary`, city), { method: "POST" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Cleanup failed");
      const data = JSON.parse(text) as { retired_deactivated?: number; duplicates_removed?: number };
      setMsg(`Cleanup complete: ${data.retired_deactivated ?? 0} [Retired] items re-deactivated, ${data.duplicates_removed ?? 0} duplicate entries removed.`);
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Cleanup failed");
    } finally {
      setCleaning(false);
    }
  }

  const [syncingWh, setSyncingWh] = useState(false);
  async function handleSyncWarehouse() {
    if (!confirm("Sync Warehouse items from Order Catalog (WH items) into Daily Inventory?\n\nThis will add/update warehouse items based on the active WH entries in the Order Catalog.")) return;
    setSyncingWh(true); setError(""); setMsg("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/items/seed-warehouse`, city), { method: "POST" });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Sync failed");
      const data = JSON.parse(text) as { synced?: number };
      setMsg(`Warehouse items synced: ${data.synced ?? 0} items added/updated.`);
      await loadItems();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setSyncingWh(false);
    }
  }

  // The category list decides the order. A category that is on an item but
  // not yet in the list sorts last rather than vanishing -- an import can
  // still make one, and a row the screen refuses to show is worse than a
  // row in the wrong place.
  const sections = orderSections(items.map((i) => i.section), sectionList);
  const offeredSections = sectionList.filter((x) => x.is_active).map((x) => x.name);
  const retiredCount = items.filter((i) => !i.is_active && i.item_name.startsWith("[Retired]")).length;

  return (
    <div className="space-y-5">
      <div className={`${GLASS_CARD} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button type="button" onClick={onBack} className="flex items-center gap-1.5 rounded-xl border border-zinc-600/40 bg-zinc-700/30 px-3 py-2 text-xs font-semibold text-zinc-300 hover:border-zinc-500/50 hover:bg-zinc-700/50 transition-colors">
              <ArrowLeft className="h-3.5 w-3.5" />Back
            </button>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Back Office</p>
              <h2 className="mt-0.5 text-lg font-semibold text-white">Item Master</h2>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {retiredCount > 0 && (
              <button
                onClick={() => void handlePurgeRetired()}
                disabled={purging}
                className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-400 hover:bg-red-500/20 disabled:opacity-50"
              >
                {purging ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                Purge [{retiredCount}] Retired
              </button>
            )}
            {/* Hidden file input for Excel import */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImportExcel(f); }}
            />
            <button
              onClick={() => void handleDownloadTemplate()}
              disabled={downloading}
              className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
              title="Download current items as Excel template"
            >
              {downloading ? <Loader2 className="h-3 w-3 animate-spin" /> : <span className="text-xs">↓</span>}
              Template
            </button>
            <div className="flex items-center gap-2">
              <label
                className={`flex items-center gap-1.5 cursor-pointer rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                  replaceMode
                    ? "border-orange-500/50 bg-orange-500/20 text-orange-300"
                    : "border-zinc-600/40 bg-zinc-700/30 text-zinc-400 hover:border-zinc-500/50"
                }`}
                title="When checked, items NOT in the uploaded file will be deactivated (replace mode)"
              >
                <input
                  type="checkbox"
                  checked={replaceMode}
                  onChange={(e) => setReplaceMode(e.target.checked)}
                  className="h-3 w-3 accent-orange-400"
                />
                Replace
              </label>
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                title={replaceMode ? "Upload Excel — items NOT in file will be deactivated" : "Upload edited Excel file to import/update items"}
              >
                {importing ? <Loader2 className="h-3 w-3 animate-spin" /> : <span className="text-xs">↑</span>}
                Import Excel
              </button>
            </div>
            <button
              onClick={() => void handleRestoreCommissary()}
              disabled={restoring}
              className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
              title="Reactivate CK commissary items deactivated within the last 7 days (excludes [Retired] items)"
            >
              {restoring ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              Restore CK Items
            </button>
            <button
              onClick={() => void handleCleanupCommissary()}
              disabled={cleaning}
              className="flex items-center gap-2 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-xs font-semibold text-orange-300 hover:bg-orange-500/20 disabled:opacity-50"
              title="Re-deactivate [Retired] items and remove cross-section duplicates caused by over-broad restore"
            >
              {cleaning ? <Loader2 className="h-3 w-3 animate-spin" /> : <AlertTriangle className="h-3 w-3" />}
              Fix Restore Issues
            </button>
            <button
              onClick={() => void handleSeedExcel()}
              disabled={seeding}
              className="flex items-center gap-2 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-300 hover:bg-violet-500/20 disabled:opacity-50"
              title="Reset to built-in July 2026 master list"
            >
              {seeding ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              Reset to Default
            </button>
            {sourceFilter === "warehouse" && (
              <button
                onClick={() => void handleSyncWarehouse()}
                disabled={syncingWh}
                className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                title="Add/update Warehouse items from Order Catalog (WH items)"
              >
                {syncingWh ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                Sync WH Items
              </button>
            )}
            <button
              onClick={() => setAddOpen((v) => !v)}
              className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
            >
              <Plus className="h-3 w-3" />Add Item
            </button>
          </div>
        </div>

        {/* Source filter tabs */}
        <div className="mt-4 flex gap-1.5">
          {SOURCE_TABS.map((tab) => (
            <button key={tab.id} onClick={() => setSourceFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                sourceFilter === tab.id
                  ? "bg-white/15 text-white"
                  : "text-zinc-500 hover:text-zinc-300"
              }`}>
              {tab.label}
            </button>
          ))}
        </div>

        {parBranches.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-white/5 pt-3">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Par &amp; Order Step for</span>
            {["", ...parBranches].map((b) => (
              <button key={b || "default"} type="button" onClick={() => setParBranch(b)}
                aria-pressed={parBranch === b}
                title={b ? `${branchLabel(b)}'s own par and order step, per order day` : "The item's default par (used where a store has none)"}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  parBranch === b
                    ? "bg-violet-500/25 text-violet-100 ring-1 ring-violet-400/40"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}>
                {b ? branchLabel(b) : "Item default"}
              </button>
            ))}
          </div>
        )}
      </div>

      {msg && <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/8 px-4 py-3 text-sm text-emerald-300">✓ {msg}</div>}
      {error && <div className="rounded-2xl border border-red-500/30 bg-red-500/8 px-4 py-3 text-sm text-red-300">{error}</div>}

      {/* Add item form */}
      {addOpen && (
        <div className={`${GLASS_CARD} p-5`}>
          <p className="mb-3 text-sm font-semibold text-white">New Item — {SOURCE_TABS.find((t) => t.id === sourceFilter)?.label}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div className="col-span-2 sm:col-span-3">
              <label className={`${T_LABEL} mb-1 block`}>Item Name *</label>
              <input type="text" value={addName} onChange={(e) => setAddName(e.target.value)} placeholder="e.g. Tonkotsu Broth" className={INPUT_CLASS} />
            </div>
            <div>
              <label className={`${T_LABEL} mb-1 block`}>Category</label>
              {addSectionNew ? (
                <div className="flex items-center gap-1">
                  <input type="text" value={addSection}
                    onChange={(e) => setAddSection(e.target.value.replace(/\s+/g, " ").toUpperCase())}
                    placeholder={sourceFilter === "ck" ? "HOT_RAMEN" : "SUPPLIER"}
                    aria-label="New category name" className={INPUT_CLASS} autoFocus />
                  <button type="button" onClick={() => { setAddSectionNew(false); setAddSection(""); }}
                    className="px-1 text-xs text-zinc-500 hover:text-zinc-300" title="Pick an existing category instead">✕</button>
                </div>
              ) : (
                <SelectDark
                  value={addSection}
                  onChange={(v) => { if (v === "__new__") { setAddSectionNew(true); setAddSection(""); } else setAddSection(v); }}
                  options={[
                    ...offeredSections.map((n) => ({ value: n,
                      label: isCkInternalSection(n) ? `${n} — not on the count form` : n })),
                    { value: "__new__", label: "+ New category…" },
                  ]}
                  placeholder="— Select —"
                  aria-label="Category"
                />
              )}
            </div>
            <div>
              <label className={`${T_LABEL} mb-1 block`}>Unit</label>
              <input type="text" value={addUnit} onChange={(e) => setAddUnit(e.target.value)} placeholder="KG" className={INPUT_CLASS} />
            </div>
            <div>
              <label className={`${T_LABEL} mb-1 block`}>Min Level</label>
              <input type="number" step="any" min="0" value={addMinLevel} onChange={(e) => setAddMinLevel(e.target.value)} placeholder="0" className={INPUT_CLASS} />
            </div>
            <div>
              <label className={`${T_LABEL} mb-1 block`}>Par Level</label>
              <input type="number" step="any" min="0" value={addParLevel} onChange={(e) => setAddParLevel(e.target.value)} placeholder="0" className={INPUT_CLASS} />
            </div>
            <div>
              <label className={`${T_LABEL} mb-1 block`}>Unit Cost</label>
              <input type="number" step="any" min="0" value={addCost} onChange={(e) => setAddCost(e.target.value)} placeholder="0.00" className={INPUT_CLASS} />
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => setAddOpen(false)} className={SECONDARY_BUTTON}>Cancel</button>
            <button onClick={() => void handleAddItem()}
              disabled={addBusy || !addName.trim() || !addSection.trim()} className={PRIMARY_BUTTON}>
              {addBusy ? "Adding…" : "Add Item"}
            </button>
          </div>
        </div>
      )}

      {loading && (
        <div className={`${GLASS_CARD} py-10 text-center text-zinc-500 flex items-center justify-center gap-2`}>
          <Loader2 className="h-4 w-4 animate-spin" />Loading…
        </div>
      )}

      {!loading && parBranch && (
        <ItemMasterStorePar
          city={city}
          branch={parBranch}
          sourceType={sourceFilter}
          items={items}
          sections={sections}
          sectionTitle={(sec) => sectionLabel(sec, sections)}
        />
      )}

      {!loading && !parBranch && sections.map((sec) => {
        const secItems = items.filter((i) => i.section === sec);
        return (
          <div key={sec} className={GLASS_CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 px-5 py-3">
              {renameFrom === sec ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={renameVal}
                    onChange={(e) => setRenameVal(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") void handleRenameSection(sec); if (e.key === "Escape") setRenameFrom(null); }}
                    className="w-52 rounded-lg border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-sm text-white focus:outline-none"
                    aria-label={`New name for ${sec}`}
                    autoFocus
                  />
                  <button onClick={() => void handleRenameSection(sec)} disabled={sectionBusy}
                    className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/20">
                    {sectionBusy ? "…" : "✓"}
                  </button>
                  <button onClick={() => setRenameFrom(null)} className="px-1 text-xs text-zinc-500 hover:text-zinc-300">✕</button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <h3 className={T_SECTION}>{sectionLabel(sec, sections)}</h3>
                  {isCkInternalSection(sec) && (
                    // 106 of the 287 live items sit in one of these. Arranging
                    // them changes nothing on the screen the kitchen fills in,
                    // and until this badge there was no way to know that.
                    <span
                      className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300"
                      title="The Daily Inventory form hides this category on every tab. Items here are counted in CK Inventory instead."
                    >not on the count form</span>
                  )}
                  <button
                    onClick={() => { setRenameFrom(sec); setRenameVal(sec); }}
                    className="rounded-lg px-2 py-0.5 text-xs text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
                    title="Rename this category. Past records are not affected."
                  >Rename</button>
                  <button onClick={() => void handleMoveSection(sec, -1)} disabled={sectionBusy}
                    className="rounded-lg px-1.5 py-0.5 text-xs text-zinc-600 hover:bg-white/5 hover:text-zinc-200"
                    title="Move this category up">▲</button>
                  <button onClick={() => void handleMoveSection(sec, 1)} disabled={sectionBusy}
                    className="rounded-lg px-1.5 py-0.5 text-xs text-zinc-600 hover:bg-white/5 hover:text-zinc-200"
                    title="Move this category down">▼</button>
                </div>
              )}
              <span className="text-xs text-zinc-500">{secItems.length} items</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/5">
                    <th className={`${TABLE_HEADER} px-4 py-2 text-left`}>Item</th>
                    <th className={`${TABLE_HEADER} px-3 py-2 text-center`}>Unit</th>
                    <th className={`${TABLE_HEADER} px-3 py-2 text-center`}>Min</th>
                    <th className={`${TABLE_HEADER} px-3 py-2 text-center`}>Par Level</th>
                    <th className={`${TABLE_HEADER} px-3 py-2 text-right`}>Unit Cost</th>
                    {sourceFilter === "supplier" && <th className={`${TABLE_HEADER} px-3 py-2 text-left`}>Supplier</th>}
                    <th className={`${TABLE_HEADER} px-3 py-2 text-center`}>Active</th>
                    <th className={`${TABLE_HEADER} px-4 py-2 text-center`}></th>
                  </tr>
                </thead>
                <tbody>
                  {secItems.map((item, idx) => (
                    <tr key={item.item_code} className={`${TABLE_ROW} ${!item.is_active ? "opacity-40" : ""}`}>
                      <td className={`${TABLE_CELL} px-4`}>
                        <div className="flex items-start gap-2">
                          <div className="flex flex-col pt-0.5">
                            <button onClick={() => void handleMoveItem(sec, item.item_code, -1)}
                              disabled={sectionBusy}
                              className="leading-none px-1 text-[10px] text-zinc-600 hover:text-zinc-200"
                              title="Move up">▲</button>
                            <button onClick={() => void handleMoveItem(sec, item.item_code, 1)}
                              disabled={sectionBusy}
                              className="leading-none px-1 text-[10px] text-zinc-600 hover:text-zinc-200"
                              title="Move down">▼</button>
                          </div>
                          {posCode === item.item_code ? (
                            <input
                              type="number" min={1} max={secItems.length}
                              value={posVal}
                              onChange={(e) => setPosVal(e.target.value)}
                              onBlur={() => {
                                if (posHandledRef.current === item.item_code) {
                                  posHandledRef.current = null;
                                  return;                       // Enter already did it
                                }
                                void handleMoveItemToPosition(sec, item.item_code, posVal);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  posHandledRef.current = item.item_code;
                                  void handleMoveItemToPosition(sec, item.item_code, posVal);
                                }
                                if (e.key === "Escape") {
                                  posHandledRef.current = item.item_code;
                                  setPosCode(null);
                                }
                              }}
                              aria-label={`Position of ${item.item_name} in ${sec}`}
                              className="w-12 rounded-lg border border-violet-500/40 bg-violet-500/10 px-1 py-0.5 text-center text-xs text-white focus:outline-none"
                              autoFocus
                            />
                          ) : (
                            <button
                              onClick={() => { setPosCode(item.item_code); setPosVal(String(idx + 1)); }}
                              className="rounded-lg px-1 py-0.5 text-xs tabular-nums text-zinc-600 hover:bg-white/5 hover:text-zinc-200"
                              title={`Position ${idx + 1} of ${secItems.length} — click to type a new one`}
                            >#{idx + 1}</button>
                          )}
                          <div>
                            <div className="font-medium text-zinc-200">{item.item_name}</div>
                            <div className="text-xs text-zinc-600">{item.item_code}</div>
                          </div>
                        </div>
                      </td>
                      <td className={`${TABLE_CELL} px-3 text-center`}>
                        {editUnitCode === item.item_code ? (
                          <div className="flex items-center gap-1 justify-center">
                            <input
                              type="text"
                              value={editUnitVal}
                              onChange={(e) => setEditUnitVal(e.target.value)}
                              onKeyDown={(e) => { if (e.key === "Enter") void handleSaveUnit(item.item_code); if (e.key === "Escape") setEditUnitCode(null); }}
                              className="w-16 rounded-lg border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-center text-xs text-white focus:outline-none"
                              autoFocus
                            />
                            <button onClick={() => void handleSaveUnit(item.item_code)} disabled={editUnitBusy}
                              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/20">
                              {editUnitBusy ? "…" : "✓"}
                            </button>
                            <button onClick={() => setEditUnitCode(null)} className="text-zinc-500 hover:text-zinc-300 text-xs px-1">✕</button>
                          </div>
                        ) : (
                          <button
                            onClick={() => { setEditUnitCode(item.item_code); setEditUnitVal(item.default_unit); }}
                            className="rounded-lg px-2 py-1 text-zinc-300 hover:bg-white/5 hover:text-white text-sm"
                          >
                            {item.default_unit || "—"}
                          </button>
                        )}
                      </td>
                      <td className={`${TABLE_CELL} px-3 text-center text-zinc-400`}>{item.min_level ?? "—"}</td>
                      <td className={`${TABLE_CELL} px-3 text-center`}>
                        {editParCode === item.item_code ? (
                          <div className="flex items-center gap-1 justify-center">
                            <input
                              type="text" inputMode="decimal"
                              value={editParVal}
                              onChange={(e) => setEditParVal(e.target.value)}
                              onKeyDown={(e) => { if (e.key === "Enter") void handleSaveParLevel(item.item_code); if (e.key === "Escape") setEditParCode(null); }}
                              className="w-20 rounded-lg border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-center text-sm text-white focus:outline-none"
                              autoFocus
                            />
                            <button onClick={() => void handleSaveParLevel(item.item_code)} disabled={editParBusy}
                              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/20">
                              {editParBusy ? "…" : "✓"}
                            </button>
                            <button onClick={() => setEditParCode(null)} className="text-zinc-500 hover:text-zinc-300 text-xs px-1">✕</button>
                          </div>
                        ) : (
                          <button
                            onClick={() => { setEditParCode(item.item_code); setEditParVal(String(item.par_level ?? "")); }}
                            className="rounded-lg px-2 py-1 text-zinc-300 hover:bg-white/5 hover:text-white"
                          >
                            {item.par_level != null
                              ? parseFloat(String(item.par_level)).toFixed(3)
                              : patternLookup[item.item_code] != null
                                ? <span className="text-violet-300" title="From WAREHOUSE pattern (not a fixed par level)">{parseFloat(String(patternLookup[item.item_code])).toFixed(3)}<sup className="text-zinc-500 text-[9px] ml-0.5">P</sup></span>
                                : <span className="text-zinc-600">—</span>}
                          </button>
                        )}
                        {/* Dubai: orders use each store's own par. Where that is
                            not this figure, say so -- saving it here sets it for
                            every store (owner, 2026-10-27). */}
                        {editParCode !== item.item_code && item.store_par_count != null && Number(item.store_par_count) > 0
                          && (item.par_level == null
                              || Math.abs(Number(item.store_par_min) - Number(item.par_level)) > 1e-6
                              || Math.abs(Number(item.store_par_max) - Number(item.par_level)) > 1e-6) && (
                          <div className="mt-0.5 text-[10px] leading-tight text-amber-300 tabular-nums"
                               title="Stores order to their own par until it is saved here. Saving here sets it for every store.">
                            Stores: {Number(item.store_par_min) === Number(item.store_par_max)
                              ? Number(item.store_par_min).toFixed(3)
                              : `${Number(item.store_par_min).toFixed(3)}–${Number(item.store_par_max).toFixed(3)}`}
                          </div>
                        )}
                      </td>
                      <td className={`${TABLE_CELL} px-3 text-right`}>
                        {editCostCode === item.item_code ? (
                          <div className="flex items-center gap-1 justify-end">
                            <input
                              type="text" inputMode="decimal"
                              value={editCostVal}
                              onChange={(e) => setEditCostVal(e.target.value)}
                              onKeyDown={(e) => { if (e.key === "Enter") void handleSaveCost(item.item_code); if (e.key === "Escape") setEditCostCode(null); }}
                              className="w-24 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-right text-sm text-white focus:outline-none"
                              autoFocus
                            />
                            <button onClick={() => void handleSaveCost(item.item_code)} disabled={editCostBusy}
                              className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/20">
                              {editCostBusy ? "…" : "✓"}
                            </button>
                            <button onClick={() => setEditCostCode(null)} className="text-zinc-500 hover:text-zinc-300 text-xs px-1">✕</button>
                          </div>
                        ) : (
                          <button
                            onClick={() => { setEditCostCode(item.item_code); setEditCostVal(String(item.unit_cost ?? "")); }}
                            className="rounded-lg px-2 py-1 font-mono text-sm text-right hover:bg-white/5"
                          >
                            {(item.unit_cost ?? 0) > 0
                              ? <span className="text-emerald-300">{Number(item.unit_cost).toFixed(2)}</span>
                              : <span className="text-zinc-600">— set —</span>}
                          </button>
                        )}
                      </td>
                      {sourceFilter === "supplier" && (
                        <td className={`${TABLE_CELL} px-3`}>
                          {editingSupCode === item.item_code ? (
                            <div className="flex items-center gap-1">
                              <select
                                value={suppValue}
                                onChange={(e) => setSuppValue(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter") void handleSaveSupplierName(item.item_code, suppValue); if (e.key === "Escape") setEditingSupCode(null); }}
                                className="flex-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-xs text-white focus:outline-none"
                                autoFocus
                              >
                                <option value="">— None —</option>
                                {vendors.map((v) => <option key={v} value={v}>{v}</option>)}
                              </select>
                              <button onClick={() => void handleSaveSupplierName(item.item_code, suppValue)} disabled={savingSup}
                                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs text-emerald-300 hover:bg-emerald-500/20">
                                {savingSup ? "…" : "✓"}
                              </button>
                              <button onClick={() => setEditingSupCode(null)} className="text-zinc-500 hover:text-zinc-300 text-xs px-1">✕</button>
                            </div>
                          ) : (
                            <button
                              onClick={() => { setEditingSupCode(item.item_code); setSuppValue(item.supplier_name || ""); }}
                              className="rounded-lg px-2 py-1 text-left text-xs hover:bg-white/5"
                            >
                              {item.supplier_name
                                ? <span className="text-sky-300">{item.supplier_name}</span>
                                : <span className="text-zinc-600">— assign —</span>}
                            </button>
                          )}
                        </td>
                      )}
                      <td className={`${TABLE_CELL} px-3 text-center`}>
                        <button
                          onClick={() => void handleToggleActive(item.item_code, item.is_active)}
                          className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                            item.is_active
                              ? "border border-emerald-500/40 bg-emerald-500/20 text-emerald-300 hover:bg-red-500/20 hover:text-red-300 hover:border-red-500/40"
                              : "border border-red-500/40 bg-red-500/20 text-red-300 hover:bg-emerald-500/20 hover:text-emerald-300 hover:border-emerald-500/40"
                          }`}
                          title={item.is_active ? "Click to deactivate" : "Click to activate"}
                        >
                          {item.is_active ? "Active" : "Off"}
                        </button>
                      </td>
                      <td className={`${TABLE_CELL} px-4 text-center`}>
                        {movingCode === item.item_code ? (
                          <div className="flex items-center gap-1">
                            <SelectDark
                              value=""
                              onChange={(v) => void handleMoveItemToSection(item.item_code, v)}
                              options={offeredSections
                                .filter((n) => n !== item.section)
                                .map((n) => ({ value: n,
                                  label: isCkInternalSection(n) ? `${n} — not on the count form` : n }))}
                              placeholder="Move to…"
                              aria-label={`Move ${item.item_name} to another category`}
                              className="w-40"
                            />
                            <button onClick={() => setMovingCode(null)}
                              className="px-1 text-xs text-zinc-500 hover:text-zinc-300">✕</button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-center gap-1">
                            <button onClick={() => setMovingCode(item.item_code)}
                              className="rounded-lg px-2 py-1 text-[11px] text-zinc-600 hover:bg-white/5 hover:text-zinc-200"
                              title="Move to another category">Move</button>
                            {item.is_active && (
                              <button onClick={() => void handleDelete(item.item_code, item.item_name)}
                                className="rounded-lg p-1.5 text-zinc-600 hover:bg-red-500/10 hover:text-red-400">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {/* Par Level Patterns */}
      <div className={GLASS_CARD}>
        <button
          type="button"
          onClick={() => setPatternsOpen((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-4 text-left"
        >
          <span className="text-sm font-semibold text-white">Par Level Patterns</span>
          <span className="text-xs text-zinc-400">{patternsOpen ? "▲ Hide" : "▼ Manage"}</span>
        </button>
        {patternsOpen && (
          <div className="border-t border-white/5 px-5 pb-5 pt-4 space-y-4">
            <p className="text-xs text-zinc-400">
              Create order-day patterns (e.g. Tue Order, Thu Order) with custom par levels.
              Download the template, fill in the Par Level column, then import.
            </p>
            <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-3 space-y-2">
              <p className="text-xs font-semibold text-amber-300">Import Weekly Par (Branch × Day)</p>
              <p className="text-xs text-zinc-400">
                Upload the multi-branch/day Excel (TAFT, CUBAO, PARANAQUE, WAREHOUSE × Sunday, Tuesday, Thursday).
                Creates 12 patterns automatically: TAFT_Sunday, WAREHOUSE_Sunday, etc.
                Item names must match exactly — download the template to get the correct names.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => void handleWeekdayTemplateDownload()}
                  className="flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
                >
                  Download Template
                </button>
                <button
                  onClick={() => weekdayImportRef.current?.click()}
                  disabled={weekdayImportBusy}
                  className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                >
                  {weekdayImportBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  {weekdayImportBusy ? "Importing…" : "Import Weekly Par Excel"}
                </button>
              </div>
              <input
                ref={weekdayImportRef}
                type="file"
                accept=".xlsx,.xls"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleWeekdayImportFile(f); e.target.value = ""; }}
              />
            </div>
            {patternMsg && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/8 px-3 py-2 text-xs text-emerald-300">{patternMsg}</div>
            )}
            {patternNames.length > 0 && (
              <div className="space-y-2">
                {patternNames.map((name) => (
                  <div key={name} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2.5">
                    <span className="flex-1 text-sm font-medium text-zinc-200">{name}</span>
                    <button
                      onClick={() => void handlePatternDownload(name)}
                      disabled={patternBusy === name}
                      className="flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-xs font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                    >
                      {patternBusy === name ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                      Download Template
                    </button>
                    <button
                      onClick={() => { setPatternImportTarget(name); patternImportRef.current?.click(); }}
                      disabled={patternBusy === name}
                      className="flex items-center gap-1 rounded-lg border border-violet-500/30 bg-violet-500/10 px-2 py-1 text-xs font-semibold text-violet-300 hover:bg-violet-500/20 disabled:opacity-50"
                    >
                      Import Excel
                    </button>
                    <button
                      onClick={() => void handlePatternDelete(name)}
                      disabled={patternBusy === name}
                      className="flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2 py-1 text-xs font-semibold text-red-300 hover:bg-red-500/20 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
            {patternNames.length === 0 && (
              <p className="text-xs text-zinc-500">No patterns yet. Create one below.</p>
            )}
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={newPatternName}
                onChange={(e) => setNewPatternName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") handleCreatePattern(); }}
                placeholder="Pattern name (e.g. Tue Order)"
                className="flex-1 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-white placeholder-zinc-600 focus:outline-none focus:ring-1 focus:ring-violet-500"
              />
              <button
                onClick={handleCreatePattern}
                disabled={!newPatternName.trim()}
                className="flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <Plus className="h-3 w-3" />Create & Import
              </button>
            </div>
            <input
              ref={patternImportRef}
              type="file"
              accept=".xlsx,.xls"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void handlePatternImportFile(f); e.target.value = ""; }}
            />
          </div>
        )}
      </div>

      <button type="button" onClick={onBack} className={`${SECONDARY_BUTTON} flex items-center gap-2 text-sm`}>
        <ArrowLeft className="h-4 w-4" />Back
      </button>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────

export default function AdminDailyInventoryTab() {
  const auth = getAuth();
  const manager = isManager(auth);

  // Derive initial city from auth; cityLock restricts switching
  const authCity: CityKey = (auth?.city || "").toLowerCase() === "dubai" ? "dubai" : "manila";
  const cityLocked = auth?.cityLock === "dubai" || auth?.cityLock === "manila";

  const [city, setCity] = useState<CityKey>(authCity);
  const cityBranches = CITY_BRANCHES[city];

  const [branch, setBranch] = useState<string>(cityBranches[0]);
  const [reportDate, setReportDate] = useState(todayYmd());
  const [shift, setShift] = useState("AM");
  const [sourceTab, setSourceTab] = useState<SourceType>("supplier");

  const [items, setItems] = useState<InvItem[]>([]);
  // entries persists across source tab switches (keyed by item_code)
  const [entries, setEntries] = useState<EntryMap>({});
  const [currentReportId, setCurrentReportId] = useState<number | null>(null);

  const entriesRef = useRef<EntryMap>({});
  useEffect(() => { entriesRef.current = entries; }, [entries]);

  const headerRef = useRef<{ branch: string; reportDate: string; shift: string }>({ branch: cityBranches[0], reportDate: todayYmd(), shift: "AM" });
  useEffect(() => { headerRef.current = { branch, reportDate, shift }; }, [branch, reportDate, shift]);

  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [error, setError] = useState("");
  const [itemsLoading, setItemsLoading] = useState(true);

  const [view, setView] = useState<"form" | "history" | "detail" | "items" | "stock">("form");
  const [history, setHistory] = useState<ReportHeader[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedDetail, setSelectedDetail] = useState<ReportDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // All items across sources (for detail view)
  const [allItems, setAllItems] = useState<InvItem[]>([]);


  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Option 2: auto-recovery banner state
  const [recoveryDraft, setRecoveryDraft] = useState<ReportHeader | null>(null);
  // When restoring a draft whose branch differs from current, staff names reload after setBranch.
  // Store the intended name here so the staff-loading effect can resolve it correctly.

  // WAREHOUSE par pattern lookup for the form entry view (today's day, with fallback to any WAREHOUSE_* pattern)
  // Check pattern list first so we only fall back when the day-specific pattern truly doesn't exist,
  // not when it exists but has zero items configured (which is a valid intentional state).
  const [formWHLookup, setFormWHLookup] = useState<Record<string, number>>({});
  useEffect(() => {
    const dayName = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][new Date().getDay()];
    (async () => {
      try {
        const listRes = await apiFetch(withCity("/api/daily-inventory/par-patterns", city));
        const listData = await listRes.json() as { patterns?: string[] };
        const pats = listData.patterns || [];
        const targetPattern = pats.includes(`WAREHOUSE_${dayName}`)
          ? `WAREHOUSE_${dayName}`
          : (pats.find(p => p.startsWith("WAREHOUSE_")) ?? null);
        if (!targetPattern) return;
        const r = await apiFetch(withCity(`/api/daily-inventory/par-patterns/${encodeURIComponent(targetPattern)}/items`, city));
        const d = await r.json() as { items?: { item_code: string; par_level: number }[] };
        const lookup: Record<string, number> = {};
        (d.items || []).forEach((it) => { lookup[it.item_code] = it.par_level; });
        setFormWHLookup(lookup);
      } catch { /* ignore */ }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Load all items at mount for detail view (ensures allItems is complete regardless of which tabs are visited)
  useEffect(() => {
    void (async () => {
      try {
        // Both cities for somebody who works in both, not the one they are
        // registered in. This list is matched against whatever report gets
        // opened, and item codes are unique across cities (883 of them, 0
        // shared), so the two merge without colliding.
        const res = await apiFetch(withCity(
          "/api/daily-inventory/items",
          worksInEveryCity(auth?.role) ? EVERY_CITY : city));
        const text = await res.text();
        if (!res.ok) return;
        const data = JSON.parse(text || "[]") as InvItem[];
        if (Array.isArray(data)) {
          setAllItems((prev) => {
            const map = new Map(prev.map((i) => [i.item_code, i]));
            data.forEach((i) => map.set(i.item_code, i));
            return [...map.values()];
          });
        }
      } catch { /* non-critical */ }
    })();
  }, []); // mount only

  // Reset branch to first of new city when city changes; also clear any recovery banner
  useEffect(() => {
    if (currentReportId) return; // don't disrupt an active edit
    setBranch(CITY_BRANCHES[city][0]);
    setRecoveryDraft(null);
  }, [city]); // eslint-disable-line react-hooks/exhaustive-deps

  // スタッフ名の一覧は読み込まない。誰が出したかはログインで分かっており、
  // サーバもトークンの本人で上書きする（2026-09-27）。一覧を残すと、
  // 選べないのに読み込みだけ走る。

  // Items by source tab
  useEffect(() => {
    if (view !== "form") return;
    let cancelled = false;
    setItemsLoading(true);
    void (async () => {
      try {
        const res = await apiFetch(withCity(`/api/daily-inventory/items?source_type=${sourceTab}`, city));
        const text = await res.text();
        if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
        const data = JSON.parse(text || "[]") as InvItem[];
        if (cancelled) return;
        const all = Array.isArray(data) ? data : [];
        // CK tab → commissary items only, excluding CK-internal sections (not delivered to stores)
        // Supplier/Warehouse tabs → exclude commissary items AND CK-internal sections (data may be mis-categorized)
        const rows = sourceTab === "ck"
          ? all.filter((i) => i.is_commissary && !isCkInternalSection(i.section))
          : all.filter((i) => !i.is_commissary && !isCkInternalSection(i.section));
        setItems(rows);
        // Init entries for any new items (don't overwrite existing)
        setEntries((prev) => {
          const next = { ...prev };
          rows.forEach((item) => {
            if (!next[item.item_code]) next[item.item_code] = { qty: "", unit: item.default_unit, note: "" };
          });
          return next;
        });
        // Merge into allItems
        setAllItems((prev) => {
          const map = new Map(prev.map((i) => [i.item_code, i]));
          rows.forEach((i) => map.set(i.item_code, i));
          return [...map.values()];
        });
      } catch (e) {
        if (!cancelled) setError(`Failed to load items: ${e instanceof Error ? e.message : String(e)}`);
      } finally { if (!cancelled) setItemsLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [sourceTab, view]);

  // Refresh supplier items when entering detail view so supplier_names are never stale
  useEffect(() => {
    if (view !== "detail" || !selectedDetail) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch(withCity(`/api/daily-inventory/items?source_type=supplier&active_only=false`, city));
        const text = await res.text();
        if (!res.ok || cancelled) return;
        const data = JSON.parse(text || "[]") as InvItem[];
        if (!Array.isArray(data) || cancelled) return;
        setAllItems((prev) => {
          const map = new Map(prev.map((i) => [i.item_code, i]));
          data.forEach((i) => map.set(i.item_code, i));
          return [...map.values()];
        });
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [view, selectedDetail]); // eslint-disable-line react-hooks/exhaustive-deps

  const doSave = useCallback(async (showMsg: boolean): Promise<number | null> => {
    const h = headerRef.current;
    // 出した人はログイン中の本人。控えの手入力は残していない — 残すと
    // 「揺れた名前」が戻ってくる道がそのまま残る。
    const name = auth?.staffName || "";
    if (!name) { if (showMsg) setError("Could not tell who you are — sign in again."); return null; }
    setSaving(true); setError("");
    try {
      const ent = entriesRef.current;
      const payload = {
        branch: h.branch,
        report_date: h.reportDate,
        shift: h.shift,
        staff_name: name,
        entries: Object.entries(ent)
          .filter(([, e]) => e.qty !== "")
          .map(([item_code, e]) => { const n = parseFloat(e.qty); return { item_code, qty: isNaN(n) ? null : n, unit: e.unit || null, note: e.note || null }; }),
      };
      const res = await apiFetch(withCity("/api/daily-inventory/save", city), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Save failed");
      const data = JSON.parse(text) as { report_id: number };
      setCurrentReportId(data.report_id);
      if (showMsg) { setSaveMsg("Draft saved"); setTimeout(() => setSaveMsg(""), 3000); }
      return data.report_id;
    } catch (e) {
      setError(`Save error: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally { setSaving(false); }
    // auth を読むので依存に入れる。入れないと、ログインし直した直後の保存が
    // 古い名前で飛ぶ。
  }, [auth?.staffName]);

  const handleEntryChange = useCallback((itemCode: string, field: keyof EntryState, value: string) => {
    setEntries((prev) => ({ ...prev, [itemCode]: { ...prev[itemCode], [field]: value } }));
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => void doSave(false), 3000);
  }, [doSave]);

  const handleSubmit = async () => {
    let rid = currentReportId;
    if (!rid) { rid = await doSave(false); if (!rid) { setError((prev) => prev || "Save first."); return; } }
    if (!window.confirm("Submit this report? You will not be able to edit it after submit.")) return;
    setSubmitting(true); setError("");
    try {
      const res = await apiFetch(withCity("/api/daily-inventory/submit", city), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ report_id: rid }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(text || "Submit failed");
      setSubmitted(true);
    } catch (e) {
      setError(`Submit error: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setSubmitting(false); }
  };

  const loadHistory = async () => {
    setHistoryLoading(true);
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/reports?branch=${encodeURIComponent(branch)}&limit=30`, city));
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      const parsed = JSON.parse(text || "[]") as unknown;
      setHistory(Array.isArray(parsed) ? (parsed as ReportHeader[]) : []);
    } catch { setError("Failed to load history."); }
    finally { setHistoryLoading(false); }
  };

  const loadDetail = async (reportId: number) => {
    setDetailLoading(true); setError("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/reports/${reportId}`, city));
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      setSelectedDetail(JSON.parse(text) as ReportDetail);
      setView("detail");
    } catch (e) {
      setError(`Failed to load report: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setDetailLoading(false); }
  };

  useEffect(() => { if (view === "history") void loadHistory(); }, [view, branch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Option 1 + 2: load a DRAFT report back into the editable form
  const loadAndEditDraft = async (reportId: number) => {
    setDetailLoading(true); setError("");
    try {
      const res = await apiFetch(withCity(`/api/daily-inventory/reports/${reportId}`, city));
      const text = await res.text();
      if (!res.ok) throw new Error(text || `HTTP ${res.status}`);
      const detail = JSON.parse(text) as ReportDetail;
      // Restore entries first (branch-independent; keyed by item_code)
      const restored: EntryMap = {};
      for (const e of detail.entries) {
        restored[e.item_code] = {
          qty: e.qty !== null ? String(e.qty) : "",
          unit: e.unit || "",
          note: e.note || "",
        };
      }
      setEntries(restored);
      setCurrentReportId(detail.id);
      setReportDate(detail.report_date);
      setShift(detail.shift);
      // 下書きを戻すときに名前を突き合わせる必要はなくなった。出した人は
      // ログイン中の本人で決まる。
      if (detail.branch !== branch) setBranch(detail.branch);
      setRecoveryDraft(null);
      setSelectedDetail(null);
      setView("form");
    } catch (e) {
      setError(`Failed to load draft: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setDetailLoading(false); }
  };

  // Option 2: check for today's unsubmitted draft on mount + whenever branch changes (auto-recovery)
  // currentReportId not in deps intentionally: if user is already editing, skip (batched with setBranch in cross-branch restore)
  useEffect(() => {
    if (currentReportId) return; // already editing a report — don't disturb
    setRecoveryDraft(null);     // clear any banner from the previous branch
    void (async () => {
      try {
        const res = await apiFetch(withCity(`/api/daily-inventory/reports?branch=${encodeURIComponent(branch)}&limit=10`, city));
        if (!res.ok) return;
        const reports = JSON.parse(await res.text()) as ReportHeader[];
        const today = todayYmd();
        const todayDraft = reports.find((r) => r.report_date === today && r.status !== "SUBMITTED");
        if (todayDraft) setRecoveryDraft(todayDraft);
      } catch { /* silent — non-critical */ }
    })();
  }, [branch]); // eslint-disable-line react-hooks/exhaustive-deps

  // The order the categories are counted in, same source as the Item Master.
  const [sectionList, setSectionList] = useState<InvSection[]>([]);
  useEffect(() => {
    void (async () => {
      try {
        const res = await apiFetch(withCity("/api/daily-inventory/sections", city));
        if (!res.ok) return;                 // falls back to alphabetical
        const d = JSON.parse(await res.text()) as InvSection[];
        setSectionList(Array.isArray(d) ? d : []);
      } catch { /* falls back to alphabetical */ }
    })();
  }, []);

  const sections = orderSections(items.map((i) => i.section), sectionList);
  const countBySection = (sec: string) => {
    const sec_items = items.filter((i) => i.section === sec);
    const filled = sec_items.filter((i) => entries[i.item_code]?.qty !== "").length;
    return { total: sec_items.length, filled };
  };
  const lowItems = items.filter((item) => {
    const e = entries[item.item_code];
    if (!e || !e.qty) return false;
    const num = parseFloat(e.qty);
    return !Number.isNaN(num) && item.min_level !== null && num < item.min_level;
  });

  const toolbarDockRef = useRef<HTMLDivElement>(null);
  const [toolbarTopPx, setToolbarTopPx] = useState(88);
  const [toolbarHeightPx, setToolbarHeightPx] = useState(64);

  useLayoutEffect(() => {
    if (submitted) return;
    const measureTop = () => {
      const header = document.querySelector("header");
      const bottom = header?.getBoundingClientRect().bottom;
      setToolbarTopPx(typeof bottom === "number" ? Math.ceil(bottom) + 2 : 88);
    };
    const measureHeight = () => {
      const el = toolbarDockRef.current;
      if (el) setToolbarHeightPx(Math.max(48, Math.ceil(el.getBoundingClientRect().height)));
    };
    const run = () => { measureTop(); requestAnimationFrame(() => { measureHeight(); }); };
    run();
    window.addEventListener("resize", run);
    window.addEventListener("scroll", run, true);
    return () => { window.removeEventListener("resize", run); window.removeEventListener("scroll", run, true); };
  }, [submitted, view]);

  if (submitted) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col items-center justify-center gap-4 py-20">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/15 border border-emerald-500/25">
          <CheckCircle2 className="h-10 w-10 text-emerald-400" />
        </div>
        <h2 className="text-xl font-bold text-white">Report Submitted</h2>
        <p className="text-sm text-zinc-500">Report ID: {currentReportId}</p>
        <button type="button" onClick={() => { setSubmitted(false); setCurrentReportId(null); setEntries({}); setItems([]); setSourceTab("ck"); setView("form"); }}
          className={`mt-4 ${PRIMARY_BUTTON} text-sm`}>
          Start a new report
        </button>
      </div>
    );
  }

  if (view === "items") {
    return (
      <div className="relative mx-auto max-w-4xl pb-10 text-white">
        <ItemMasterView onBack={() => setView("form")} city={city} />
      </div>
    );
  }

  if (view === "stock") {
    // 打った数字が戻ってくる場所。入力画面と同じ導線に置く — 別ページを作ると
    // 誰も辿り着かない（設計思想の型6「作ったが繋いでいない」）。
    return (
      <div className="relative mx-auto max-w-4xl pb-24 text-white">
        <StoreStockView branch={branch} onBack={() => setView("form")} fetcher={apiFetch} />
      </div>
    );
  }

  const toolbarPortal = typeof document !== "undefined" && !submitted
    ? createPortal(
        <div ref={toolbarDockRef}
          className="fixed inset-x-0 z-[45] border-b border-white/8 bg-slate-950/95 shadow-lg shadow-black/30 backdrop-blur-xl pointer-events-auto [touch-action:manipulation]"
          style={{ top: toolbarTopPx }}>
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <h1 className="text-lg font-semibold text-white sm:text-xl">📦 Daily Inventory Report</h1>
            <div className="flex shrink-0 gap-2">
              {view === "form" && manager && (
                <button type="button" onClick={() => setView("items")}
                  className="flex items-center gap-1.5 rounded-xl border border-zinc-600/40 bg-zinc-700/30 px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-700/50 touch-manipulation">
                  <Settings2 className="h-3.5 w-3.5" />Manage Items
                </button>
              )}
              {view === "form" && STOCK_BRANCHES.includes(branch) && (
                <button type="button" onClick={() => { setView("stock"); setError(""); }}
                  className={`${SECONDARY_BUTTON} touch-manipulation py-2 text-sm`}>Stock</button>
              )}
              {view === "form" && (
                <button type="button" onClick={() => { setView("history"); setError(""); }} className={`${SECONDARY_BUTTON} touch-manipulation py-2 text-sm`}>History</button>
              )}
              {(view === "history" || view === "detail") && (
                <button type="button" onClick={() => { setView("form"); setSelectedDetail(null); setError(""); }} className={`${PRIMARY_BUTTON} touch-manipulation py-2 text-sm`}>Back to form</button>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;

  const actionBar = typeof document !== "undefined" && view === "form"
    ? createPortal(
        <div className="fixed inset-x-0 bottom-14 md:bottom-0 z-[60] border-t border-white/8 bg-slate-950/95 px-4 py-3 backdrop-blur-xl [padding-bottom:max(12px,env(safe-area-inset-bottom,0px))] pointer-events-auto [touch-action:manipulation]">
          <div className="mx-auto flex max-w-4xl justify-end gap-3">
            <button type="button" onClick={() => void doSave(true)} disabled={saving} className={`${SECONDARY_BUTTON} touch-manipulation py-2 text-sm disabled:opacity-50`}>
              {saving ? "Saving…" : "💾 Save draft"}
            </button>
            <button type="button" onClick={() => void handleSubmit()} disabled={submitting || saving} className={`${PRIMARY_BUTTON} touch-manipulation py-2 text-sm disabled:opacity-50`}>
              {submitting ? "Submitting…" : "✅ Submit report"}
            </button>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <div className="relative mx-auto max-w-4xl pb-40 text-white">
      <div aria-hidden className="w-full" style={{ height: toolbarHeightPx }} />
      {toolbarPortal}

      {error && <div className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/8 px-4 py-3 text-sm text-red-300">{error}</div>}
      {saveMsg && <div className="mb-4 rounded-2xl border border-emerald-500/25 bg-emerald-500/8 px-4 py-3 text-sm text-emerald-300">✓ {saveMsg}</div>}

      {/* Detail view */}
      {view === "detail" && selectedDetail && (
        <ReportDetailView
          detail={selectedDetail}
          items={allItems}
          onBack={() => { setSelectedDetail(null); setView("history"); }}
        />
      )}

      {/* History view */}
      {view === "history" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className={T_SECTION}>History — {branch}</h2>
            <span className="text-xs text-zinc-500">{history.length} reports</span>
          </div>
          {historyLoading ? (
            <div className={`${GLASS_CARD} py-12 text-center text-zinc-500`}>Loading…</div>
          ) : history.length === 0 ? (
            <div className={`${GLASS_CARD} py-12 text-center text-zinc-500`}>No reports yet for {branch}</div>
          ) : (
            <div className={GLASS_CARD}>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/5">
                    <th className={`${TABLE_HEADER} px-5 py-3 text-left`}>Date</th>
                    <th className={`${TABLE_HEADER} px-3 py-3 text-left`}>Shift</th>
                    <th className={`${TABLE_HEADER} px-3 py-3 text-left`}>Staff</th>
                    <th className={`${TABLE_HEADER} px-3 py-3 text-left`}>Status</th>
                    <th className={`${TABLE_HEADER} px-5 py-3 text-left hidden sm:table-cell`}>Submitted</th>
                    <th className={`${TABLE_HEADER} px-4 py-3 text-center`}></th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((r) => (
                    <tr key={r.id} className={`${TABLE_ROW} cursor-pointer`} onClick={() => r.status === "SUBMITTED" ? void loadDetail(r.id) : void loadAndEditDraft(r.id)}>
                      <td className={`${TABLE_CELL} px-5 font-medium text-white`}>{formatDate(r.report_date)}</td>
                      <td className={`${TABLE_CELL} px-3`}>{r.shift}</td>
                      <td className={`${TABLE_CELL} px-3`}>{r.staff_name}</td>
                      <td className={`${TABLE_CELL} px-3`}>
                        <span className={r.status === "SUBMITTED" ? BADGE_SUCCESS : BADGE_WARNING}>
                          {r.status === "SUBMITTED" ? <CheckCircle2 className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                          {r.status === "SUBMITTED" ? "SUBMITTED" : "DRAFT"}
                        </span>
                      </td>
                      <td className={`${TABLE_CELL} px-5 text-zinc-500 hidden sm:table-cell`}>
                        {r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "—"}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {detailLoading ? (
                          <span className="text-xs text-zinc-600">…</span>
                        ) : r.status === "SUBMITTED" ? (
                          <ChevronRight className="mx-auto h-4 w-4 text-zinc-600" />
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300">
                            Continue ↩
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Form view */}
      {view === "form" && (
        <>
          {/* Option 2: Auto-recovery banner */}
          {recoveryDraft && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-amber-300">Unfinished entry found</p>
                <p className="text-xs text-amber-200/70">
                  {recoveryDraft.shift} shift · {formatDate(recoveryDraft.report_date)} · {recoveryDraft.staff_name} · {recoveryDraft.branch}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setRecoveryDraft(null)}
                  className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-zinc-400 hover:text-white">
                  Start fresh
                </button>
                <button
                  type="button"
                  onClick={() => void loadAndEditDraft(recoveryDraft.id)}
                  disabled={detailLoading}
                  className="flex items-center gap-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30 disabled:opacity-50">
                  {detailLoading ? <Loader2 size={12} className="animate-spin" /> : null}
                  Restore ↩
                </button>
              </div>
            </div>
          )}

          {/* Header fields */}
          <div className={`${GLASS_CARD} mb-4 p-5`}>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
              {/* City — shown to all; disabled when cityLock prevents switching */}
              <div>
                <label className={`${T_LABEL} mb-1.5 block`}>City</label>
                <select
                  value={city}
                  onChange={(e) => { if (!currentReportId) setCity(e.target.value as CityKey); }}
                  disabled={cityLocked || Boolean(currentReportId)}
                  className={`${SELECT_CLASS} disabled:opacity-60`}>
                  <option value="manila">Manila</option>
                  <option value="dubai">Dubai</option>
                </select>
              </div>
              <div>
                <label className={`${T_LABEL} mb-1.5 block`}>Branch</label>
                <select value={branch} onChange={(e) => setBranch(e.target.value)} className={SELECT_CLASS}>
                  {cityBranches.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              <div className="min-w-0 overflow-hidden">
                <label className={`${T_LABEL} mb-1.5 block`}>Date</label>
                <input type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value)} className={`${INPUT_CLASS} appearance-none`} />
              </div>
              <div>
                <label className={`${T_LABEL} mb-1.5 block`}>Shift</label>
                <select value={shift} onChange={(e) => setShift(e.target.value)} className={SELECT_CLASS}>
                  {SHIFTS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div className="sm:col-span-1">
                {/* 誰が出したかはログインで分かっている。選ばせていたので
                    「Mary Jane」と「Mary」、「Samantha」と「Samantha Varca」が
                    別人として記録されていた（30日の実測）。サーバも本人で
                    上書きするので、ここは表示だけにする — 動かない選択欄を
                    残すと、次に読む人が「選べるはず」と考える。 */}
                <label className={`${T_LABEL} mb-1.5 block`}>Filed by</label>
                <div className={`${INPUT_CLASS} flex items-center bg-white/4 text-zinc-300`}>
                  {auth?.staffName || "—"}
                </div>
              </div>
            </div>
          </div>

          {/* Source tabs */}
          <div className="mb-4 flex gap-1 rounded-xl border border-white/8 bg-white/4 p-1">
            {SOURCE_TABS.map((tab) => (
              <button key={tab.id} type="button"
                onClick={() => setSourceTab(tab.id)}
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition ${
                  sourceTab === tab.id
                    ? "bg-white/12 text-white shadow"
                    : "text-zinc-500 hover:text-zinc-300"
                }`}>
                {tab.label}
              </button>
            ))}
          </div>

          {/* Role hint */}
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-white/6 bg-white/4 px-3 py-2 text-xs text-zinc-500">
            {sourceTab === "ck" && "👨‍🍳 Kitchen Staff — enter quantities for Central Kitchen items"}
            {sourceTab === "supplier" && "🚚 Kitchen Staff — enter quantities for daily Supplier deliveries"}
            {sourceTab === "warehouse" && "💼 Cashier — enter quantities for Warehouse items"}
          </div>

          {/* Low stock alert */}
          {lowItems.length > 0 && (
            <div className="mb-4 rounded-2xl border border-red-500/30 bg-red-500/8 p-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 flex-shrink-0 text-red-400" />
                <p className="text-sm font-semibold text-red-300">
                  Low Stock ({lowItems.length}):
                  <span className="ml-1 font-normal text-red-200/80">{lowItems.map((i) => i.item_name).join(", ")}</span>
                </p>
              </div>
            </div>
          )}

          {itemsLoading && (
            <div className={`${GLASS_CARD} mb-5 flex items-center gap-3 px-5 py-6`}>
              <div className="h-4 w-4 animate-spin rounded-full border-2 border-violet-500 border-t-transparent" />
              <span className="text-sm text-zinc-400">Loading {SOURCE_TABS.find((t) => t.id === sourceTab)?.label} items…</span>
            </div>
          )}

          {!itemsLoading && items.length === 0 && (
            <div className={`${GLASS_CARD} mb-5 py-12 text-center text-zinc-500 text-sm`}>
              No {SOURCE_TABS.find((t) => t.id === sourceTab)?.label} items yet.
              {manager && <span> Use <strong>Manage Items</strong> to add items or seed from Excel.</span>}
            </div>
          )}

          {/* Item sections */}
          {!itemsLoading && sections.map((sec) => {
            const sectionItems = items.filter((i) => i.section === sec);
            if (sectionItems.length === 0) return null;
            const { total, filled } = countBySection(sec);
            return (
              <div key={sec} className={`${GLASS_CARD} mb-5`}>
                <div className="flex items-center justify-between border-b border-white/5 px-5 py-3">
                  <h2 className={T_SECTION}>{fmtSection(sec)}</h2>
                  <span className="text-xs text-zinc-500">{filled} / {total} filled</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-white/5">
                        <th className={`${TABLE_HEADER} px-3 py-3 text-left`}>Item</th>
                        <th className={`${TABLE_HEADER} px-2 py-3 text-right`}>Qty</th>
                        <th className={`${TABLE_HEADER} px-2 py-3 text-left`}>Unit</th>
                        <th className={`${TABLE_HEADER} px-2 py-3 text-center`}>Status</th>
                        <th className={`${TABLE_HEADER} hidden sm:table-cell px-3 py-3 text-left`}>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectionItems.map((item) => {
                        const entry = entries[item.item_code] || { qty: "", unit: item.default_unit, note: "" };
                        const num = parseFloat(entry.qty);
                        const effectivePar = item.par_level ?? formWHLookup[item.item_code] ?? null;
                        const isLow = !Number.isNaN(num) && item.min_level !== null && num < item.min_level;
                        const isWarn = !isLow && !Number.isNaN(num) && effectivePar !== null && num < effectivePar;
                        return (
                          <tr key={item.item_code} className={[TABLE_ROW, isLow ? "bg-red-500/5" : isWarn ? "bg-amber-500/5" : ""].join(" ")}>
                            <td className={`${TABLE_CELL} px-3`}>
                              <span className={isLow ? "font-medium text-red-300" : isWarn ? "font-medium text-amber-300" : "text-zinc-200"}>
                                {item.item_name}
                              </span>
                              {effectivePar !== null && (
                                <div className="text-xs text-zinc-600">Par: {effectivePar} {entry.unit}</div>
                              )}
                            </td>
                            <td className="px-2 py-3">
                              <input
                                type="number" inputMode="decimal" step="any" min="0" value={entry.qty}
                                onChange={(e) => handleEntryChange(item.item_code, "qty", e.target.value)}
                                className="w-16 appearance-none rounded-xl border border-white/10 bg-white/6 px-2 py-1.5 text-right text-sm text-white outline-none focus:border-violet-500/50 focus:ring-2 focus:ring-violet-500/20 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                placeholder="—"
                              />
                            </td>
                            <td className="px-2 py-3">
                              <span className="text-sm text-zinc-400">{entry.unit || item.default_unit}</span>
                            </td>
                            <td className="px-2 py-3 text-center">
                              <StatusBadge qty={entry.qty} minLevel={item.min_level} parLevel={effectivePar} />
                            </td>
                            <td className="hidden sm:table-cell px-3 py-3">
                              <input type="text" value={entry.note} onChange={(e) => handleEntryChange(item.item_code, "note", e.target.value)}
                                className="w-full rounded-xl border border-white/10 bg-white/6 px-3 py-1.5 text-xs text-white placeholder:text-zinc-600 outline-none focus:border-violet-500/50"
                                placeholder="—" />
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
        </>
      )}

      {actionBar}
    </div>
  );
}
