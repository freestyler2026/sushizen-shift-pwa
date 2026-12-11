"use client";

import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bot,
  CalendarCog,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  ExternalLink,
  InboxIcon,
  Info,
  PencilLine,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wand2,
  XCircle,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { canAccessAdminNav, getAuth } from "@/lib/auth";
import ShiftScheduleView from "./ShiftScheduleView";
import ShiftMasterPanel from "@/components/ShiftMasterPanel";
import SelectDark from "@/components/SelectDark";
import StaffNamePicker from "@/components/StaffNamePicker";
import { BRANCHES, labelOf, type BranchCode, type City } from "@/lib/branches";
import {
  loadShiftMaster,
  checkViolations,
  buildAiContext,
  type ShiftMasterData,
  type ShiftViolation,
} from "@/lib/shiftMasterData";
import { fmtNum } from "@/lib/formatters";
import DayOffRequestsList from "./DayOffRequestsList";
import {
  countDayOffConflicts,
  dayOffIndex,
  describeDayOffConflict,
  type DayOffConflict,
  type DayOffDay,
} from "@/lib/day-off-conflicts";
import {
  crossBranchOverlapsFrom,
  describeCrossBranchOverlap,
  type CrossBranchOverlap,
} from "@/lib/cross-branch-overlaps";
import {
  BADGE_ERROR,
  BADGE_INFO,
  BADGE_SUCCESS,
  BADGE_WARNING,
  DANGER_BUTTON,
  GLASS_CARD,
  HIGHLIGHT_CARD,
  INPUT_CLASS,
  PRIMARY_BUTTON,
  SELECT_CLASS,
  SECONDARY_BUTTON,
  SMALL_BUTTON,
  TAB_ACTIVE,
  TAB_CONTAINER,
  TAB_INACTIVE,
  TABLE_CELL,
  TABLE_HEADER,
  TABLE_ROW,
  T_BODY,
  T_CAPTION,
  T_LABEL,
  T_PAGE_TITLE,
  T_SECTION,
} from "@/lib/ui-tokens";

type DraftRow = {
  id: string;
  work_date: string;
  staff_name: string;
  role: string;
  start_hour: number;
  end_hour: number;
  source?: string;
  updated_at?: string;
};

type DraftGenerateMonthResult = {
  ok: boolean;
  skipped?: boolean;
  skip_reason?: string;
  version_id: string;
  city: string;
  branch_code: string;
  target_month: string;
  rows_inserted: number;
  days_generated: number;
  source_days: Array<{
    target_date: string;
    reference_date: string;
    source_type: string;
    rows_copied: number;
    rows_generated?: number;
    forecast_orders_total?: number;
    required_staff_hours?: number;
    overtime_hours_added?: number;
    unresolved_hours?: number;
    demand_multiplier?: number;
    demand_label?: string;
  }>;
  version_week_start: string;
  summary?: {
    generation_mode?: string;
    forecast_source_months?: string[];
    previous_month_source?: string;
    target_day_count?: number;
    total_overtime_hours?: number;
    total_required_staff_hours?: number;
    total_planned_staff_hours?: number;
    total_unresolved_hours?: number;
    demand_coverage_ratio?: number;
    avg_branch_reliability?: number;
    reliability_buffer_hours?: number;
    fulltime_enforcement_days_added?: number;
    fulltime_enforcement_days_removed?: number;
    ramadan_shifts_adjusted?: number;
    opening_crew_target?: number;
    opening_crew_shifts_added?: number;
  };
};

type ReliabilityRow = {
  staff_name: string;
  reliability_score: number;
  absence_days: number;
  late_days: number;
  shift_days: number;
};

type BatchDraftVersion = {
  branch_code: string;
  branch_name: string;
  version_id: string;
  version_week_start: string;
  rows_inserted: number;
  days_generated: number;
  summary?: DraftGenerateMonthResult["summary"];
  reliability_summary?: ReliabilityRow[];
};

type BatchGenerateResult = {
  ok: boolean;
  city: string;
  target_month: string;
  branches_generated: number;
  total_rows_inserted: number;
  total_overtime_hours: number;
  total_unresolved_hours: number;
  versions: BatchDraftVersion[];
  failed_branches: Array<{ branch_code: string; detail: string }>;
  skipped_branches: Array<{ branch_code: string; reason: string }>;
};

type XlsxDiffRow = {
  work_date: string;
  staff_name: string;
  start_hour: number;
  end_hour: number;
  role: string;
  note?: string;
};

type XlsxImportPreview = {
  ok: boolean;
  parsed_count: number;
  warnings: string[];
  version_id: string;
  branch_code: string;
  diff: {
    added: number;
    removed: number;
    modified: number;
    unchanged: number;
    added_rows: XlsxDiffRow[];
    removed_rows: XlsxDiffRow[];
    modified_rows: Array<{ before: XlsxDiffRow; after: XlsxDiffRow }>;
  };
  new_rows: DraftRow[];
  day_off_conflicts?: DayOffConflict[];
};

type RecommendedAction =
  | {
      id: string;
      type: "staffing_rule";
      label: string;
      rationale: string;
      condition_type: "all_days" | "holiday" | "weekend";
      adjustment: number;
      exclude_hours: string;
    }
  | {
      id: string;
      type: "forecast_setting";
      label: string;
      rationale: string;
      setting_key: string;
      setting_value: number;
    };

type AiAnalysisResult = {
  overall_rating: "GOOD" | "FAIR" | "AT_RISK";
  overall_comment: string;
  key_risks: string[];
  recommendations: string[];
  branch_notes: Record<string, string>;
  recommended_actions?: RecommendedAction[];
};

type ApplyPrepareResult = {
  ok: boolean;
  confirm_token: string;
  expires_in_sec: number;
  preview: {
    city: string;
    branch_code: string;
    week_start: string;
    draft_version_id: string;
    rows_count: number;
    staff_count: number;
  };
  /** Shifts corrected after this draft was made, which Confirm Apply keeps. */
  conflict?: {
    kept_cells: string[];
  } | null;
  day_off_conflicts?: DayOffConflict[];
  cross_branch_overlaps?: CrossBranchOverlap[];
  /** Set when the week runs into another month: only these days are applied. */
  apply_window?: { date_from: string; date_to: string; message: string } | null;
};

type ApplyConfirmResult = {
  ok: boolean;
  city: string;
  branch_code: string;
  week_start: string;
  draft_version_id: string;
  published_version_id?: string;
  rows_copied?: number;
  warning?: string;
  export?: {
    ok?: boolean;
    sheet_url?: string;
    spreadsheet_id?: string;
    tab_main?: string;
    tab_headcount?: string;
    main_url?: string;
    headcount_url?: string;
    meta?: any;
  };
};

type ExportPrepareResult = {
  ok: boolean;
  confirm_token: string;
};

type ExportConfirmResult = {
  ok: boolean;
  warning?: string;
  sheet_url?: string;
  spreadsheet_id?: string;
  tab_main?: string;
  tab_headcount?: string;
  main_url?: string;
  headcount_url?: string;
  meta?: any;
};

type BatchApplyPrepareResult = {
  ok: boolean;
  items: Array<{
    branch_code: string;
    branch_name: string;
    week_start: string;
    confirm_token: string;
    preview: ApplyPrepareResult["preview"];
    conflict?: ApplyPrepareResult["conflict"];
    day_off_conflicts?: DayOffConflict[];
    cross_branch_overlaps?: CrossBranchOverlap[];
    apply_window?: ApplyPrepareResult["apply_window"];
  }>;
  total_rows_count: number;
  total_staff_count: number;
};

type BatchApplyConfirmResult = {
  ok: boolean;
  items: Array<{
    branch_code: string;
    branch_name: string;
    week_start: string;
    published_version_id?: string;
    rows_copied?: number;
    warning?: string;
    export?: ApplyConfirmResult["export"];
  }>;
  total_rows_copied: number;
};

type PublishedWeekResult = {
  ok: boolean;
  city: string;
  week_start: string;
  count: number;
  rows: Array<{
    work_date: string;
    branch_code: string;
    area: string;
    staff_name: string;
    role: string;
    start_hour: number;
    end_hour: number;
    is_exception: boolean;
  }>;
};

type VerifyResp = {
  ok: boolean;
  staff_name: string;
  role: "STAFF" | "MANAGER" | "MANAGEMENT" | "HQ" | "ADMIN" | "HR_MANAGER" | "DUBAI_MANAGEMENT" | "MANILA_MANAGEMENT";
};

type PendingSheetProposal = {
  id: string;
  city: string;
  branch_code: string;
  month_key: string;
  work_date: string;
  staff_name: string;
  start_hour: number;
  end_hour: number;
  proposed_staff_name: string;
  proposed_start_hour?: number | null;
  proposed_end_hour?: number | null;
  swap_with_staff?: string;
  /** Transfer Branch: the day moves to this branch on approval. */
  proposed_branch_code?: string | null;
  note?: string;
  source_tab?: string;
  source_row_number?: number;
  proposed_by?: string;
  proposed_at?: string;
};

function norm(s: string) {
  return (s || "").trim();
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function hourText(h: number) {
  const hh = Number(h || 0);
  const base = hh >= 24 ? hh - 24 : hh;
  const suffix = hh >= 24 ? "(+1)" : "";
  const wholeH = Math.floor(base);
  const mins = Math.round((base - wholeH) * 60);
  const timeStr = mins > 0 ? `${pad2(wholeH)}:${pad2(mins)}` : pad2(wholeH);
  return `${timeStr}${suffix}`;
}

function rangeText(st: number, en: number) {
  return `${hourText(st)}–${hourText(en)}`;
}

function isoDate(d: Date) {
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const dd = pad2(d.getDate());
  return `${y}-${m}-${dd}`;
}

function monthKey(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function nextMonthKey(base = new Date()) {
  return monthKey(new Date(base.getFullYear(), base.getMonth() + 1, 1));
}

function monthStartDate(month: string) {
  return new Date(`${month}-01T00:00:00`);
}

function monthDates(month: string) {
  const out: string[] = [];
  if (!month || month.length !== 7) return out;
  const start = monthStartDate(month);
  if (Number.isNaN(start.getTime())) return out;
  const y = start.getFullYear();
  const m = start.getMonth();
  const d = new Date(y, m, 1);
  while (d.getMonth() === m) {
    out.push(isoDate(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

function mondayOfDateString(dateStr: string) {
  const d = new Date(`${dateStr}T00:00:00`);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return isoDate(d);
}

function uniqueStaffCount(rows: DraftRow[]) {
  return new Set(rows.map((r) => norm(r.staff_name)).filter(Boolean)).size;
}

function sortRows(rows: DraftRow[]) {
  return [...rows].sort((a, b) => {
    if (a.work_date !== b.work_date) return a.work_date.localeCompare(b.work_date);
    if (a.staff_name !== b.staff_name) return a.staff_name.localeCompare(b.staff_name);
    if (a.start_hour !== b.start_hour) return a.start_hour - b.start_hour;
    return a.end_hour - b.end_hour;
  });
}

function weekStartsForMonth(month: string) {
  const s = new Set<string>();
  for (const d of monthDates(month)) s.add(mondayOfDateString(d));
  return Array.from(s).sort((a, b) => a.localeCompare(b));
}

function monthRangeLabel(month: string) {
  const dates = monthDates(month);
  if (!dates.length) return "";
  return `${dates[0]} -> ${dates[dates.length - 1]}`;
}

const API_BASE = "";

function qs(obj: Record<string, any>) {
  const p = new URLSearchParams();
  Object.entries(obj).forEach(([k, v]) => {
    if (v === undefined || v === null) return;
    const s = String(v);
    if (s === "") return;
    p.append(k, s);
  });
  const s = p.toString();
  return s ? `?${s}` : "";
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A proxy or router error page arrives as HTML. Showing the HTML says nothing;
 *  say what happened and what to do instead. */
function readableError(msg: string): string {
  const m = String(msg || "").trim();
  if (/^<!doctype html|^<html/i.test(m)) {
    return "The server did not answer in time. It may still have finished: reload the page and check "
      + "whether this branch now has a draft before trying again.";
  }
  if (/FUNCTION_INVOCATION_TIMEOUT|An error occurred with your deployment/i.test(m)) {
    return "The request timed out. It may still have finished: reload the page and check before trying again.";
  }
  return m;
}

async function apiGet<T = any>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`);
  const text = await res.text();
  if (!res.ok) {
    try {
      const j = JSON.parse(text);
      throw new Error(j?.detail || text || `GET ${path} failed`);
    } catch {
      throw new Error(text || `GET ${path} failed`);
    }
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

class ApiError extends Error {
  /** FastAPI's detail, when it was an object rather than a sentence. The apply
   *  paths send one (stale_draft, approved_day_off) and the caller reads it. */
  detail?: Record<string, unknown>;
  constructor(public status: number, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = "ApiError";
    this.detail = detail;
  }
}

async function apiPut<T = any>(path: string, body?: any): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text || `PUT ${path} failed`;
    try {
      const d = JSON.parse(text)?.detail;
      if (d) msg = typeof d === "object" ? String((d as Record<string, unknown>).message || msg) : String(d);
    } catch { /* non-JSON */ }
    throw new ApiError(res.status, msg);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

/** "19/10/2026, 18:04" in the reader's clock — the timestamp carries its zone. */
function fmtDateTimeShort(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

async function apiPost<T = any>(path: string, body?: any): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text || `POST ${path} failed`;
    let detail: Record<string, unknown> | undefined;
    try {
      const d = JSON.parse(text)?.detail;
      if (d && typeof d === "object") {
        // Reading this as a string printed "[object Object]" where the reason belonged.
        detail = d as Record<string, unknown>;
        msg = String(detail.message || detail.error || msg);
      } else if (d) {
        msg = String(d);
      }
    } catch { /* non-JSON */ }
    throw new ApiError(res.status, msg, detail);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

// Base spreadsheet URLs — NO gid anchor. Each monthly export creates a new tab
// (e.g. BB_2026-07_DRAFT_MAIN). Hardcoding a gid would keep opening the old tab.
const DUBAI_DRAFT_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1IkpYJUAa8OkysEPY2cRs8svrEBHZRIBVY6jGw309uco/edit";
const MANILA_DRAFT_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/1Eoj02lU8YWnDXSVWeJNeRLpYwLf5i3CHRN87nYVpHJs/edit";

// ---------------------------------------------------------------------------
// Forecast Settings Panel
// ---------------------------------------------------------------------------
type ForecastSettings = {
  holiday_multiplier: number;
  holiday_eve_multiplier: number;
  weekend_multiplier: number;
  weight_year_0: number;
  weight_year_1: number;
  weight_year_2: number;
  // anchor_month: stored as YYYYMM integer (e.g. 202604). 0 = disabled.
  anchor_month: number;
};

// Helper: "YYYY-MM" string ↔ YYYY.MM float
// Stored as YYYY.MM (e.g. 2026.04) to fit in DB NUMERIC(8,4). 0 = disabled.
function anchorMonthToStr(v: number): string {
  if (!v || v < 2000) return "";
  const year = Math.floor(v);
  const month = Math.round((v - year) * 100);
  if (month < 1 || month > 12) return "";
  return `${year}-${String(month).padStart(2, "0")}`;
}
function strToAnchorMonth(s: string): number {
  if (!s) return 0;
  const [y, m] = s.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return 0;
  return parseFloat(`${y}.${String(m).padStart(2, "0")}`);
}

const FORECAST_DEFAULTS_DUBAI: ForecastSettings  = { holiday_multiplier: 1.35, holiday_eve_multiplier: 1.20, weekend_multiplier: 1.25, weight_year_0: 0.80, weight_year_1: 0.20, weight_year_2: 0.00, anchor_month: 0 };
const FORECAST_DEFAULTS_MANILA: ForecastSettings = { holiday_multiplier: 1.35, holiday_eve_multiplier: 1.20, weekend_multiplier: 1.20, weight_year_0: 0.80, weight_year_1: 0.20, weight_year_2: 0.00, anchor_month: 0 };

function ForecastSettingsPanel({
  city,
  approverName,
  pin,
}: {
  city: string;
  approverName: string;
  pin: string;
}) {
  const defaults = city === "dubai" ? FORECAST_DEFAULTS_DUBAI : FORECAST_DEFAULTS_MANILA;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [vals, setVals] = useState<ForecastSettings>(defaults);

  async function loadSettings() {
    if (!city || !approverName || !pin) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ city, approver_name: approverName, pin });
      const res = await fetch(`/api/admin/forecast-settings?${qs}`);
      const j = await res.json();
      if (j.settings) setVals({ ...defaults, ...j.settings });
    } catch { /* ignore */ }
    setLoading(false);
  }

  async function saveSettings() {
    setSaving(true); setSaveMsg("");
    const keys = Object.keys(vals) as (keyof ForecastSettings)[];
    const w0 = vals.weight_year_0, w1 = vals.weight_year_1, w2 = vals.weight_year_2;
    const wSum = +(w0 + w1 + w2).toFixed(4);
    if (wSum < 0.99 || wSum > 1.01) { setSaveMsg(`⚠️ Weights must sum to 1.0 (currently ${wSum})`); setSaving(false); return; }
    try {
      for (const key of keys) {
        const res = await fetch("/api/admin/forecast-settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ city, key, value: vals[key], approver_name: approverName, pin }),
        });
        if (!res.ok) { const j = await res.json(); setSaveMsg(`❌ ${j.detail || "Failed"}`); setSaving(false); return; }
      }
      setSaveMsg("✅ Saved");
    } catch (e: any) { setSaveMsg(`❌ ${e.message}`); }
    setSaving(false);
  }

  function set(key: keyof ForecastSettings, raw: string) {
    const v = parseFloat(raw);
    if (!isNaN(v)) setVals((p) => ({ ...p, [key]: v }));
  }

  useEffect(() => { if (open) loadSettings(); }, [open, city]);

  const isModified = (key: keyof ForecastSettings) => vals[key] !== defaults[key];
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const mult = (v: number) => `×${v.toFixed(2)}`;

  return (
    <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-5">
      <button type="button" className="flex w-full items-center justify-between" onClick={() => setOpen((p) => !p)}>
        <span className="flex items-center gap-2 font-semibold text-emerald-300">
          <span className="text-lg">📊</span> Forecast Settings
        </span>
        <span className="text-neutral-400 text-sm">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-5">
          {loading ? <p className="text-xs text-neutral-500">Loading…</p> : (
            <>
              {/* Demand Multipliers */}
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-neutral-400">Demand Multipliers</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {([
                    ["holiday_multiplier",     "🎌 Holiday"],
                    ["holiday_eve_multiplier", "🌙 Eve of Holiday"],
                    ["weekend_multiplier",     city === "dubai" ? "🌴 Weekend (Fri–Sat)" : "🌴 Weekend (Sat–Sun)"],
                  ] as [keyof ForecastSettings, string][]).map(([key, lbl]) => (
                    <div key={key}>
                      <label className="block text-xs text-neutral-400 mb-1">
                        {lbl}
                        {isModified(key) && <span className="ml-1 text-amber-400">●</span>}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number" step="0.05" min="0.5" max="5"
                          value={vals[key]}
                          onChange={(e) => set(key, e.target.value)}
                          className={INPUT_CLASS + " text-sm w-24"}
                        />
                        <span className="text-xs text-neutral-500">{mult(vals[key])}</span>
                        {isModified(key) && (
                          <button type="button" onClick={() => setVals((p) => ({ ...p, [key]: defaults[key] }))} className="text-xs text-neutral-500 hover:text-neutral-300">↩</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              {/* Forecast Weights */}
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-neutral-400">Historical Forecast Weights</p>
                <p className="mb-3 text-xs text-neutral-500">How much weight to give each year&apos;s same-month data. Must sum to 100%.</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {([
                    ["weight_year_0", "Most recent year"],
                    ["weight_year_1", "2 years ago"],
                    ["weight_year_2", "3 years ago"],
                  ] as [keyof ForecastSettings, string][]).map(([key, lbl]) => (
                    <div key={key}>
                      <label className="block text-xs text-neutral-400 mb-1">
                        {lbl}
                        {isModified(key) && <span className="ml-1 text-amber-400">●</span>}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number" step="0.05" min="0" max="1"
                          value={vals[key]}
                          onChange={(e) => set(key, e.target.value)}
                          className={INPUT_CLASS + " text-sm w-24"}
                        />
                        <span className="text-xs text-neutral-500">{pct(vals[key])}</span>
                        {isModified(key) && (
                          <button type="button" onClick={() => setVals((p) => ({ ...p, [key]: defaults[key] }))} className="text-xs text-neutral-500 hover:text-neutral-300">↩</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {/* Weight sum indicator */}
                {(() => {
                  const s = +(vals.weight_year_0 + vals.weight_year_1 + vals.weight_year_2).toFixed(4);
                  const ok = s >= 0.99 && s <= 1.01;
                  return <p className={`mt-2 text-xs ${ok ? "text-neutral-500" : "text-rose-400 font-semibold"}`}>Sum: {pct(s)} {ok ? "✓" : "— must equal 100%"}</p>;
                })()}
              </div>
              {/* Anchor Month Override */}
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-neutral-400">Anchor Month Override</p>
                <p className="mb-2 text-xs text-neutral-500">
                  When set, this month&apos;s actual hourly order data replaces the &quot;most recent year&quot; reference.
                  Use this when operating hours changed and a specific month should drive all future drafts.
                </p>
                <div className="flex items-center gap-3">
                  <input
                    type="month"
                    value={anchorMonthToStr(vals.anchor_month)}
                    onChange={(e) => setVals((p) => ({ ...p, anchor_month: strToAnchorMonth(e.target.value) }))}
                    className={INPUT_CLASS + " text-sm w-40"}
                  />
                  {vals.anchor_month > 0 && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                      Active: {anchorMonthToStr(vals.anchor_month)}
                    </span>
                  )}
                  {vals.anchor_month !== defaults.anchor_month && (
                    <button
                      type="button"
                      onClick={() => setVals((p) => ({ ...p, anchor_month: defaults.anchor_month }))}
                      className="text-xs text-neutral-500 hover:text-neutral-300"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button type="button" onClick={saveSettings} disabled={saving} className={PRIMARY_BUTTON + " text-sm"}>
                  {saving ? "Saving…" : "Save Settings"}
                </button>
                <button type="button" onClick={() => setVals(defaults)} className="text-xs text-neutral-400 hover:text-neutral-200">Reset to defaults</button>
                {saveMsg && <span className="text-xs text-neutral-300">{saveMsg}</span>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Operating Hours Panel
// ---------------------------------------------------------------------------
type OpHoursRecord = {
  id: number;
  city: string;
  date_from: string;
  date_to: string;
  open_hour: number;
  close_hour: number;
  label: string;
};

function OperatingHoursPanel({
  city,
  approverName,
  pin,
  targetMonth,
}: {
  city: string;
  approverName: string;
  pin: string;
  targetMonth: string;
}) {
  const [records, setRecords] = useState<OpHoursRecord[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [openHour, setOpenHour] = useState("10");
  const [closeHour, setCloseHour] = useState("23");
  const [label, setLabel] = useState("");
  const [addError, setAddError] = useState("");

  async function loadRecords() {
    if (!city || !approverName || !pin) return;
    setLoading(true);
    try {
      const yr = targetMonth ? targetMonth.slice(0, 4) : new Date().getFullYear().toString();
      const qs = new URLSearchParams({ city, approver_name: approverName, pin, date_from: `${yr}-01-01`, date_to: `${yr}-12-31` });
      const res = await fetch(`/api/admin/operating-hours?${qs}`);
      const j = await res.json();
      setRecords(Array.isArray(j.records) ? j.records : []);
    } catch { /* ignore */ }
    setLoading(false);
  }

  async function addRecord() {
    setAddError("");
    if (!dateFrom || !dateTo) { setAddError("Start date and end date are required."); return; }
    const oh = parseInt(openHour), ch = parseInt(closeHour);
    if (isNaN(oh) || isNaN(ch) || oh < 0 || oh > 23 || ch < 1 || ch > 30) { setAddError("Open: 0–23. Close: 1–30 (25=1am next day, 26=2am next day…)"); return; }
    if (ch <= oh && ch <= 24) { setAddError("Same-day close must be after open. For next-day (e.g. 2am) enter 26."); return; }
    try {
      const res = await fetch("/api/admin/operating-hours", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, date_from: dateFrom, date_to: dateTo, open_hour: oh, close_hour: ch, label, approver_name: approverName, pin }),
      });
      if (!res.ok) { const j = await res.json(); setAddError(j.detail || "Failed"); return; }
      setDateFrom(""); setDateTo(""); setLabel("");
      loadRecords();
    } catch (e: any) { setAddError(e.message); }
  }

  async function deleteRecord(id: number) {
    await fetch(`/api/admin/operating-hours/${id}?approver_name=${encodeURIComponent(approverName)}`, { method: "DELETE", headers: { "X-Approver-Pin": pin } });
    setRecords((prev) => prev.filter((r) => r.id !== id));
  }

  useEffect(() => { if (open) loadRecords(); }, [open, targetMonth, city]);

  const fmt = (h: number) => h >= 25 ? `${String(h - 24).padStart(2, "0")}:00+1` : `${String(h).padStart(2, "0")}:00`;

  return (
    <div className="rounded-2xl border border-sky-500/20 bg-sky-500/5 p-5">
      <button type="button" className="flex w-full items-center justify-between" onClick={() => setOpen((p) => !p)}>
        <span className="flex items-center gap-2 font-semibold text-sky-300">
          <span className="text-lg">🕐</span> Operating Hours Override
          {records.length > 0 && <span className="ml-2 rounded-full bg-sky-500/20 px-2 py-0.5 text-xs text-sky-200">{records.length} period{records.length > 1 ? "s" : ""}</span>}
        </span>
        <span className="text-neutral-400 text-sm">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-neutral-400">Set restricted operating hours for a date range (e.g. war/emergency period). Shifts outside these hours will be set to 0 staff.</p>
          {/* Add form */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">From</label>
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={INPUT_CLASS + " text-sm"} />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">To</label>
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={INPUT_CLASS + " text-sm"} />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Label</label>
              <input type="text" placeholder="e.g. War period, Ramadan" value={label} onChange={(e) => setLabel(e.target.value)} className={INPUT_CLASS + " text-sm"} />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Open hour (0–23)</label>
              <input type="number" min={0} max={23} value={openHour} onChange={(e) => setOpenHour(e.target.value)} className={INPUT_CLASS + " text-sm"} />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Close hour (1–30, 25+=next day)</label>
              <input type="number" min={1} max={30} value={closeHour} onChange={(e) => setCloseHour(e.target.value)} className={INPUT_CLASS + " text-sm"} />
            </div>
            <div className="flex items-end">
              <button type="button" onClick={addRecord} className={PRIMARY_BUTTON + " w-full text-sm"}>Add</button>
            </div>
          </div>
          {addError && <p className="text-xs text-rose-400">{addError}</p>}
          {/* Quick presets */}
          <div className="flex flex-wrap gap-2">
            {[["11:00–21:00", "11", "21"], ["12:00–22:00", "12", "22"], ["10:00–20:00", "10", "20"], ["11:00–02:00+1", "11", "26"], ["11:00–05:00+1", "11", "29"]].map(([lbl, o, c]) => (
              <button key={lbl} type="button" onClick={() => { setOpenHour(o); setCloseHour(c); }} className="rounded-lg border border-sky-500/30 px-3 py-1 text-xs text-sky-300 hover:bg-sky-500/10">{lbl}</button>
            ))}
          </div>
          {/* List */}
          {loading ? <p className="text-xs text-neutral-500">Loading…</p> : records.length === 0 ? (
            <p className="text-xs text-neutral-500">No operating hour overrides set. Default: full 24h.</p>
          ) : (
            <div className="space-y-2">
              {records.map((r) => (
                <div key={r.id} className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2 text-sm">
                  <div>
                    <span className="font-mono text-sky-200">{r.date_from} → {r.date_to}</span>
                    <span className="mx-2 text-neutral-400">|</span>
                    <span className="text-white">{fmt(r.open_hour)}–{fmt(r.close_hour)}</span>
                    {r.label && <span className="ml-2 text-xs text-neutral-400">{r.label}</span>}
                  </div>
                  <button type="button" onClick={() => deleteRecord(r.id)} className="ml-2 text-xs text-rose-400 hover:text-rose-300">✕</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Staffing Rules Panel
// ---------------------------------------------------------------------------
type StaffingRule = {
  id: number;
  city: string;
  condition_type: string;
  adjustment: number;
  exclude_hours: string;
  label: string;
};

function StaffingRulesPanel({
  city,
  approverName,
  pin,
}: {
  city: string;
  approverName: string;
  pin: string;
}) {
  const [rules, setRules] = useState<StaffingRule[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [condition, setCondition] = useState("holiday");
  const [adjustment, setAdjustment] = useState("-1");
  const [peakExempt, setPeakExempt] = useState(true);
  const [peakStart, setPeakStart] = useState("18");
  const [peakEnd, setPeakEnd] = useState("22");
  const [label, setLabel] = useState("");
  const [addError, setAddError] = useState("");

  async function loadRules() {
    if (!city || !approverName || !pin) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ city, approver_name: approverName, pin });
      const res = await fetch(`/api/admin/staffing-rules?${qs}`);
      const j = await res.json();
      setRules(Array.isArray(j.rules) ? j.rules : []);
    } catch { /* ignore */ }
    setLoading(false);
  }

  async function addRule() {
    setAddError("");
    const adj = parseInt(adjustment);
    if (isNaN(adj) || adj === 0) { setAddError("Adjustment must be a non-zero integer."); return; }
    let excludeHours = "";
    if (peakExempt) {
      const ps = parseInt(peakStart), pe = parseInt(peakEnd);
      if (!isNaN(ps) && !isNaN(pe) && ps < pe) {
        excludeHours = Array.from({ length: pe - ps }, (_, i) => String(ps + i)).join(",");
      }
    }
    try {
      const res = await fetch("/api/admin/staffing-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, condition_type: condition, adjustment: adj, exclude_hours: excludeHours, label, approver_name: approverName, pin }),
      });
      if (!res.ok) { const j = await res.json(); setAddError(j.detail || "Failed"); return; }
      setLabel("");
      loadRules();
    } catch (e: any) { setAddError(e.message); }
  }

  async function deleteRule(id: number) {
    await fetch(`/api/admin/staffing-rules/${id}?approver_name=${encodeURIComponent(approverName)}`, { method: "DELETE", headers: { "X-Approver-Pin": pin } });
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  useEffect(() => { if (open) loadRules(); }, [open, city]);

  const conditionLabel = (c: string) => c === "holiday" ? "🎌 Holiday" : c === "weekend" ? "📅 Weekend" : "📆 Every Day";
  const adjColor = (a: number) => a < 0 ? "text-rose-300" : "text-emerald-300";

  return (
    <div className="rounded-2xl border border-violet-500/20 bg-violet-500/5 p-5">
      <button type="button" className="flex w-full items-center justify-between" onClick={() => setOpen((p) => !p)}>
        <span className="flex items-center gap-2 font-semibold text-violet-300">
          <span className="text-lg">⚙️</span> Staffing Adjustment Rules
          {rules.length > 0 && <span className="ml-2 rounded-full bg-violet-500/20 px-2 py-0.5 text-xs text-violet-200">{rules.length} rule{rules.length > 1 ? "s" : ""}</span>}
        </span>
        <span className="text-neutral-400 text-sm">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-neutral-400">Add rules to auto-adjust staff count during specific day types. Peak hours can be exempted to maintain service quality.</p>
          {/* Add form */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Condition</label>
              <SelectDark
                value={condition}
                onChange={setCondition}
                className={SELECT_CLASS + " text-sm"}
                options={[
                  { value: "holiday", label: "Holiday" },
                  { value: "weekend", label: "Weekend" },
                  { value: "all_days", label: "Every Day" },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Staff adjustment</label>
              <input type="number" placeholder="-1 or +1" value={adjustment} onChange={(e) => setAdjustment(e.target.value)} className={INPUT_CLASS + " text-sm"} />
            </div>
            <div>
              <label className="block text-xs text-neutral-400 mb-1">Label</label>
              <input type="text" placeholder="e.g. Holiday double pay" value={label} onChange={(e) => setLabel(e.target.value)} className={INPUT_CLASS + " text-sm"} />
            </div>
          </div>
          {/* Peak exempt */}
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-neutral-300 cursor-pointer">
              <input type="checkbox" checked={peakExempt} onChange={(e) => setPeakExempt(e.target.checked)} className="rounded" />
              Exempt peak hours from this rule
            </label>
            {peakExempt && (
              <div className="flex items-center gap-2 text-sm">
                <span className="text-neutral-400">Peak:</span>
                <input type="number" min={0} max={23} value={peakStart} onChange={(e) => setPeakStart(e.target.value)} className={INPUT_CLASS + " w-16 text-sm"} />
                <span className="text-neutral-400">–</span>
                <input type="number" min={1} max={24} value={peakEnd} onChange={(e) => setPeakEnd(e.target.value)} className={INPUT_CLASS + " w-16 text-sm"} />
                <span className="text-xs text-neutral-500">(rule skipped for these hours)</span>
              </div>
            )}
          </div>
          <button type="button" onClick={addRule} className={PRIMARY_BUTTON + " text-sm"}>Add Rule</button>
          {addError && <p className="text-xs text-rose-400">{addError}</p>}
          {/* List */}
          {loading ? <p className="text-xs text-neutral-500">Loading…</p> : rules.length === 0 ? (
            <p className="text-xs text-neutral-500">No staffing rules set.</p>
          ) : (
            <div className="space-y-2">
              {rules.map((r) => (
                <div key={r.id} className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2 text-sm">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-neutral-200">{conditionLabel(r.condition_type)}</span>
                    <span className={`font-mono font-bold ${adjColor(r.adjustment)}`}>{r.adjustment > 0 ? "+" : ""}{r.adjustment} staff</span>
                    {r.exclude_hours && <span className="text-xs text-neutral-400">exempt: {r.exclude_hours.replace(/,/g, ", ")}h</span>}
                    {r.label && <span className="text-xs text-neutral-500 italic">{r.label}</span>}
                  </div>
                  <button type="button" onClick={() => deleteRule(r.id)} className="ml-2 text-xs text-rose-400 hover:text-rose-300">✕</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exclusion Manager Panel component
// ---------------------------------------------------------------------------
type DraftExclusion = {
  id: number;
  city: string;
  branch_code: string;
  staff_name: string;
  reason: string;
  excluded_by: string;
  excluded_at: string;
  active_until: string | null;
};

const REASON_OPTIONS = [
  { value: "fired", label: "🔴 Fired / Terminated" },
  { value: "resigned", label: "🟠 Resigned" },
  { value: "duplicate", label: "🟡 Duplicate entry" },
  { value: "maternity", label: "🩷 Maternity / Paternity leave (no pay)" },
  { value: "medical", label: "🩺 Medical leave (no pay)" },
  { value: "transferred", label: "↪️ Transferred to another branch" },
  { value: "other", label: "⚪ Other" },
];

type InactiveStaff = { staff_name: string; branch_code: string };

function ExclusionManagerPanel({
  city,
  approverName,
  pin,
}: {
  city: string;
  approverName: string;
  pin: string;
}) {
  const [open, setOpen] = useState(false);
  const [exclusions, setExclusions] = useState<DraftExclusion[]>([]);
  const [inactiveStaff, setInactiveStaff] = useState<InactiveStaff[]>([]);
  const [loading, setLoading] = useState(false);
  const [branch, setBranch] = useState("");
  const [staffName, setStaffName] = useState("");
  const [reason, setReason] = useState("fired");
  const [activeUntil, setActiveUntil] = useState("");
  const [addError, setAddError] = useState("");
  const [addLoading, setAddLoading] = useState(false);

  const branches = BRANCHES[city as City] ?? [];

  async function load() {
    if (!city) return;
    setLoading(true);
    try {
      const [exRes, inRes] = await Promise.all([
        fetch(`/api/draft/exclusions?city=${encodeURIComponent(city)}`),
        fetch(`/api/draft/inactive-staff?city=${encodeURIComponent(city)}`),
      ]);
      const exJ = await exRes.json();
      const inJ = await inRes.json();
      setExclusions(Array.isArray(exJ.exclusions) ? exJ.exclusions : []);
      setInactiveStaff(Array.isArray(inJ.inactive_staff) ? inJ.inactive_staff : []);
    } catch { /* ignore */ }
    setLoading(false);
  }

  async function addExclusion() {
    setAddError("");
    if (!branch) { setAddError("Branch is required."); return; }
    if (!staffName.trim()) { setAddError("Staff name is required."); return; }
    setAddLoading(true);
    try {
      const res = await fetch("/api/draft/exclusions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city,
          branch_code: branch,
          staff_name: staffName.trim(),
          reason,
          excluded_by: approverName || "admin",
          active_until: activeUntil || null,
        }),
      });
      if (!res.ok) { const j = await res.json(); setAddError(j.detail || "Failed to add"); setAddLoading(false); return; }
      setStaffName("");
      setActiveUntil("");
      setReason("fired");
      await load();
    } catch (e: any) { setAddError(e.message); }
    setAddLoading(false);
  }

  async function removeExclusion(id: number) {
    await fetch(`/api/draft/exclusions/${id}`, { method: "DELETE" });
    setExclusions((prev) => prev.filter((e) => e.id !== id));
  }

  useEffect(() => { if (open) load(); }, [open, city]);

  const grouped = exclusions.reduce<Record<string, DraftExclusion[]>>((acc, e) => {
    (acc[e.branch_code] = acc[e.branch_code] || []).push(e);
    return acc;
  }, {});

  const reasonLabel = (r: string) => REASON_OPTIONS.find((o) => o.value === r)?.label ?? r;

  return (
    <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-5">
      <button type="button" className="flex w-full items-center justify-between" onClick={() => setOpen((p) => !p)}>
        <span className="flex items-center gap-2 font-semibold text-rose-300">
          <span className="text-lg">🚫</span> Draft Exclusions
          {(exclusions.length + inactiveStaff.length) > 0 && (
            <span className="ml-2 rounded-full bg-rose-500/20 px-2 py-0.5 text-xs text-rose-200">
              {exclusions.length + inactiveStaff.length} excluded
            </span>
          )}
        </span>
        <span className="text-neutral-400 text-sm">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-neutral-400">Staff listed here are automatically skipped when generating monthly drafts. Use for fired staff, duplicates, no-pay leave, or branch transfers.</p>

          {/* Auto-excluded: Inactive staff from Staff Roster */}
          {inactiveStaff.length > 0 && (
            <div className="rounded-xl border border-neutral-700/50 bg-neutral-800/30 p-4 space-y-2">
              <p className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5">
                <span>🔴</span> Auto-excluded — Inactive Staff (from Staff Roster)
              </p>
              <p className="text-xs text-neutral-500">These staff are set to Inactive in the Staff Roster and are automatically excluded from all draft generation. No manual action needed.</p>
              <div className="space-y-2">
                {Object.entries(
                  inactiveStaff.reduce<Record<string, InactiveStaff[]>>((acc, s) => {
                    (acc[s.branch_code] = acc[s.branch_code] || []).push(s);
                    return acc;
                  }, {})
                ).sort(([a], [b]) => a.localeCompare(b)).map(([bc, items]) => (
                  <div key={bc}>
                    <p className="text-xs font-medium text-neutral-400 mb-1">{bc ? `${labelOf(city as City, bc)} (${bc})` : "No Branch Assigned"}</p>
                    <div className="space-y-1">
                      {items.map((s) => (
                        <div key={s.staff_name} className="flex items-center gap-2 rounded-lg bg-neutral-900/40 px-3 py-1.5">
                          <span className="text-xs text-neutral-500">●</span>
                          <span className="text-sm text-neutral-300">{s.staff_name}</span>
                          <span className="ml-auto text-xs text-neutral-600 bg-neutral-800 rounded px-1.5 py-0.5">Inactive</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Add form */}
          <div className="rounded-xl border border-rose-500/10 bg-black/20 p-4 space-y-3">
            <p className="text-xs font-medium text-rose-200">Add exclusion (manual)</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Branch</label>
                <SelectDark value={branch} onChange={setBranch} className={SELECT_CLASS + " text-sm"}
                  options={[{ value: "", label: "Select…" }, ...branches.map((b) => ({ value: b.code, label: b.name }))]} />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs text-neutral-400 mb-1">Staff Name</label>
                {/* Typed, this had to match staff_master exactly or the exclusion
                    simply never fired — a misspelling kept drafting the person
                    it was written to stop, and said nothing. */}
                <StaffNamePicker
                  employeesOnly
                  city={city}
                  /* An exclusion is usually written about someone who has just
                     been let go, and letting them go takes them off the active
                     roster — an ACTIVE-only list is empty of exactly the people
                     this form is for. Six of the thirteen exclusions on record
                     name someone the active roster no longer carries. */
                  includeSeparated
                  value={staffName}
                  onChange={setStaffName}
                  className={SELECT_CLASS + " text-sm"}
                  aria-label="Staff to exclude from the draft"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Reason</label>
                <SelectDark value={reason} onChange={setReason} className={SELECT_CLASS + " text-sm"}
                  options={REASON_OPTIONS} />
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Active until (leave blank = permanent)</label>
                <input type="date"
                  className="w-full rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-rose-500"
                  value={activeUntil} onChange={(e) => setActiveUntil(e.target.value)}
                />
              </div>
            </div>
            {addError && <p className="text-xs text-rose-400">{addError}</p>}
            <button type="button" disabled={addLoading}
              onClick={addExclusion}
              className={`${PRIMARY_BUTTON} text-sm`}
            >
              {addLoading ? "Adding…" : "➕ Add Exclusion"}
            </button>
          </div>

          {/* List */}
          {loading ? (
            <p className="text-xs text-neutral-400">Loading…</p>
          ) : exclusions.length === 0 ? (
            <p className="text-xs text-neutral-500">No exclusions set. All previous-month staff will be included in the next draft.</p>
          ) : (
            <div className="space-y-3">
              {Object.entries(grouped).sort(([a], [b]) => a.localeCompare(b)).map(([bc, items]) => (
                <div key={bc}>
                  <p className="text-xs font-semibold text-neutral-300 mb-1">{labelOf(city as City, bc)} ({bc})</p>
                  <div className="space-y-1">
                    {items.map((ex) => (
                      <div key={ex.id} className="flex items-center justify-between gap-2 rounded-lg bg-black/20 px-3 py-2">
                        <div className="flex-1 min-w-0">
                          <span className="text-sm text-white font-medium truncate block">{ex.staff_name}</span>
                          <span className="text-xs text-neutral-400">
                            {reasonLabel(ex.reason)}
                            {ex.active_until && <> · until {ex.active_until}</>}
                          </span>
                        </div>
                        <button type="button" onClick={() => removeExclusion(ex.id)}
                          className="flex-shrink-0 text-xs text-rose-400 hover:text-rose-300 rounded px-2 py-0.5 hover:bg-rose-500/10">
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Demand Events Panel component
// ---------------------------------------------------------------------------
type DemandEvent = {
  id: number;
  city: string;
  branch_code: string;
  event_date: string;
  multiplier: number;
  label: string;
  created_by: string;
};

function DemandEventsPanel({
  city,
  approverName,
  pin,
  targetMonth,
}: {
  city: string;
  approverName: string;
  pin: string;
  targetMonth: string;
}) {
  const [events, setEvents] = useState<DemandEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [newDate, setNewDate] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newMult, setNewMult] = useState("1.3");
  const [addError, setAddError] = useState("");
  const [open, setOpen] = useState(false);

  async function loadEvents() {
    if (!city || !approverName || !pin || !targetMonth) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ city, approver_name: approverName, pin, date_from: `${targetMonth}-01`, date_to: `${targetMonth}-31` });
      const res = await fetch(`/api/admin/demand-events?${qs}`);
      const j = await res.json();
      setEvents(Array.isArray(j.events) ? j.events : []);
    } catch { /* ignore */ }
    setLoading(false);
  }

  async function addEvent() {
    setAddError("");
    if (!newDate || !newLabel) { setAddError("Date and label are required."); return; }
    const mult = parseFloat(newMult);
    if (isNaN(mult) || mult < 0.1 || mult > 5) { setAddError("Multiplier must be 0.1–5.0."); return; }
    try {
      const res = await fetch("/api/admin/demand-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city, branch_code: "", event_date: newDate, multiplier: mult, label: newLabel, approver_name: approverName, pin }),
      });
      if (!res.ok) { const j = await res.json(); setAddError(j.detail || "Failed"); return; }
      setNewDate(""); setNewLabel(""); setNewMult("1.3");
      loadEvents();
    } catch (e: any) { setAddError(e.message); }
  }

  async function deleteEvent(id: number) {
    await fetch(`/api/admin/demand-events/${id}?approver_name=${encodeURIComponent(approverName)}`, { method: "DELETE", headers: { "X-Approver-Pin": pin } });
    setEvents((prev) => prev.filter((e) => e.id !== id));
  }

  useEffect(() => { if (open) loadEvents(); }, [open, targetMonth, city]);

  const multColor = (m: number) => m >= 1.3 ? "text-amber-300" : m >= 1.1 ? "text-sky-300" : m < 1.0 ? "text-rose-300" : "text-neutral-300";

  return (
    <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-5">
      <button type="button" className="flex w-full items-center justify-between" onClick={() => setOpen((p) => !p)}>
        <div className="flex items-center gap-2">
          <span className="text-lg">📅</span>
          <span className="font-semibold text-amber-200">Demand Events — {targetMonth}</span>
          {events.length > 0 && !open && <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-xs text-amber-300">{events.length} events</span>}
        </div>
        <span className="text-xs text-neutral-500">{open ? "▲ Hide" : "▼ Manage holidays & campaigns"}</span>
      </button>

      {open ? (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-neutral-400">
            Register special days for <strong className="text-white">{city === "dubai" ? "Dubai" : "Manila"} — {targetMonth}</strong>.
            These multipliers are applied to demand forecasting when generating the monthly draft.
            UAE/Philippines public holidays are already applied automatically.
          </p>

          {/* Add new event */}
          <div className="grid grid-cols-1 gap-2 rounded-xl border border-white/10 bg-white/5 p-3 sm:grid-cols-4">
            <div>
              <div className="mb-1 text-xs text-neutral-400">Date</div>
              <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-white focus:outline-none" />
            </div>
            <div className="sm:col-span-2">
              <div className="mb-1 text-xs text-neutral-400">Label (e.g. Mega Sale, Ramadan)</div>
              <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Event name..." className="w-full rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-white focus:outline-none" />
            </div>
            <div>
              <div className="mb-1 text-xs text-neutral-400">Multiplier (1.0 = normal)</div>
              <div className="flex gap-2">
                <input value={newMult} onChange={(e) => setNewMult(e.target.value)} className="w-20 rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-sm text-white focus:outline-none" />
                <button type="button" onClick={addEvent} className="flex-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500">+ Add</button>
              </div>
            </div>
            {addError ? <div className="sm:col-span-4 text-xs text-rose-400">{addError}</div> : null}
          </div>

          {/* Multiplier presets */}
          <div className="flex flex-wrap gap-2">
            {[["🎉 Big Event ×1.5", "1.5"], ["📈 Promotion ×1.3", "1.3"], ["🌙 Ramadan ×1.2", "1.2"], ["📉 Slow Day ×0.8", "0.8"]].map(([label, val]) => (
              <button key={val} type="button" onClick={() => setNewMult(val)} className={`rounded-full border px-3 py-1 text-xs ${newMult === val ? "border-amber-400 bg-amber-400/20 text-amber-200" : "border-white/10 text-neutral-400 hover:border-white/30"}`}>{label}</button>
            ))}
          </div>

          {/* Events list */}
          {loading ? <p className="text-xs text-neutral-500">Loading…</p> : events.length === 0 ? (
            <p className="text-xs text-neutral-500">No events registered. UAE/PH holidays are applied automatically.</p>
          ) : (
            <div className="space-y-1.5">
              {events.map((ev) => (
                <div key={ev.id} className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm">
                  <div className="flex items-center gap-3">
                    <span className="w-24 font-mono text-xs text-neutral-400">{ev.event_date}</span>
                    <span className="text-white">{ev.label}</span>
                    {ev.branch_code ? <span className="text-xs text-neutral-500">[{ev.branch_code}]</span> : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`font-semibold ${multColor(ev.multiplier)}`}>×{ev.multiplier.toFixed(2)}</span>
                    <button type="button" onClick={() => deleteEvent(ev.id)} className="text-xs text-neutral-500 hover:text-rose-400">✕</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function AdminDraftPage() {
  const router = useRouter();
  const auth = getAuth();
  const [city, setCity] = useState<City>(String(auth?.city || "").toLowerCase() === "manila" ? "manila" : "dubai");
  const draftBranches = useMemo(() => BRANCHES[city].map((b) => b.code as BranchCode), [city]);
  const [targetMonth, setTargetMonth] = useState(nextMonthKey(new Date()));

  const [approverName, setApproverName] = useState(auth?.staffName || "");
  const [pin, setPin] = useState(auth?.pin || "");
  const [myRole, setMyRole] = useState<
    "STAFF" | "MANAGER" | "MANAGEMENT" | "HQ" | "ADMIN" | "HR_MANAGER" | "DUBAI_MANAGEMENT" | "MANILA_MANAGEMENT" | ""
  >("");

  const [prepared, setPrepared] = useState<null | {
    city: string;
    branch_codes: string[];
    target_month: string;
  }>(null);
  const [confirmChecked, setConfirmChecked] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // 409 guard: when generate_month returns 409 (already sent to Manual Shift),
  // store the blocked payload here so the user can confirm force-replace.
  const [replaceGuard, setReplaceGuard] = useState<{
    city: string;
    branch_codes: string[];
    target_month: string;
    blockedBranches: string[];
  } | null>(null);

  const [versions, setVersions] = useState<BatchDraftVersion[]>([]);
  /** Which branches Confirm Generate builds. All by default; after a failure
   *  only the failed ones stay ticked, so a retry does not regenerate (and
   *  throw away the approved changes of) the branches that worked. */
  const [genBranches, setGenBranches] = useState<string[]>([]);
  const monthVersionsReq = useRef(0);
  const [activeBranchCode, setActiveBranchCode] = useState<string>("");
  // Upcoming suspensions — fetched for the shift planner banner
  const [upcomingSuspensions, setUpcomingSuspensions] = useState<{
    staff_name: string; suspension_date: string; reason: string;
  }[]>([]);
  useEffect(() => {
    if (!auth?.hasSession && !auth?.accessToken) return;
    fetch(`/api/admin/conduct/enforcement/upcoming?city=${city}&days_ahead=30`, {
      headers: auth?.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {},
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((d) => setUpcomingSuspensions(Array.isArray(d?.suspensions) ? d.suspensions : []))
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, auth?.accessToken, auth?.hasSession]);
  const [rows, setRows] = useState<DraftRow[]>([]);
  const [generateResult, setGenerateResult] = useState<BatchGenerateResult | null>(null);

  const [newWorkDate, setNewWorkDate] = useState("");
  const [newStaffName, setNewStaffName] = useState("");
  const [newRole, setNewRole] = useState("");
  const [newStartHour, setNewStartHour] = useState("9");
  const [newEndHour, setNewEndHour] = useState("18");
  const [editingRow, setEditingRow] = useState<DraftRow | null>(null);
  const [draftTab, setDraftTab] = useState<"schedule" | "manage">("schedule");

  const [applyMonth, setApplyMonth] = useState(targetMonth);
  // Days off filed for this month, whatever the draft currently says about them.
  // Held as days rather than conflicts because the grid's own cells decide:
  // change a cell to Day Off and the chip goes on the spot, with no round trip.
  const [dayOffDays, setDayOffDays] = useState<DayOffDay[]>([]);
  const [applyPrepared, setApplyPrepared] = useState<BatchApplyPrepareResult | null>(null);
  // Set only by a 409 from apply/confirm: the draft rosters somebody on an
  // approved day off, or at hours they already work at another branch.
  const [applyDayOffBlock, setApplyDayOffBlock] = useState<{
    kind: "day_off" | "cross_branch";
    confirm_token: string;
    branch_name: string; week_start: string;
    conflicts: DayOffConflict[]; overlaps: CrossBranchOverlap[]; applied_before: number;
  } | null>(null);
  // Weeks already applied in this run, by confirm token. A token is spent once
  // it is applied, so "apply anyway" after a refusal must not send the earlier
  // weeks again -- the server answers 400 and the retry fails on a week that
  // had gone through.
  const appliedRef = useRef<Map<string, BatchApplyConfirmResult["items"][number]>>(new Map());
  // Waivers given in this run, per week (confirm token). "Apply anyway" is an
  // answer about the clashes that were shown -- one branch, one week. Kept
  // run-wide, one click waived every later week's clashes too, unseen. A
  // second refusal of the other kind for the same week keeps the first waiver.
  const waiversRef = useRef<Map<string, { dayOff: boolean; crossBranch: boolean }>>(new Map());
  const [applyResult, setApplyResult] = useState<BatchApplyConfirmResult | null>(null);
  const [published, setPublished] = useState<PublishedWeekResult | null>(null);
  const [pendingRows, setPendingRows] = useState<PendingSheetProposal[]>([]);
  const [syncBranchCode, setSyncBranchCode] = useState<string>("");
  const [selectedProposalIds, setSelectedProposalIds] = useState<string[]>([]);
  const [decisionNote, setDecisionNote] = useState("");
  const [pendingBusy, setPendingBusy] = useState(false);
  const [pendingMessage, setPendingMessage] = useState("");
  const [syncSkipped, setSyncSkipped] = useState<string[]>([]);
  const [syncStats, setSyncStats] = useState<{ rows_scanned: number; changed_rows: number; parsed_proposals: number } | null>(null);
  const [syncSkippedOpen, setSyncSkippedOpen] = useState(false);

  // AI analysis
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysisResult | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [openReliabilityBranch, setOpenReliabilityBranch] = useState<string | null>(null);
  const aiRef = useRef<HTMLDivElement | null>(null);
  const [selectedActions, setSelectedActions] = useState<Set<string>>(new Set());
  const [applyingActions, setApplyingActions] = useState(false);
  const [applyActionsError, setApplyActionsError] = useState("");

  // Staff Master Data (①②③④⑤)
  const [shiftMaster, setShiftMaster] = useState<ShiftMasterData | null>(null);
  const [violations, setViolations] = useState<ShiftViolation[]>([]);

  // Export state (manual toolbar on Schedule View)
  const [sheetExportLoading, setSheetExportLoading] = useState(false);
  const [sheetExportResult, setSheetExportResult] = useState<{ ok: boolean; url?: string } | null>(null);
  const [sheetExportError, setSheetExportError] = useState("");
  const [xlsxExporting, setXlsxExporting] = useState(false);

  // Editable XLSX export + import state
  const [xlsxEditDownloading, setXlsxEditDownloading] = useState(false);
  const [xlsxImportBusy, setXlsxImportBusy] = useState(false);
  const [xlsxImportPreview, setXlsxImportPreview] = useState<XlsxImportPreview | null>(null);
  const [xlsxImportError, setXlsxImportError] = useState("");
  const [xlsxApplyBusy, setXlsxApplyBusy] = useState(false);
  const xlsxFileInputRef = useRef<HTMLInputElement>(null);

  // Staff Roster Check — the month's roster, editable and saved (app/draft_roster.py)
  // last_day: the last working day; nothing after it is in the draft (Mahalo,
  // 2026-11-28). hr_last_day: the day HR's separation records give, if any.
  type RosterRow = { staff_name: string; days: number; home_branch: string; included: boolean; note: string;
    last_day?: string | null; hr_last_day?: string | null };
  type RosterData = {
    saved: boolean; saved_by?: string; saved_at?: string | null;
    branches: Record<string, RosterRow[]>;
    available: { staff_name: string; home_branch: string }[];
  };
  const [roster, setRoster] = useState<RosterData | null>(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState("");
  const [rosterDirty, setRosterDirty] = useState(false);
  const [rosterSaving, setRosterSaving] = useState(false);
  const [rosterMessage, setRosterMessage] = useState("");
  const [rosterOpen, setRosterOpen] = useState(true);
  // Only the latest roster request may land: preparing another month or city
  // while one is loading must not show (and then save) the old one.
  const rosterReq = useRef(0);

  // Auto-export state: triggered right after Confirm Generate
  const [autoExportBusy, setAutoExportBusy] = useState(false);
  const [autoExportResults, setAutoExportResults] = useState<Record<string, string>>({}); // branch_code → sheet url (success)
  const [autoExportErrors, setAutoExportErrors] = useState<Record<string, string>>({}); // branch_code → error msg
  const [autoExportRan, setAutoExportRan] = useState(false); // true once auto-export was triggered

  // ── Open the spreadsheet only after bringing it level with Manual Shift ────
  // The tabs were written at three moments and nowhere else, so opening the
  // sheet showed whatever the last of them had left -- Sharon Namale still at
  // Arjan three weeks after she was moved. Now the server knows which branch
  // tabs the schedule has changed under (app/sheet_sync.py); those are written
  // first, one branch per request, and then the sheet opens on the month's tab.
  type SheetLink = { month: string; branch_code: string; url: string };
  const [sheetSyncBusy, setSheetSyncBusy] = useState(false);
  const [sheetSyncProgress, setSheetSyncProgress] = useState("");
  const [sheetSyncLinks, setSheetSyncLinks] = useState<SheetLink[]>([]);
  const [sheetSyncErrors, setSheetSyncErrors] = useState<string[]>([]);

  const canOperate = myRole === "HQ" || myRole === "ADMIN";

  async function openSyncedSheet() {
    const base = city === "dubai" ? DUBAI_DRAFT_SHEET_URL : MANILA_DRAFT_SHEET_URL;
    // Opened inside the click, so the browser treats it as the user's own tab;
    // a window opened after the awaits below would be blocked as a pop-up.
    const win = typeof window !== "undefined" ? window.open("about:blank", "_blank") : null;
    // The old link had rel="noopener"; a window opened by script keeps a
    // handle back to this page unless it is dropped.
    if (win) win.opener = null;
    setSheetSyncBusy(true);
    setSheetSyncErrors([]);
    setSheetSyncLinks([]);
    const codes = BRANCHES[city].map((b) => b.code);
    // This month is where Manual Shift is being changed; the target month is
    // the one being drafted. Both are brought level.
    // The store's month, not the browser's: HQ opens this from Japan, where the
    // 1st arrives hours before it does in Manila or Dubai.
    const thisMonth = new Intl.DateTimeFormat("en-CA", {
      timeZone: city === "dubai" ? "Asia/Dubai" : "Asia/Manila", year: "numeric", month: "2-digit",
    }).format(new Date()).slice(0, 7);
    const months = Array.from(new Set([thisMonth, targetMonth]));
    const links: SheetLink[] = [];
    const errors: string[] = [];
    try {
      type Status = { branch_code: string; stale: boolean; has_data: boolean; url?: string | null; last_error?: string | null };
      const work: { month: string; code: string }[] = [];
      for (const m of months) {
        const st = await apiGet<{ branches: Status[] }>(
          `/api/admin/sheets/sync_status${qs({ city, month: m, branches: codes.join(",") })}`,
        );
        for (const b of st.branches || []) {
          if (!b.has_data) continue;
          if (b.stale || !b.url) work.push({ month: m, code: b.branch_code });
          else links.push({ month: m, branch_code: b.branch_code, url: b.url });
        }
      }
      for (let i = 0; i < work.length; i++) {
        const w = work[i];
        setSheetSyncProgress(`Updating ${labelOf(city, w.code)} ${w.month} (${i + 1}/${work.length})…`);
        try {
          const r = await apiPost<{ main_url?: string }>("/api/admin/sheets/sync", {
            city, branch_code: w.code, month: w.month,
          });
          if (r.main_url) links.push({ month: w.month, branch_code: w.code, url: r.main_url });
        } catch (e) {
          errors.push(`${labelOf(city, w.code)} ${w.month}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    } catch (e) {
      errors.push(`Could not check which tabs are out of date: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      links.sort((a, b) => (a.month === b.month ? a.branch_code.localeCompare(b.branch_code) : a.month < b.month ? 1 : -1));
      if (!win) errors.push("The browser blocked the new tab. Open the sheet from the links below.");
      setSheetSyncLinks(links);
      setSheetSyncErrors(errors);
      setSheetSyncProgress("");
      setSheetSyncBusy(false);
      const target = links.find((l) => l.month === targetMonth) ?? links.find((l) => l.month === thisMonth);
      if (win) win.location.href = target?.url || base;
    }
  }

  // The export walks every branch with a 300ms gap between them, so it is still
  // running long after the click that started it. Two copies of that loop had
  // been written out by hand, neither of them able to stop: leaving the page did
  // not end it, so it kept calling the export API for a screen nobody was on and
  // then set state on a component that was gone. In the test run that last step
  // reached for window after jsdom had torn down, and failed the whole suite
  // with all seventy files passing.
  const aliveRef = useRef(true);
  useEffect(() => () => { aliveRef.current = false; }, []);

  async function runAutoExport(
    city: string,
    month: string,
    branches: BatchDraftVersion[],
    approver: string,
    approverPin: string,
  ) {
    setAutoExportResults({});
    setAutoExportErrors({});
    setAutoExportRan(true);
    setAutoExportBusy(true);
    const results: Record<string, string> = {};
    const errors: Record<string, string> = {};
    for (const v of branches) {
      if (!aliveRef.current) return;
      try {
        const prep = await apiPost<ExportPrepareResult>(`/api/admin/export/month/prepare`, {
          city,
          branch_code: v.branch_code,
          month,
          mode: "DRAFT",
          approver_name: approver,
          pin: approverPin,
        });
        const conf = await apiPost<ExportConfirmResult>(`/api/admin/export/month/confirm`, {
          confirm_token: prep.confirm_token,
          approver_name: approver,
          pin: approverPin,
        });
        if (conf.ok) {
          results[v.branch_code] = conf.main_url || conf.sheet_url || "";
        } else {
          errors[v.branch_code] = conf.warning || "Export returned ok=false";
        }
        await sleep(300); // avoid Sheets API quota spikes
      } catch (e: any) {
        errors[v.branch_code] = String(e?.message || e || "Export failed");
      }
    }
    if (!aliveRef.current) return;
    setAutoExportResults(results);
    setAutoExportErrors(errors);
    setAutoExportBusy(false);
  }

  const targetMonthDates = useMemo(() => monthDates(targetMonth), [targetMonth]);
  const applyWeekStarts = useMemo(() => weekStartsForMonth(applyMonth), [applyMonth]);
  const version = useMemo(
    () => versions.find((item) => item.branch_code === activeBranchCode) || null,
    [versions, activeBranchCode]
  );

  const grouped = useMemo(() => {
    const m = new Map<string, DraftRow[]>();
    for (const r of sortRows(rows)) {
      const key = r.work_date;
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(r);
    }
    return Array.from(m.entries());
  }, [rows]);
  const pendingVisibleRows = useMemo(() => {
    if (!syncBranchCode) return pendingRows;
    return pendingRows.filter((r) => (r.branch_code || "").toUpperCase() === syncBranchCode.toUpperCase());
  }, [pendingRows, syncBranchCode]);
  useEffect(() => {
    if (!auth?.staffName) {
      router.replace("/login");
      return;
    }
    if (!canAccessAdminNav(auth)) {
      router.replace("/week");
    }
  }, [auth, router]);

  // Load staff master from localStorage on mount
  useEffect(() => {
    const saved = loadShiftMaster();
    if (saved) setShiftMaster(saved);
  }, []);

  // Re-run violations whenever rows or shiftMaster changes
  useEffect(() => {
    if (!shiftMaster || rows.length === 0) {
      setViolations([]);
      return;
    }
    setViolations(checkViolations(rows, shiftMaster));
  }, [rows, shiftMaster]);

  useEffect(() => {
    const run = async () => {
      // Phase 3: if the user already has a server-side session, use the stored role
      // directly — calling /api/auth/verify on mount exhausts the rate limit.
      const a = getAuth();
      if (a?.hasSession && a.role) {
        setMyRole(a.role as Parameters<typeof setMyRole>[0]);
        return;
      }
      const nm = approverName.trim();
      const p = pin.trim();

      if (!nm || !p) {
        setMyRole("");
        return;
      }

      try {
        const r = await apiPost<VerifyResp>(`/api/auth/verify${qs({ staff_name: nm, pin: p })}`);
        if (r?.ok) setMyRole(r.role || "");
        else setMyRole("");
      } catch {
        setMyRole("");
      }
    };

    run();
  }, [approverName, pin]);

  useEffect(() => {
    setPrepared(null);
    setVersions([]);
    setActiveBranchCode("");
    setRows([]);
    setGenerateResult(null);
    setApplyPrepared(null);
    setApplyResult(null);
    setPublished(null);
    setEditingRow(null);
    setApplyMonth(targetMonth);
    setError("");
  }, [city, targetMonth]);

  useEffect(() => {
    setApplyMonth(targetMonth);
  }, [targetMonth]);

  useEffect(() => {
    if (!versions.length) {
      setActiveBranchCode("");
      return;
    }
    if (!activeBranchCode || !versions.some((item) => item.branch_code === activeBranchCode)) {
      setActiveBranchCode(versions[0].branch_code);
    }
  }, [versions, activeBranchCode]);

  /** The draft each branch uses this month -- the same one the sheet and Sync
   *  use. Without it the page only knew drafts made in this visit: after a
   *  reload Schedule View, Apply and Branch Edit were gone. */
  async function fetchMonthVersions(c: string, month: string): Promise<BatchDraftVersion[]> {
    const res = await apiGet<{ items?: { branch_code: string; version_id: string; version_week_start: string; rows: number; days: number }[] }>(
      `/api/draft/month_versions${qs({ city: c, month })}`);
    return (res.items || []).map((v) => ({
      branch_code: v.branch_code,
      branch_name: labelOf(c as City, v.branch_code as BranchCode) || v.branch_code,
      version_id: v.version_id,
      version_week_start: v.version_week_start,
      rows_inserted: v.rows,
      days_generated: v.days,
    }));
  }

  useEffect(() => {
    const ticket = ++monthVersionsReq.current;
    (async () => {
      try {
        const list = await fetchMonthVersions(city, targetMonth);
        if (ticket !== monthVersionsReq.current) return;
        setVersions((cur) => (cur.length ? cur : list));
      } catch {
        /* Generate still works; the drafts just are not listed until then. */
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city, targetMonth]);

  // A branch that already has a draft starts unticked: regenerating it throws
  // away what was approved into it, so that has to be a deliberate tick.
  useEffect(() => {
    setGenBranches(prepared
      ? prepared.branch_codes.filter((b) => !versions.some((v) => v.branch_code === b))
      : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepared]);

  // Reset export state when branch changes
  useEffect(() => {
    setSheetExportResult(null);
    setSheetExportError("");
    setAutoExportRan(false);
    setAutoExportResults({});
    setAutoExportErrors({});
    setAutoExportBusy(false);
  }, [activeBranchCode]);

  // The window the grid needs days off for: the target month, widened to cover
  // any row that sits outside it. A draft that runs past the month end would
  // otherwise have rows the index says nothing about, and a chip that is simply
  // absent reads as "this is fine".
  // Two strings rather than an object, so the fetch below does not refire every
  // time the rows array is rebuilt with the same span.
  const [dayOffFrom, dayOffTo] = useMemo(() => {
    const dates = monthDates(targetMonth);
    if (dates.length === 0) return ["", ""];
    let lo = dates[0];
    let hi = dates[dates.length - 1];
    for (const r of rows) {
      const d = (r.work_date || "").slice(0, 10);
      if (!d) continue;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    return [lo, hi];
  }, [targetMonth, rows]);

  useEffect(() => {
    let dead = false;
    if (!dayOffFrom || !dayOffTo) { setDayOffDays([]); return; }
    (async () => {
      try {
        const res = await apiGet<{ items: DayOffDay[] }>(
          `/api/admin/day-off-days${qs({ city, date_from: dayOffFrom, date_to: dayOffTo })}`,
        );
        if (!dead) setDayOffDays(res.items || []);
      } catch {
        // An overlay. A failed scan must not stop the draft being read or edited.
        if (!dead) setDayOffDays([]);
      }
    })();
    return () => { dead = true; };
  }, [city, dayOffFrom, dayOffTo]);

  const dayOffByStaffDate = useMemo(() => dayOffIndex(dayOffDays), [dayOffDays]);

  useEffect(() => {
    let mounted = true;

    async function loadDraftRows() {
      if (!version?.version_id) {
        setRows([]);
        return;
      }
      try {
        const rr = await apiGet<{ ok: boolean; version_id: string; rows: DraftRow[] }>(
          `/api/draft/rows${qs({ version_id: version.version_id })}`
        );
        const nextRows = sortRows(rr.rows || []);
        if (!mounted) return;
        setRows(nextRows);
        if (nextRows.length > 0) {
          setNewWorkDate(nextRows[0].work_date);
        } else if (targetMonthDates.length > 0) {
          setNewWorkDate(targetMonthDates[0]);
        }
      } catch {
        if (mounted) setRows([]);
      }
    }

    setEditingRow(null);
    loadDraftRows();
    return () => {
      mounted = false;
    };
  }, [version?.version_id, targetMonthDates]);

  useEffect(() => {
    let mounted = true;

    async function loadPublished() {
      if (!applyWeekStarts.length) {
        setPublished(null);
        return;
      }
      try {
        const pr = await apiGet<PublishedWeekResult>(
          `/api/published/week${qs({ city, week_start: applyWeekStarts[0] })}`
        );
        if (mounted) setPublished(pr);
      } catch {
        if (mounted) setPublished(null);
      }
    }

    loadPublished();
    return () => {
      mounted = false;
    };
  }, [city, applyWeekStarts]);

  useEffect(() => {
    loadPendingProposals();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canOperate, approverName, pin, applyMonth, syncBranchCode]);


  async function fetchRoster(branchCodes: string[], targetMon: string, cityVal: string) {
    const ticket = ++rosterReq.current;
    setRosterLoading(true);
    setRosterError("");
    setRosterMessage("");
    setRosterDirty(false);
    try {
      const data = await apiGet<RosterData>(`/api/draft/roster${qs({
        city: cityVal, target_month: targetMon, branch_codes: branchCodes.join(","),
      })}`);
      if (ticket !== rosterReq.current) return;
      const branches: Record<string, RosterRow[]> = {};
      for (const bc of branchCodes) branches[bc] = Array.isArray(data?.branches?.[bc]) ? data.branches[bc] : [];
      // Every field defaulted: a partial answer must not take the page down.
      setRoster({ saved: !!data?.saved, saved_by: data?.saved_by, saved_at: data?.saved_at ?? null,
        branches, available: Array.isArray(data?.available) ? data.available : [] });
      // A suggestion has not been saved yet: saving it is a change to make.
      setRosterDirty(!data?.saved);
    } catch (e: any) {
      if (ticket !== rosterReq.current) return;
      setRoster(null);
      setRosterError(readableError(String(e?.message || e || "Could not load the roster.")));
    } finally {
      if (ticket === rosterReq.current) setRosterLoading(false);
    }
  }

  function rosterEdit(fn: (r: RosterData) => RosterData) {
    setRoster((prev) => (prev ? fn(prev) : prev));
    setRosterDirty(true);
    setRosterMessage("");
  }
  const rosterToggle = (bc: string, i: number) => rosterEdit((r) => ({
    ...r, branches: { ...r.branches, [bc]: r.branches[bc].map((s, j) => (j === i ? { ...s, included: !s.included } : s)) },
  }));
  const rosterMove = (bc: string, i: number, d: -1 | 1) => rosterEdit((r) => {
    const list = [...r.branches[bc]];
    const j = i + d;
    if (j < 0 || j >= list.length) return r;
    [list[i], list[j]] = [list[j], list[i]];
    return { ...r, branches: { ...r.branches, [bc]: list } };
  });
  const rosterChangeBranch = (bc: string, i: number, to: string) => rosterEdit((r) => {
    if (to === bc) return r;
    const moving = r.branches[bc][i];
    return { ...r, branches: { ...r.branches, [bc]: r.branches[bc].filter((_, j) => j !== i),
      [to]: [...(r.branches[to] || []), moving] } };
  });
  const rosterLastDay = (bc: string, i: number, day: string) => rosterEdit((r) => ({
    ...r, branches: { ...r.branches, [bc]: r.branches[bc].map((s, j) => (j === i ? { ...s, last_day: day || null } : s)) },
  }));
  const rosterRemove = (bc: string, i: number) => rosterEdit((r) => {
    const gone = r.branches[bc][i];
    return { ...r, branches: { ...r.branches, [bc]: r.branches[bc].filter((_, j) => j !== i) },
      available: [...r.available, { staff_name: gone.staff_name, home_branch: gone.home_branch }]
        .sort((a, b) => a.staff_name.localeCompare(b.staff_name)) };
  });
  const rosterAdd = (bc: string, name: string) => rosterEdit((r) => {
    const a = r.available.find((x) => x.staff_name === name);
    if (!a) return r;
    return { ...r, available: r.available.filter((x) => x.staff_name !== name),
      branches: { ...r.branches, [bc]: [...(r.branches[bc] || []),
        { staff_name: name, days: 0, home_branch: a.home_branch, included: true, note: "added" }] } };
  });

  async function saveRoster(): Promise<boolean> {
    if (!roster || !prepared) return false;
    setRosterSaving(true);
    setRosterMessage("");
    try {
      const entries = prepared.branch_codes.flatMap((bc) =>
        (roster.branches[bc] || []).map((s, i) => ({ staff_name: s.staff_name, branch_code: bc, sort_order: i, included: s.included,
          last_day: s.last_day || null })));
      const res = await apiPut<{ ok: boolean; saved: number;
        removed?: { staff_name: string; branch_code: string; last_day: string; rows_removed: number }[] }>(`/api/draft/roster`, {
        city: prepared.city, target_month: prepared.target_month, entries,
      });
      setRoster((r) => (r ? { ...r, saved: true, saved_by: approverName || r.saved_by, saved_at: new Date().toISOString() } : r));
      setRosterDirty(false);
      const gone = (res.removed || []).map((x) => `${x.staff_name} (${x.branch_code}): ${x.rows_removed} day(s) after ${x.last_day}`);
      setRosterMessage(`Saved ${res.saved} staff.` + (gone.length
        ? ` Removed from the draft — ${gone.join("; ")}. Press Open Manila draft spreadsheet to redraw the sheet.` : ""));
      return true;
    } catch (e: any) {
      setRosterMessage(readableError(String(e?.message || e || "Save failed")));
      return false;
    } finally {
      setRosterSaving(false);
    }
  }

  function prepareDraft() {
    setError("");
    setGenerateResult(null);
    setPrepared({
      city,
      branch_codes: draftBranches,
      target_month: targetMonth,
    });
    setConfirmChecked(false);
    setApplyPrepared(null);
    setApplyResult(null);
    setPublished(null);
    setRosterOpen(true);
    fetchRoster(draftBranches, targetMonth, city);
  }

  async function confirmGenerate() {
    if (!prepared) return;
    setLoading(true);
    setError("");
    setGenerateResult(null);
    // The month's drafts stay listed: clearing them here left Schedule View,
    // Apply and Branch Edit empty whenever generation stopped early.
    setApplyPrepared(null);
    setApplyResult(null);
    setPublished(null);
    setEditingRow(null);
    setApplyMonth(prepared.target_month);

    // Generation follows the saved roster, so save what is on screen first.
    if (roster && rosterDirty) {
      const ok = await saveRoster();
      if (!ok) {
        setError("The roster could not be saved, so nothing was generated. Fix the roster and try again.");
        setLoading(false);
        return;
      }
    }
    try {
      const nextVersions: BatchDraftVersion[] = [];
      const failedBranches: Array<{ branch_code: string; detail: string }> = [];
      const skippedBranches: Array<{ branch_code: string; reason: string }> = [];
      let totalRowsInserted = 0;
      let totalOvertimeHours = 0;
      let totalUnresolvedHours = 0;

      const blockedBranches: string[] = [];
      const toGenerate = prepared.branch_codes.filter((b) => genBranches.includes(b));
      if (!toGenerate.length) {
        throw new Error("Tick at least one branch to generate.");
      }
      monthVersionsReq.current += 1;   // a load still in flight must not overwrite this run
      for (const code of toGenerate) {
        try {
          // Unticked people are saved as left out; nothing extra to send.
          const extraExcluded: string[] = [];
          const res = (await apiPost(`/api/draft/generate_month`, {
            city: prepared.city,
            branch_code: code,
            target_month: prepared.target_month,
            created_by: approverName || "AI",
            extra_excluded_names: extraExcluded,
          })) as DraftGenerateMonthResult;
          // Branch had no previous-month data — skip gracefully (not an error)
          if (res.skipped) {
            skippedBranches.push({
              branch_code: res.branch_code,
              reason: res.skip_reason || "No previous month data — add staff manually.",
            });
            continue;
          }
          nextVersions.push({
            branch_code: res.branch_code,
            branch_name: labelOf("dubai", res.branch_code),
            version_id: res.version_id,
            version_week_start: res.version_week_start,
            rows_inserted: res.rows_inserted,
            days_generated: res.days_generated,
            summary: res.summary,
          });
          totalRowsInserted += Number(res.rows_inserted || 0);
          totalOvertimeHours += Number(res.summary?.total_overtime_hours || 0);
          totalUnresolvedHours += Number(res.summary?.total_unresolved_hours || 0);
        } catch (branchError: any) {
          if (branchError instanceof ApiError && branchError.status === 409) {
            blockedBranches.push(code);
          } else {
            failedBranches.push({
              branch_code: code,
              detail: readableError(String(branchError?.message || branchError || "Failed")),
            });
          }
        }
      }

      // Every branch's draft for the month: the ones just made, and the ones
      // this run did not touch (they keep their approved changes).
      let merged: BatchDraftVersion[] = nextVersions;
      try {
        const loaded = await fetchMonthVersions(prepared.city, prepared.target_month);
        merged = [...nextVersions, ...loaded.filter((l) => !nextVersions.some((n) => n.branch_code === l.branch_code))];
      } catch {
        /* keep what was generated */
      }
      setVersions(merged);
      if (failedBranches.length) setGenBranches(failedBranches.map((b) => b.branch_code));

      // If any branches were blocked by SENT_TO_MANUAL guard, show confirm modal
      if (blockedBranches.length > 0) {
        setReplaceGuard({
          city: prepared.city,
          // Only the branches that were refused -- Replace All used to rebuild
          // every branch, including the ones that had just been generated.
          branch_codes: blockedBranches,
          target_month: prepared.target_month,
          blockedBranches,
        });
        setLoading(false);
        if (!nextVersions.length) return; // all blocked, stop here
      }

      if (!nextVersions.length) {
        throw new Error(failedBranches.length
          ? failedBranches.map((b) => `${b.branch_code}: ${b.detail}`).join("\n")
            + "\n\nNothing was generated. The failed branches are still ticked — press Confirm Generate to retry."
          : `Failed to generate monthly drafts for ${city === "dubai" ? "Dubai" : "Manila"} branches.`);
      }

      setActiveBranchCode(nextVersions[0]?.branch_code || "");
      setGenerateResult({
        ok: failedBranches.length === 0,
        city: prepared.city,
        target_month: prepared.target_month,
        branches_generated: nextVersions.length,
        total_rows_inserted: totalRowsInserted,
        total_overtime_hours: totalOvertimeHours,
        total_unresolved_hours: totalUnresolvedHours,
        versions: nextVersions,
        failed_branches: failedBranches,
        skipped_branches: skippedBranches,
      });
      setApplyMonth(prepared.target_month);
      if (failedBranches.length) {
        setError(
          failedBranches
            .map((item) => `${item.branch_code}: ${item.detail}`)
            .join("\n")
          + `\n\nOnly ${failedBranches.map((b) => b.branch_code).join(", ")} ${failedBranches.length === 1 ? "is" : "are"} still ticked. `
          + "Press Confirm Generate again to retry just those; the other branches keep their drafts."
        );
      }

      if (canOperate && approverName.trim() && pin.trim()) {
        void runAutoExport(prepared.city, prepared.target_month, nextVersions, approverName, pin);
      }
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to generate monthly draft"));
    } finally {
      setLoading(false);
    }
  }

  // Called when user confirms "Replace All" in the 409 guard modal
  async function handleForceReplace() {
    if (!replaceGuard) return;
    // Same rule as Confirm Generate: generation follows the saved roster.
    if (roster && rosterDirty && !(await saveRoster())) {
      setError("The roster could not be saved, so nothing was regenerated. Fix the roster and try again.");
      return;
    }
    setReplaceGuard(null);
    setLoading(true);
    setError("");
    const nextVersions: BatchDraftVersion[] = [];
    const failedBranches: Array<{ branch_code: string; detail: string }> = [];
    let totalRowsInserted = 0;
    for (const code of replaceGuard.branch_codes) {
      try {
        const extraExcluded: string[] = [];   // the saved roster decides
        const res = (await apiPost(`/api/draft/generate_month`, {
          city: replaceGuard.city,
          branch_code: code,
          target_month: replaceGuard.target_month,
          created_by: approverName || "AI",
          force_replace: true,
          extra_excluded_names: extraExcluded,
        })) as DraftGenerateMonthResult;
        // A skipped branch made no draft: it must not replace the one it has.
        if ((res as { skipped?: boolean }).skipped || !res.version_id) continue;
        nextVersions.push({
          branch_code: res.branch_code,
          branch_name: labelOf("dubai", res.branch_code),
          version_id: res.version_id,
          version_week_start: res.version_week_start,
          rows_inserted: res.rows_inserted,
          days_generated: res.days_generated,
          summary: res.summary,
        });
        totalRowsInserted += Number(res.rows_inserted || 0);
      } catch (branchError: any) {
        failedBranches.push({
          branch_code: code,
          detail: readableError(String(branchError?.message || branchError || "Failed")),
        });
      }
    }
    if (nextVersions.length) {
      setVersions((cur) => [...nextVersions, ...cur.filter((c) => !nextVersions.some((n) => n.branch_code === c.branch_code))]);
      setActiveBranchCode(nextVersions[0]?.branch_code || "");
      setGenerateResult({
        ok: failedBranches.length === 0,
        city: replaceGuard.city,
        target_month: replaceGuard.target_month,
        branches_generated: nextVersions.length,
        total_rows_inserted: totalRowsInserted,
        total_overtime_hours: 0,
        total_unresolved_hours: 0,
        versions: nextVersions,
        failed_branches: failedBranches,
        skipped_branches: [],
      });
      setApplyMonth(replaceGuard.target_month);

      if (canOperate && approverName.trim() && pin.trim()) {
        void runAutoExport(replaceGuard.city, replaceGuard.target_month, nextVersions, approverName, pin);
      }
    }
    if (failedBranches.length) {
      setError(failedBranches.map((f) => `${f.branch_code}: ${f.detail}`).join("\n"));
    }
    setLoading(false);
  }

  function startEditRow(r: DraftRow) {
    setEditingRow(r);
    setNewWorkDate(r.work_date);
    setNewStaffName(r.staff_name);
    setNewRole(r.role || "");
    setNewStartHour(String(r.start_hour));
    setNewEndHour(String(r.end_hour));
  }

  function cancelEdit() {
    setEditingRow(null);
    setNewStaffName("");
    setNewRole("");
    setNewStartHour("9");
    setNewEndHour("18");
    setNewWorkDate(targetMonthDates[0] || "");
  }

  async function saveRow() {
    if (!version?.version_id) return;
    setLoading(true);
    setError("");

    try {
      const nextRow = {
        work_date: norm(newWorkDate),
        staff_name: norm(newStaffName),
        role: norm(newRole),
        start_hour: Number(newStartHour),
        end_hour: Number(newEndHour),
      };

      if (!nextRow.work_date) throw new Error("Date is required");
      if (!nextRow.staff_name) throw new Error("Staff name is required");
      if (Number.isNaN(nextRow.start_hour) || Number.isNaN(nextRow.end_hour)) {
        throw new Error("Start / End hour is invalid");
      }
      if (nextRow.end_hour <= nextRow.start_hour) {
        throw new Error("End hour must be greater than start hour");
      }

      if (editingRow?.id) {
        await apiPost(`/api/draft/rows/update`, {
          row_id: editingRow.id,
          ...nextRow,
        });
      } else {
        await apiPost(`/api/draft/rows/upsert`, {
          version_id: version.version_id,
          ...nextRow,
        });
      }

      const rr = await apiGet<{ ok: boolean; version_id: string; rows: DraftRow[] }>(
        `/api/draft/rows${qs({ version_id: version.version_id })}`
      );
      setRows(sortRows(rr.rows || []));

      setEditingRow(null);
      setNewStaffName("");
      setNewRole("");
      setNewStartHour("9");
      setNewEndHour("18");
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to save row"));
    } finally {
      setLoading(false);
    }
  }

  async function deleteRow(r: DraftRow) {
    if (!version?.version_id) return;
    setLoading(true);
    setError("");

    try {
      await apiPost(`/api/draft/rows/delete_by_id`, {
        row_id: r.id,
      });

      const rr = await apiGet<{ ok: boolean; version_id: string; rows: DraftRow[] }>(
        `/api/draft/rows${qs({ version_id: version.version_id })}`
      );
      setRows(sortRows(rr.rows || []));

      if (editingRow?.id === r.id) {
        cancelEdit();
      }
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to delete row"));
    } finally {
      setLoading(false);
    }
  }

  async function handleUpdateRow(
    id: string,
    fields: { work_date: string; staff_name: string; role: string; start_hour: number; end_hour: number }
  ) {
    if (!version?.version_id) return;
    setLoading(true);
    setError("");
    try {
      await apiPost(`/api/draft/rows/update`, { row_id: id, ...fields });
      const rr = await apiGet<{ ok: boolean; version_id: string; rows: DraftRow[] }>(
        `/api/draft/rows${qs({ version_id: version.version_id })}`
      );
      setRows(sortRows(rr.rows || []));
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to update row"));
    } finally {
      setLoading(false);
    }
  }

  async function handleDeleteRow(id: string) {
    if (!version?.version_id) return;
    setLoading(true);
    setError("");
    try {
      await apiPost(`/api/draft/rows/delete_by_id`, { row_id: id });
      const rr = await apiGet<{ ok: boolean; version_id: string; rows: DraftRow[] }>(
        `/api/draft/rows${qs({ version_id: version.version_id })}`
      );
      setRows(sortRows(rr.rows || []));
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to delete row"));
    } finally {
      setLoading(false);
    }
  }

  async function handleAddRow(date: string, staffName: string, role: string, start: number, end: number) {
    if (!version?.version_id) return;
    setLoading(true);
    setError("");
    try {
      await apiPost(`/api/draft/rows/upsert`, {
        version_id: version.version_id,
        work_date: date,
        staff_name: staffName,
        role,
        start_hour: start,
        end_hour: end,
      });
      const rr = await apiGet<{ ok: boolean; version_id: string; rows: DraftRow[] }>(
        `/api/draft/rows${qs({ version_id: version.version_id })}`
      );
      setRows(sortRows(rr.rows || []));
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to add row"));
    } finally {
      setLoading(false);
    }
  }

  async function buildApplyPrepared(): Promise<BatchApplyPrepareResult> {
    if (!versions.length) {
      throw new Error("No generated drafts found.");
    }
    if (!applyMonth) {
      throw new Error("Select a month to publish first.");
    }
    if (!applyWeekStarts.length) {
      throw new Error("No publishable weeks found for the selected month.");
    }

    const items: BatchApplyPrepareResult["items"] = [];
    let totalRowsCount = 0;
    let totalStaffCount = 0;
    for (const item of versions) {
      for (const weekStart of applyWeekStarts) {
        const res = await apiPost<ApplyPrepareResult>(`/api/draft/apply/prepare`, {
          city,
          branch_code: item.branch_code,
          week_start: weekStart,
          draft_version_id: item.version_id,
          approver_name: approverName,
          pin,
        });
        items.push({
          branch_code: item.branch_code,
          branch_name: item.branch_name,
          week_start: weekStart,
          confirm_token: res.confirm_token,
          preview: res.preview,
          conflict: res.conflict,
          day_off_conflicts: res.day_off_conflicts || [],
          cross_branch_overlaps: res.cross_branch_overlaps || [],
          apply_window: res.apply_window ?? null,
        });
        totalRowsCount += Number(res.preview?.rows_count || 0);
        totalStaffCount += Number(res.preview?.staff_count || 0);
      }
    }
    return {
      ok: true,
      items,
      total_rows_count: totalRowsCount,
      total_staff_count: totalStaffCount,
    };
  }

  async function prepareApply() {
    setLoading(true);
    setError("");
    setApplyPrepared(null);
    setApplyResult(null);
    // New tokens: nothing from an earlier run -- a refusal panel, a waiver, a
    // week marked applied -- belongs to them.
    setApplyDayOffBlock(null);
    appliedRef.current = new Map();
    waiversRef.current = new Map();

    try {
      const prepared = await buildApplyPrepared();
      setApplyPrepared(prepared);
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to prepare apply"));
    } finally {
      setLoading(false);
    }
  }

  async function confirmApply(waive?: "day_off" | "cross_branch") {
    setLoading(true);
    setError("");
    setApplyDayOffBlock(null);
    setApplyResult(null);
    const block = applyDayOffBlock;
    if (!waive) waiversRef.current = new Map();
    else if (block?.confirm_token) {
      const w = waiversRef.current.get(block.confirm_token) ?? { dayOff: false, crossBranch: false };
      if (waive === "day_off") w.dayOff = true;
      if (waive === "cross_branch") w.crossBranch = true;
      waiversRef.current.set(block.confirm_token, w);
    }

    try {
      const prepared = applyPrepared?.items?.length ? applyPrepared : await buildApplyPrepared();
      setApplyPrepared(prepared);
      const confirmedItems: BatchApplyConfirmResult["items"] = [];
      let totalRowsCopied = 0;
      for (const item of prepared.items) {
        const already = appliedRef.current.get(item.confirm_token);
        if (already) {
          confirmedItems.push(already);
          totalRowsCopied += Number(already.rows_copied || 0);
          continue;
        }
        let res: ApplyConfirmResult;
        try {
          res = await apiPost<ApplyConfirmResult>(`/api/draft/apply/confirm`, {
            confirm_token: item.confirm_token,
            approver_name: approverName,
            pin,
            auto_export: false,
            export_month: applyMonth,
            allow_approved_day_off: !!waiversRef.current.get(item.confirm_token)?.dayOff,
            allow_cross_branch_overlap: !!waiversRef.current.get(item.confirm_token)?.crossBranch,
          });
        } catch (err) {
          const is409 = err instanceof ApiError && err.status === 409;
          const conflicts =
            is409 && Array.isArray(err.detail?.day_off_conflicts)
              ? (err.detail!.day_off_conflicts as DayOffConflict[])
              : [];
          const overlaps = is409 ? crossBranchOverlapsFrom(err.detail) : [];
          if (conflicts.length === 0 && overlaps.length === 0) throw err;
          // Stop at the branch that was refused. The branches already applied
          // stay applied -- saying otherwise would be the more confusing lie.
          setApplyDayOffBlock({
            confirm_token: item.confirm_token,
            kind: conflicts.length > 0 ? "day_off" : "cross_branch",
            branch_name: item.branch_name,
            week_start: item.week_start,
            conflicts,
            overlaps,
            applied_before: confirmedItems.length,
          });
          return;
        }
        const done = {
          branch_code: item.branch_code,
          branch_name: item.branch_name,
          week_start: item.week_start,
          published_version_id: res.published_version_id,
          rows_copied: res.rows_copied,
          warning: res.warning,
        };
        appliedRef.current.set(item.confirm_token, done);
        confirmedItems.push(done);
        totalRowsCopied += Number(res.rows_copied || 0);
      }

      // Export once per branch/month to avoid Google Sheets write quota spikes.
      const exportByBranch: Record<string, ApplyConfirmResult["export"]> = {};
      const exportWarningByBranch: Record<string, string> = {};
      const uniqueBranches = Array.from(
        new Map(confirmedItems.map((x) => [x.branch_code, { code: x.branch_code, name: x.branch_name }])).values()
      );
      for (const branch of uniqueBranches) {
        try {
          const prep = await apiPost<ExportPrepareResult>(`/api/admin/export/month/prepare`, {
            city,
            branch_code: branch.code,
            month: applyMonth,
            mode: "FINAL",
            approver_name: approverName,
            pin,
          });
          const confirm = await apiPost<ExportConfirmResult>(`/api/admin/export/month/confirm`, {
            confirm_token: prep.confirm_token,
            approver_name: approverName,
            pin,
          });
          exportByBranch[branch.code] = {
            ok: confirm.ok,
            sheet_url: confirm.sheet_url,
            spreadsheet_id: confirm.spreadsheet_id,
            tab_main: confirm.tab_main,
            tab_headcount: confirm.tab_headcount,
            main_url: confirm.main_url,
            headcount_url: confirm.headcount_url,
            meta: confirm.meta,
          };
          if (confirm.warning) {
            exportWarningByBranch[branch.code] = String(confirm.warning);
          }
          await sleep(300);
        } catch (e: any) {
          exportWarningByBranch[branch.code] = String(e?.message || e || "Export failed");
        }
      }

      const items = confirmedItems.map((item) => ({
        ...item,
        export: exportByBranch[item.branch_code],
        warning: item.warning || exportWarningByBranch[item.branch_code],
      }));
      setApplyResult({
        ok: true,
        items,
        total_rows_copied: totalRowsCopied,
      });
      // Every token is spent. Kept, a later Confirm Apply -- after fixing a row
      // in the draft -- skipped every week as "already applied" and reported
      // success having sent nothing. Cleared, the next Confirm prepares afresh
      // and applies the draft as it is then.
      appliedRef.current = new Map();
      waiversRef.current = new Map();
      setApplyPrepared(null);

      const pr = await apiGet<PublishedWeekResult>(
        `/api/published/week${qs({ city, week_start: applyWeekStarts[0] })}`
      );
      setPublished(pr);
    } catch (e: any) {
      setError(String(e?.message || e || "Failed to confirm apply"));
    } finally {
      setLoading(false);
    }
  }

  async function loadPendingProposals() {
    if (!canOperate) return;
    if (!approverName.trim() || !pin.trim()) {
      setPendingRows([]);
      setSelectedProposalIds([]);
      return;
    }
    setPendingBusy(true);
    setPendingMessage("");
    try {
      const branchParam = syncBranchCode;
      const resp = await apiGet<{ ok: boolean; count: number; items: PendingSheetProposal[] }>(
        `/api/draft/sheet/proposals${qs({
          city,
          branch_code: branchParam,
          month_key: applyMonth,
          status: "PENDING_HQ",
          approver_name: approverName,
          pin,
          limit: 500,
        })}`
      );
      const items = Array.isArray(resp?.items) ? resp.items : [];
      setPendingRows(items);
      setSelectedProposalIds((prev) => prev.filter((id) => items.some((r) => r.id === id)));
    } catch (e: any) {
      setPendingMessage(String(e?.message || e || "Failed to load pending proposals"));
    } finally {
      setPendingBusy(false);
    }
  }

  function toggleSelectProposal(id: string, checked: boolean) {
    setSelectedProposalIds((prev) => {
      if (checked) {
        if (prev.includes(id)) return prev;
        return [...prev, id];
      }
      return prev.filter((x) => x !== id);
    });
  }

  function toggleSelectAllVisible(checked: boolean) {
    if (!checked) {
      setSelectedProposalIds((prev) => prev.filter((id) => !pendingVisibleRows.some((r) => r.id === id)));
      return;
    }
    setSelectedProposalIds((prev) => {
      const s = new Set(prev);
      for (const r of pendingVisibleRows) s.add(r.id);
      return Array.from(s);
    });
  }

  async function runBulkDecision(decision: "APPROVE" | "REJECT") {
    if (!selectedProposalIds.length) {
      setPendingMessage("Select at least one pending row.");
      return;
    }
    setPendingBusy(true);
    setPendingMessage("");
    try {
      const res = await apiPost<{ ok: boolean; updated: number; decision: string; draft_rows_applied: number;
        already_applied?: number; not_applied?: { staff_name: string; work_date: string; reason: string }[] }>(
        `/api/draft/sheet/decide`,
        {
          proposal_ids: selectedProposalIds,
          decision,
          approver_name: approverName,
          pin,
          note: decisionNote,
        }
      );
      const notApplied = res.not_applied || [];
      setPendingMessage(
        `${res.decision}: updated ${res.updated} rows` +
          (decision === "APPROVE" ? `, draft applied ${res.draft_rows_applied}` : "") +
          (res.already_applied ? ` · ${res.already_applied} already in the draft (nothing added)` : "") +
          (notApplied.length
            ? ` · ⚠️ ${notApplied.length} not applied — change these in the draft editor: `
              + notApplied.slice(0, 8).map((n) => `${n.staff_name} ${n.work_date} (${n.reason})`).join("; ")
              + (notApplied.length > 8 ? " …" : "")
            : "")
      );
      setSelectedProposalIds([]);
      await loadPendingProposals();
      if (version?.version_id) {
        const rr = await apiGet<{ ok: boolean; version_id: string; rows: DraftRow[] }>(
          `/api/draft/rows${qs({ version_id: version.version_id })}`
        );
        setRows(sortRows(rr.rows || []));
      }
    } catch (e: any) {
      setPendingMessage(String(e?.message || e || "Decision failed"));
    } finally {
      setPendingBusy(false);
    }
  }

  async function runAiAnalysis() {
    if (!generateResult || aiBusy) return;
    setAiBusy(true);
    setAiError("");
    setAiAnalysis(null);
    try {
      const branchResults = generateResult.versions.map((v) => ({
        branch_code: v.branch_code,
        branch_name: v.branch_name,
        summary: v.summary || {},
        reliability_summary: v.reliability_summary || [],
      }));
      const res = await apiPost<{ ok: boolean; analysis: AiAnalysisResult }>(
        `/api/draft/ai_analyze`,
        {
          city,
          target_month: generateResult.target_month,
          approver_name: approverName,
          pin,
          branch_results: branchResults,
          // ① Staff master context — included for AI prompt enrichment
          staff_rules_context: shiftMaster
            ? buildAiContext(shiftMaster, generateResult.target_month)
            : undefined,
        }
      );
      if (res.ok && res.analysis) {
        setAiAnalysis(res.analysis);
        // Pre-select all recommended actions by default
        const actionIds = new Set((res.analysis.recommended_actions || []).map((a) => a.id));
        setSelectedActions(actionIds);
        setTimeout(() => aiRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
      }
    } catch (e: any) {
      setAiError(String(e?.message || e || "AI analysis failed"));
    } finally {
      setAiBusy(false);
    }
  }

  async function applyAndRegenerate() {
    if (!aiAnalysis || !prepared || applyingActions) return;
    const actions = (aiAnalysis.recommended_actions || []).filter((a) => selectedActions.has(a.id));
    if (!actions.length) return;
    setApplyingActions(true);
    setApplyActionsError("");
    try {
      for (const action of actions) {
        if (action.type === "staffing_rule") {
          const res = await fetch("/api/admin/staffing-rules", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              city,
              condition_type: action.condition_type,
              adjustment: action.adjustment,
              exclude_hours: action.exclude_hours || "",
              label: `[AI] ${action.label}`,
              approver_name: approverName,
              pin,
            }),
          });
          if (!res.ok) {
            const j = await res.json().catch(() => ({}));
            throw new Error(`Staffing rule failed: ${j.detail || res.statusText}`);
          }
        } else if (action.type === "forecast_setting") {
          const res = await fetch("/api/admin/forecast-settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              city,
              key: action.setting_key,
              value: action.setting_value,
              approver_name: approverName,
              pin,
            }),
          });
          if (!res.ok) {
            const j = await res.json().catch(() => ({}));
            throw new Error(`Settings update failed: ${j.detail || res.statusText}`);
          }
        }
      }
      // Clear AI analysis so the new generation starts fresh
      setAiAnalysis(null);
      setSelectedActions(new Set());
      // Trigger regeneration
      await confirmGenerate();
    } catch (e: any) {
      setApplyActionsError(String(e?.message || e || "Failed to apply actions"));
    } finally {
      setApplyingActions(false);
    }
  }

  // ── Export to Google Sheets (draft mode) ──────────────────────────────────
  async function exportDraftToSheet() {
    if (!canOperate || !activeBranchCode) return;
    setSheetExportLoading(true);
    setSheetExportError("");
    setSheetExportResult(null);
    try {
      const prep = await apiPost<ExportPrepareResult>(`/api/admin/export/month/prepare`, {
        city,
        branch_code: activeBranchCode,
        month: targetMonth,
        mode: "DRAFT",
        approver_name: approverName,
        pin,
      });
      const confirm = await apiPost<ExportConfirmResult>(`/api/admin/export/month/confirm`, {
        confirm_token: prep.confirm_token,
        approver_name: approverName,
        pin,
      });
      setSheetExportResult({ ok: confirm.ok, url: confirm.main_url || confirm.sheet_url });
    } catch (e: any) {
      setSheetExportError(String(e?.message || e || "Export to sheet failed"));
    } finally {
      setSheetExportLoading(false);
    }
  }

  // ── Download .xlsx (browser-side pivot: staff × date) ────────────────────
  async function downloadDraftXlsx() {
    if (!rows.length) return;
    setXlsxExporting(true);
    try {
      const XLSX = await import("xlsx");

      const fmtH = (h: number) => {
        const base = h >= 24 ? h - 24 : h;
        const suffix = h >= 24 ? "(+1)" : "";
        const wh = Math.floor(base);
        const mm = Math.round((base - wh) * 60);
        return `${String(wh).padStart(2, "0")}:${String(mm).padStart(2, "0")}${suffix}`;
      };
      const fmtShift = (s: number, e: number) => `${fmtH(s)}-${fmtH(e)}`;

      // All unique dates (sorted) and staff names (alphabetical)
      const dates = Array.from(new Set(rows.map((r) => r.work_date))).sort();
      const staffNames = Array.from(new Set(rows.map((r) => r.staff_name))).sort();

      // Build lookup: staffName → date → shift string
      const lookup: Record<string, Record<string, string>> = {};
      for (const row of rows) {
        if (!lookup[row.staff_name]) lookup[row.staff_name] = {};
        const cell = fmtShift(row.start_hour, row.end_hour);
        const prev = lookup[row.staff_name][row.work_date];
        lookup[row.staff_name][row.work_date] = prev ? `${prev} / ${cell}` : cell;
      }

      // ── Sheet 1: Schedule grid ──────────────────────────────────────────
      const dayLabels = dates.map((d) => {
        const dt = new Date(d + "T00:00:00");
        const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getDay()];
        return `${dt.getDate()}(${wd})`;
      });

      const header = ["Staff Name", "Role", ...dayLabels];
      const dataRows = staffNames.map((name) => {
        const role = rows.find((r) => r.staff_name === name)?.role ?? "";
        const cells = dates.map((d) => lookup[name]?.[d] ?? "");
        return [name, role, ...cells];
      });

      const ws = XLSX.utils.aoa_to_sheet([header, ...dataRows]);
      ws["!cols"] = [
        { wch: 22 },
        { wch: 8 },
        ...dates.map(() => ({ wch: 13 })),
      ];
      // Freeze top row and first two columns
      ws["!freeze"] = { xSplit: 2, ySplit: 1, topLeftCell: "C2", activePane: "bottomRight" };

      // ── Sheet 2: Raw data ───────────────────────────────────────────────
      const rawHeaders = ["Date", "Day", "Staff Name", "Role", "Start", "End", "Shift"];
      const rawRows = [...rows]
        .sort((a, b) => a.work_date.localeCompare(b.work_date) || a.staff_name.localeCompare(b.staff_name))
        .map((r) => {
          const dt = new Date(r.work_date + "T00:00:00");
          const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dt.getDay()];
          return [r.work_date, wd, r.staff_name, r.role, fmtH(r.start_hour), fmtH(r.end_hour), fmtShift(r.start_hour, r.end_hour)];
        });
      const wsRaw = XLSX.utils.aoa_to_sheet([rawHeaders, ...rawRows]);
      wsRaw["!cols"] = [{ wch: 12 }, { wch: 5 }, { wch: 22 }, { wch: 8 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Schedule");
      XLSX.utils.book_append_sheet(wb, wsRaw, "Raw Data");

      const filename = `draft_${activeBranchCode}_${targetMonth}.xlsx`;
      XLSX.writeFile(wb, filename);
    } catch (e: any) {
      console.error("xlsx export failed", e);
    } finally {
      setXlsxExporting(false);
    }
  }

  // ── Editable XLSX download (server-side openpyxl with dropdowns) ──────────
  async function downloadEditableXlsx() {
    if (!version?.version_id || (!auth?.hasSession && !auth?.accessToken) || !canOperate) return;
    setXlsxEditDownloading(true);
    try {
      const res = await fetch(
        `/api/admin/draft/export-xlsx?version_id=${encodeURIComponent(version.version_id)}`,
        { headers: auth?.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {} },
      );
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || "Download failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `draft_${activeBranchCode}_${targetMonth}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e: any) {
      console.error("Editable xlsx download failed", e);
    } finally {
      setXlsxEditDownloading(false);
    }
  }

  async function previewXlsxImport(file: File) {
    if (!version?.version_id || (!auth?.hasSession && !auth?.accessToken)) return;
    setXlsxImportBusy(true);
    setXlsxImportError("");
    setXlsxImportPreview(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(
        `/api/admin/draft/import-xlsx/preview?version_id=${encodeURIComponent(version.version_id)}`,
        {
          method: "POST",
          headers: auth?.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {},
          body: formData,
        },
      );
      const text = await res.text();
      if (!res.ok) {
        const j = JSON.parse(text);
        throw new Error(j?.detail || text || "Preview failed");
      }
      setXlsxImportPreview(JSON.parse(text) as XlsxImportPreview);
    } catch (e: any) {
      setXlsxImportError(String(e?.message || e || "Preview failed"));
    } finally {
      setXlsxImportBusy(false);
    }
  }

  async function applyXlsxImport(allowApprovedDayOff = false) {
    if (!xlsxImportPreview || (!auth?.hasSession && !auth?.accessToken)) return;
    setXlsxApplyBusy(true);
    setXlsxImportError("");
    try {
      const res = await fetch(`/api/admin/draft/import-xlsx/apply`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(auth?.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {}),
        },
        body: JSON.stringify({
          version_id: xlsxImportPreview.version_id,
          rows: xlsxImportPreview.new_rows,
          allow_approved_day_off: allowApprovedDayOff,
        }),
      });
      const text = await res.text();
      if (!res.ok) {
        let detail: any = text;
        let conflicts: DayOffConflict[] = [];
        try {
          const j = JSON.parse(text);
          detail = j?.detail ?? text;
          if (detail && typeof detail === "object") {
            conflicts = Array.isArray(detail.day_off_conflicts) ? detail.day_off_conflicts : [];
            detail = detail.message || detail.detail || "Apply failed";
          }
        } catch {
          /* not JSON — show the body as it came */
        }
        if (res.status === 409 && conflicts.length > 0) {
          // Somebody was given the day off after this preview was taken.
          setXlsxImportPreview({ ...xlsxImportPreview, day_off_conflicts: conflicts });
          setXlsxImportError("");
          return;
        }
        throw new Error(String(detail || "Apply failed"));
      }
      const result = JSON.parse(text) as { ok: boolean; rows: DraftRow[]; rows_inserted: number };
      setRows(result.rows);
      setXlsxImportPreview(null);
      if (xlsxFileInputRef.current) xlsxFileInputRef.current.value = "";
    } catch (e: any) {
      setXlsxImportError(String(e?.message || e || "Apply failed"));
    } finally {
      setXlsxApplyBusy(false);
    }
  }

  async function syncFromSheet() {
    if (!canOperate) return;
    if (!approverName.trim() || !pin.trim()) {
      setPendingMessage("Approver and PIN are required.");
      return;
    }
    if (!applyMonth) {
      setPendingMessage("Select month first.");
      return;
    }
    if (!syncBranchCode) {
      setPendingMessage("Select branch first.");
      return;
    }
    setPendingBusy(true);
    setPendingMessage("Searching for MAIN tab…");
    try {
      const resp = await apiGet<{ ok: boolean; tabs: string[] }>(`/api/admin/sheet_tabs${qs({ city })}`);
      const all = Array.isArray(resp?.tabs) ? resp.tabs : [];
      const mains = all.filter((t) => /_MAIN$/i.test(t));
      // Match applyMonth with or without zero-padding (e.g. "2026-09" or "2026-9")
      const monthVariants = [applyMonth, applyMonth.replace(/-0(\d)$/, "-$1")];
      const branchPrefix = syncBranchCode.toUpperCase() + "_";
      // First: tab that matches both this branch AND this month (e.g. "BB_2026-9_DRAFT_MAIN")
      // Fallback: any MAIN tab for this month (single-branch spreadsheets or different naming)
      // This branch's tab for this month only. Falling back to "any MAIN tab"
      // imported another branch's edits under this branch.
      const tabMain =
        mains.find((t) => t.toUpperCase().startsWith(branchPrefix) && monthVariants.some((m) => t.includes(m)));
      if (!tabMain) {
        setPendingMessage(`No ${syncBranchCode.toUpperCase()} tab for ${applyMonth} in the spreadsheet. `
          + "Open the draft spreadsheet once so the tab is created, then sync again.");
        return;
      }
      setSyncSkipped([]);
      setSyncStats(null);
      setSyncSkippedOpen(false);
      setPendingMessage(`Syncing from "${tabMain}"…`);
      const res = await apiPost<{ ok: boolean; inserted: number; warnings?: string[]; stats?: { rows_scanned: number; changed_rows: number; parsed_proposals: number } }>(`/api/draft/sheet/propose_sync`, {
        city,
        branch_code: syncBranchCode,
        month_key: applyMonth,
        spreadsheet_id: "",
        tab_main: tabMain,
        a1_range: "A1:CL2000",
        // The draft of the branch being synced. The one open in the editor may
        // be another branch's, and approving would write this branch's staff
        // into it. Empty = the server picks this branch's draft for the month.
        draft_version_id: versions.find((v) => v.branch_code === syncBranchCode)?.version_id || "",
        approver_name: approverName,
        pin,
      });
      const skipped = res.warnings || [];
      setSyncSkipped(skipped);
      if (res.stats) setSyncStats(res.stats);
      const skipCount = skipped.length;
      setPendingMessage(
        `✅ Imported ${res.inserted} proposals from "${tabMain}"` +
        (skipCount ? ` · ⚠️ ${skipCount} rows skipped (see below)` : "")
      );
      await loadPendingProposals();
    } catch (e: any) {
      setPendingMessage(String(e?.message || e || "Sync failed"));
    } finally {
      setPendingBusy(false);
    }
  }


  // Auto-export banner computed values (used in JSX below)
  const aeHasSuccess = Object.keys(autoExportResults).length > 0;
  const aeHasError = Object.keys(autoExportErrors).length > 0;
  const aeAllFailed = !autoExportBusy && !aeHasSuccess && aeHasError;
  const aePartialFail = !autoExportBusy && aeHasSuccess && aeHasError;
  const aeBorderCls = autoExportBusy
    ? "border-sky-500/30 bg-sky-500/10"
    : aeAllFailed
      ? "border-red-500/30 bg-red-500/10"
      : aePartialFail
        ? "border-amber-500/30 bg-amber-500/10"
        : "border-emerald-500/30 bg-emerald-500/10";
  const aeLabelCls = autoExportBusy ? "text-sky-300" : aeAllFailed ? "text-red-300" : aePartialFail ? "text-amber-300" : "text-emerald-300";
  const aeLabelText = autoExportBusy
    ? "Exporting draft to Google Sheets…"
    : aeAllFailed
      ? "Sheet export failed"
      : aePartialFail
        ? "Sheet export partially failed"
        : "Draft exported to Google Sheets";

  return (
    <>
    {/* ── 409 Replace Guard Modal ──────────────────────────────────────────── */}
    {replaceGuard && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="w-full max-w-md rounded-2xl border border-amber-300 bg-white p-6 shadow-2xl">
          <div className="mb-4 flex items-start gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-amber-100">
              <span className="text-xl">⚠️</span>
            </div>
            <div>
              <h3 className="text-base font-semibold text-gray-900">Draft already sent to Manual Shift</h3>
              <p className="mt-1 text-sm text-gray-600">
                The following branches for <strong>{replaceGuard.target_month}</strong> have already been loaded
                into Manual Shift. Regenerating will overwrite any manual edits made there.
              </p>
            </div>
          </div>
          <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 mb-1">Blocked branches</p>
            <p className="text-sm text-amber-900 font-medium">{replaceGuard.blockedBranches.join(", ")}</p>
          </div>
          <p className="mb-5 text-sm text-gray-600">
            Are you sure you want to <strong>replace all</strong> and regenerate from scratch?
          </p>
          <div className="flex gap-3 justify-end">
            <button
              onClick={() => setReplaceGuard(null)}
              className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              onClick={handleForceReplace}
              className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
            >
              Replace All &amp; Regenerate
            </button>
          </div>
        </div>
      </div>
    )}
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
      className="max-w-5xl mx-auto px-4 py-8 space-y-6"
    >
      <div className="mb-2 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-violet-500/20 bg-gradient-to-br from-violet-500/20 to-purple-500/10">
          <CalendarCog className="h-5 w-5 text-violet-400" />
        </div>
        <div>
          <h1 className={T_PAGE_TITLE}>Draft Generator / Edit / Apply</h1>
          <p className={T_CAPTION}>Generate next month draft for all stores in the selected city, edit by branch, then publish week by week.</p>
        </div>
      </div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className={myRole ? BADGE_INFO : "inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-xs font-semibold text-amber-300"}>
          <ShieldCheck className="h-3 w-3" />
          {myRole ? `Verified role: ${myRole}` : "Role unverified — enter approver name & PIN"}
        </span>
      </div>

      {/* ── Upcoming Suspensions Banner ── */}
      {upcomingSuspensions.length > 0 && (
        <div className="mb-4 rounded-2xl border border-red-500/40 bg-red-950/20 px-4 py-3">
          <p className="mb-1.5 text-sm font-semibold text-red-300 flex items-center gap-1.5">
            🚫 Upcoming Suspensions ({upcomingSuspensions.length})
          </p>
          <div className="space-y-0.5">
            {upcomingSuspensions.map((s, i) => (
              <div key={i} className="flex items-center gap-3 text-sm">
                <span className="font-mono text-red-200 font-bold min-w-[90px]">{String(s.suspension_date).slice(0, 10)}</span>
                <span className="text-white font-medium">{s.staff_name}</span>
                <span className="text-zinc-400 text-xs truncate">— {s.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top-level tab bar */}
      <div className={TAB_CONTAINER}>
        <button
          type="button"
          onClick={() => setDraftTab("schedule")}
          className={draftTab === "schedule" ? TAB_ACTIVE : TAB_INACTIVE}
        >
          Schedule View
        </button>
        <button
          type="button"
          onClick={() => setDraftTab("manage")}
          className={draftTab === "manage" ? TAB_ACTIVE : TAB_INACTIVE}
        >
          Draft Management
        </button>
      </div>

      {/* ── Schedule View tab ── */}
      {draftTab === "schedule" && (
        <div className="mt-4">
          {!versions.length ? (
            <div className={`${GLASS_CARD} p-8 text-center`}>
              <div className="text-sm text-neutral-400 mb-2">No shift data yet</div>
              <div className={T_CAPTION}>Generate a draft in the Draft Management tab to display shifts here.</div>
            </div>
          ) : (
            <>
              <div className={`${TAB_CONTAINER} mb-4`}>
                {versions.map((item) => (
                  <button
                    key={item.branch_code}
                    type="button"
                    onClick={() => setActiveBranchCode(item.branch_code)}
                    className={activeBranchCode === item.branch_code ? TAB_ACTIVE : TAB_INACTIVE}
                  >
                    {item.branch_name}
                  </button>
                ))}
              </div>
              {/* Export / Import toolbar */}
              {rows.length > 0 && (
                <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/8 bg-white/3 px-3 py-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 mr-1">Export:</span>

                  {/* Google Sheets export */}
                  <button
                    type="button"
                    onClick={exportDraftToSheet}
                    disabled={sheetExportLoading || !canOperate}
                    className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-40 transition-colors"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {sheetExportLoading ? "Exporting…" : "Export to Sheet"}
                  </button>

                  {/* Local xlsx pivot view (read-only) */}
                  <button
                    type="button"
                    onClick={downloadDraftXlsx}
                    disabled={xlsxExporting}
                    className="flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-40 transition-colors"
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5" />
                    {xlsxExporting ? "Preparing…" : "Download .xlsx"}
                  </button>

                  {/* Editable Excel with dropdowns (for staff adjustment) */}
                  {canOperate && version?.version_id && (
                    <>
                      <div className="h-4 w-px bg-white/10" />
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500 mr-1">Staff Edit:</span>
                      <button
                        type="button"
                        onClick={downloadEditableXlsx}
                        disabled={xlsxEditDownloading}
                        className="flex items-center gap-1.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-300 hover:bg-violet-500/20 disabled:opacity-40 transition-colors"
                      >
                        <ArrowDownToLine className="h-3.5 w-3.5" />
                        {xlsxEditDownloading ? "Preparing…" : "Download Editable Excel"}
                      </button>
                      {/* Hidden file input for upload */}
                      <input
                        ref={xlsxFileInputRef}
                        type="file"
                        accept=".xlsx,.xls"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) previewXlsxImport(f);
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => xlsxFileInputRef.current?.click()}
                        disabled={xlsxImportBusy}
                        className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 transition-colors"
                      >
                        <ArrowUpFromLine className="h-3.5 w-3.5" />
                        {xlsxImportBusy ? "Parsing…" : "Upload Adjusted Excel"}
                      </button>
                    </>
                  )}

                  {/* Sheet export result link */}
                  {sheetExportResult?.ok && sheetExportResult.url && (
                    <a
                      href={sheetExportResult.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 rounded-lg border border-emerald-500/20 bg-emerald-500/8 px-2.5 py-1.5 text-xs text-emerald-400 hover:text-emerald-300 transition-colors"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Sheet updated — Open
                    </a>
                  )}
                  {sheetExportResult?.ok && !sheetExportResult.url && (
                    <span className="flex items-center gap-1 text-xs text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Sheet updated
                    </span>
                  )}
                  {sheetExportError && (
                    <span className="text-xs text-rose-400">{sheetExportError}</span>
                  )}
                  {xlsxImportError && (
                    <span className="text-xs text-rose-400">{xlsxImportError}</span>
                  )}

                  {!canOperate && (
                    <span className="text-[11px] text-zinc-600">HQ/Admin only for sheet export</span>
                  )}
                </div>
              )}

              {/* Import Preview Modal */}
              {xlsxImportPreview && (
                <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-amber-300">Import Preview — Review Changes</h3>
                    <button
                      type="button"
                      onClick={() => {
                        setXlsxImportPreview(null);
                        setXlsxImportError("");
                        if (xlsxFileInputRef.current) xlsxFileInputRef.current.value = "";
                      }}
                      className="text-xs text-zinc-500 hover:text-zinc-300"
                    >
                      ✕ Discard
                    </button>
                  </div>

                  {/* Summary counts */}
                  <div className="mb-3 flex flex-wrap gap-3">
                    <span className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300">
                      Parsed: <strong>{xlsxImportPreview.parsed_count}</strong> rows
                    </span>
                    {xlsxImportPreview.diff.added > 0 && (
                      <span className="rounded-md bg-emerald-900/40 px-2.5 py-1 text-xs text-emerald-300">
                        +{xlsxImportPreview.diff.added} added
                      </span>
                    )}
                    {xlsxImportPreview.diff.removed > 0 && (
                      <span className="rounded-md bg-rose-900/40 px-2.5 py-1 text-xs text-rose-300">
                        −{xlsxImportPreview.diff.removed} removed
                      </span>
                    )}
                    {xlsxImportPreview.diff.modified > 0 && (
                      <span className="rounded-md bg-amber-900/40 px-2.5 py-1 text-xs text-amber-300">
                        ~{xlsxImportPreview.diff.modified} modified
                      </span>
                    )}
                    <span className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-500">
                      {xlsxImportPreview.diff.unchanged} unchanged
                    </span>
                  </div>

                  {/* Warnings */}
                  {xlsxImportPreview.warnings.length > 0 && (
                    <div className="mb-3 rounded-lg border border-amber-500/20 bg-amber-900/20 p-2">
                      <p className="mb-1 text-[11px] font-semibold uppercase text-amber-400">Warnings</p>
                      {xlsxImportPreview.warnings.slice(0, 5).map((w, i) => (
                        <p key={i} className="text-[11px] text-amber-300/80">{w}</p>
                      ))}
                      {xlsxImportPreview.warnings.length > 5 && (
                        <p className="text-[11px] text-zinc-500">…and {xlsxImportPreview.warnings.length - 5} more</p>
                      )}
                    </div>
                  )}

                  {/* Sample diff rows */}
                  {(xlsxImportPreview.diff.added_rows.length > 0 || xlsxImportPreview.diff.removed_rows.length > 0 || xlsxImportPreview.diff.modified_rows.length > 0) && (
                    <div className="mb-3 max-h-48 overflow-y-auto rounded-lg border border-white/5 bg-black/20 p-2 text-[11px] font-mono">
                      {xlsxImportPreview.diff.added_rows.slice(0, 10).map((r, i) => (
                        <p key={`a${i}`} className="text-emerald-400">+ {r.work_date} {r.staff_name} {r.role}</p>
                      ))}
                      {xlsxImportPreview.diff.removed_rows.slice(0, 10).map((r, i) => (
                        <p key={`r${i}`} className="text-rose-400">− {r.work_date} {r.staff_name} {r.role}</p>
                      ))}
                      {xlsxImportPreview.diff.modified_rows.slice(0, 10).map((m, i) => (
                        <p key={`m${i}`} className="text-amber-400">~ {m.after.work_date} {m.after.staff_name}: {m.before.role || "—"} → {m.after.role || "—"}</p>
                      ))}
                    </div>
                  )}

                  {/* Days already given off that this file rosters anyway */}
                  {(xlsxImportPreview.day_off_conflicts?.length ?? 0) > 0 && (
                    <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-rose-300">
                        Already given off —{" "}
                        {countDayOffConflicts(xlsxImportPreview.day_off_conflicts || [])}
                      </p>
                      <div className="max-h-32 overflow-y-auto">
                        {(xlsxImportPreview.day_off_conflicts || []).map((c, i) => (
                          <p key={`doc${i}`} className="text-[11px] text-rose-200/90">
                            {describeDayOffConflict(c)}
                          </p>
                        ))}
                      </div>
                      <p className="mt-2 text-[11px] text-rose-300/70">
                        Take those days out of the file and upload it again, or import anyway
                        if the day off no longer stands.
                      </p>
                    </div>
                  )}

                  {xlsxImportError && (
                    <p className="mb-3 text-xs text-rose-400">{xlsxImportError}</p>
                  )}

                  {(xlsxImportPreview.day_off_conflicts?.length ?? 0) > 0 ? (
                    <button
                      type="button"
                      onClick={() => applyXlsxImport(true)}
                      disabled={xlsxApplyBusy}
                      className="flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/10 px-4 py-2 text-sm font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-50 transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {xlsxApplyBusy
                        ? "Importing…"
                        : `Import anyway — roster ${countDayOffConflicts(xlsxImportPreview.day_off_conflicts || [])} on their day off`}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => applyXlsxImport(false)}
                      disabled={xlsxApplyBusy}
                      className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black hover:bg-amber-400 disabled:opacity-50 transition-colors"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {xlsxApplyBusy ? "Applying…" : `Apply ${xlsxImportPreview.parsed_count} rows to Draft`}
                    </button>
                  )}
                </div>
              )}

              <DayOffRequestsList days={dayOffDays} rows={rows} month={targetMonth} />

              <ShiftScheduleView
                rows={rows}
                month={targetMonth}
                versionId={version?.version_id || ""}
                loading={loading}
                onUpdateRow={handleUpdateRow}
                onDeleteRow={handleDeleteRow}
                onAddRow={handleAddRow}
                masterData={shiftMaster ?? undefined}
                branchCode={activeBranchCode || undefined}
                dayOffByStaffDate={dayOffByStaffDate}
              />
            </>
          )}
        </div>
      )}

      {/* ── ドラフト管理 tab ── */}
      {draftTab === "manage" && (
        <>

      <div className={`${GLASS_CARD} p-6`}>
        <div className="mb-5 flex items-center gap-2">
          <Wand2 className="h-4 w-4 text-violet-400" />
          <h2 className={T_SECTION}>Generate Draft</h2>
        </div>

        {!canOperate ? (
          <div className={`${BADGE_WARNING} mb-4 px-4 py-2 text-sm`}>
            HQ / ADMIN only. Enter a valid approver name and PIN to verify your role.
          </div>
        ) : null}

        <div className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div>
            <label className={`${T_LABEL} block mb-1.5`}>City</label>
            <SelectDark
              value={city}
              onChange={(v) => { if (!loading) setCity(v === "manila" ? "manila" : "dubai"); }}
              className={SELECT_CLASS}
              options={[
                { value: "dubai", label: "Dubai" },
                { value: "manila", label: "Manila" },
              ]}
            />
          </div>
          <div>
            <label className={`${T_LABEL} block mb-1.5`}>Scope</label>
            <input
              className={INPUT_CLASS}
              readOnly
              value={`All ${city === "dubai" ? "Dubai" : "Manila"} stores`}
            />
          </div>
          <div>
            <label className={`${T_LABEL} block mb-1.5`}>Target Month</label>
            <input
              type="month"
              className={INPUT_CLASS}
              value={targetMonth}
              min={monthKey(new Date())}
              disabled={loading}
              onChange={(e) => { if (e.target.value && !loading) setTargetMonth(e.target.value); }}
            />
          </div>
          <div>
            <label className={`${T_LABEL} block mb-1.5`}>Approver</label>
            <input
              className={INPUT_CLASS}
              value={approverName}
              onChange={(e) => setApproverName(e.target.value)}
              placeholder="Your name"
            />
          </div>
          <div>
            <label className={`${T_LABEL} block mb-1.5`}>PIN</label>
            <input
              type="password"
              className={INPUT_CLASS}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="PIN"
            />
          </div>
        </div>

        <div className={`mb-5 ${HIGHLIGHT_CARD} p-4 shadow-lg shadow-violet-500/15 ring-1 ring-violet-400/30`}>
          <div className={`${T_LABEL} mb-2 text-violet-300`}>Draft spreadsheet (Google Sheets)</div>
          {Object.keys(autoExportResults).length > 0 ? (
            /* After export: show per-branch tab links so the user lands on the right month/tab */
            <div className="flex flex-wrap gap-2">
              {Object.entries(autoExportResults).map(([bc, url]) =>
                url ? (
                  <a key={bc} href={url} target="_blank" rel="noopener noreferrer"
                    className={`${PRIMARY_BUTTON} inline-flex items-center gap-2 text-sm no-underline`}>
                    <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
                    Open {labelOf(city, bc)} — {generateResult?.target_month}
                  </a>
                ) : null
              )}
              <a href={city === "dubai" ? DUBAI_DRAFT_SHEET_URL : MANILA_DRAFT_SHEET_URL}
                target="_blank" rel="noopener noreferrer"
                className="flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-300 underline underline-offset-2 self-center ml-1">
                <ExternalLink className="h-3 w-3" />All sheets
              </a>
            </div>
          ) : autoExportBusy ? (
            /* Export still running — don't let user open stale tab */
            <div className="flex items-center gap-2 text-sm text-sky-300">
              <RefreshCw className="h-4 w-4 animate-spin" />
              Exporting to spreadsheet… per-branch links will appear when done.
            </div>
          ) : (
            <div className="space-y-2">
              {canOperate && (!approverName.trim() || !pin.trim()) && (
                <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-xs text-amber-300">
                  <span className="mt-0.5 shrink-0">⚠</span>
                  <span>
                    Fill in <strong>Approver name</strong> and <strong>PIN</strong> above before generating — this enables auto-export and creates a direct link to the {targetMonth} tab. Without it, the button below opens the spreadsheet to the last-viewed tab (which may be a previous month).
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => void openSyncedSheet()}
                disabled={sheetSyncBusy}
                className={`${PRIMARY_BUTTON} inline-flex items-center gap-2.5 text-sm shadow-xl shadow-violet-500/40 ring-2 ring-violet-300/50 hover:ring-violet-200/60 disabled:opacity-60`}
              >
                {sheetSyncBusy
                  ? <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
                  : <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />}
                {sheetSyncBusy
                  ? (sheetSyncProgress || "Checking which tabs are out of date…")
                  : city === "dubai" ? "Open Dubai draft spreadsheet" : "Open Manila draft spreadsheet"}
              </button>
              <p className="text-xs text-zinc-400">
                Brings each branch tab level with Manual Shift first — only tabs the schedule has changed under are rewritten.
                Published weeks show the published schedule; unpublished weeks show the draft.
              </p>
              {sheetSyncLinks.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {sheetSyncLinks.map((l) => (
                    <a key={`${l.month}-${l.branch_code}`} href={l.url} target="_blank" rel="noopener noreferrer"
                      className="rounded-md border border-violet-400/30 bg-violet-500/10 px-2 py-1 text-xs text-violet-200 no-underline hover:bg-violet-500/20">
                      {labelOf(city, l.branch_code)} · {l.month}
                    </a>
                  ))}
                </div>
              )}
              {sheetSyncErrors.length > 0 && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <div className="font-semibold">Not updated — these tabs may be out of date:</div>
                  {sheetSyncErrors.map((e) => <div key={e}>{e}</div>)}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mb-5 rounded-xl border border-sky-500/15 bg-sky-500/5 px-4 py-3">
          <div className="flex items-start gap-2">
            <Info className="h-4 w-4 text-sky-400 flex-shrink-0 mt-0.5" />
            <p className={T_BODY}>
              Forecast-based generation uses previous-month Bayzat shifts as the team pattern and hourly sales history as the demand
              signal. Branch members stay fixed, usual day-off patterns are preserved when possible, and shortages are handled with
              limited overtime first.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={prepareDraft}
            disabled={!canOperate || loading}
            className={`${PRIMARY_BUTTON} flex items-center gap-2 disabled:opacity-60`}
          >
            <Zap className="h-4 w-4" />
            Prepare Generate
          </button>
          <label className="flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              className="accent-amber-500 h-4 w-4 rounded"
              checked={confirmChecked}
              onChange={(e) => setConfirmChecked(e.target.checked)}
              disabled={!prepared}
            />
            <span className="text-sm text-zinc-300">I confirm generating a new monthly draft.</span>
          </label>
          <button
            type="button"
            onClick={confirmGenerate}
            disabled={!canOperate || loading || !prepared || !confirmChecked}
            className={`${SECONDARY_BUTTON} flex items-center gap-2 disabled:opacity-60`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {loading ? "Working..." : "Confirm Generate"}
          </button>
        </div>

        {prepared ? (
          <p className={`${T_CAPTION} mt-3`}>
            Prepared: All {city === "dubai" ? "Dubai" : "Manila"} stores • {prepared.target_month}
          </p>
        ) : null}
        {prepared ? (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className={T_LABEL}>Branches to generate</span>
            {prepared.branch_codes.map((bc) => {
              const has = versions.some((v) => v.branch_code === bc);
              return (
                <label key={bc} className="flex cursor-pointer select-none items-center gap-1.5 text-sm text-zinc-300">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded accent-violet-500"
                    checked={genBranches.includes(bc)}
                    onChange={(e) => setGenBranches((cur) => e.target.checked ? [...cur, bc] : cur.filter((x) => x !== bc))}
                  />
                  {labelOf(city as City, bc as BranchCode) || bc}
                  {has && <span className="text-[11px] text-amber-300/80">(has a draft)</span>}
                </label>
              );
            })}
            <p className={`${T_CAPTION} basis-full`}>
              A ticked branch that already has a draft gets a new one, and the changes approved into the old
              draft are not carried over. Untick the branches you want to keep.
            </p>
          </div>
        ) : null}

        {/* ── Staff Roster Check — editable, saved per month (app/draft_roster.py) ── */}
        {prepared && (
          <div className="mt-4 rounded-2xl border border-sky-500/20 bg-sky-500/5">
            <button
              type="button"
              className="flex w-full items-center justify-between px-5 py-3"
              onClick={() => setRosterOpen((p) => !p)}
            >
              <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-sky-300">
                <ClipboardList className="h-4 w-4" />
                Staff Roster Check
                <span className="text-xs font-normal text-sky-400/70">
                  {roster?.saved
                    ? `— saved${roster.saved_by ? ` by ${roster.saved_by}` : ""}${roster.saved_at ? ` · ${fmtDateTimeShort(roster.saved_at)}` : ""}`
                    : "— suggested from last month; edit and save"}
                  {rosterDirty ? " · unsaved changes" : ""}
                </span>
              </span>
              <span className="text-xs text-neutral-400">{rosterOpen ? "▲" : "▼"}</span>
            </button>

            {rosterOpen && (
              <div className="space-y-4 px-5 pb-5">
                <p className="text-xs text-neutral-400">
                  Who is in this month&apos;s draft, at which branch, in which order. The order is the row order in the
                  spreadsheet. Untick to leave someone out this month; Confirm Generate saves the roster first.
                  A <b>Last day</b> leaves the person out after that day: saving removes those days from this month&apos;s
                  draft (published days stay), and HR&apos;s separation records fill it in when they give one.
                  {city === "dubai" ? " In Dubai staff can still be placed at any branch they worked at last month; here the roster only leaves people out and sets the order." : ""}
                </p>
                {rosterLoading ? (
                  <p className="flex items-center gap-1.5 text-xs text-neutral-500">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Loading roster…
                  </p>
                ) : !roster ? (
                  <p className="text-xs text-red-300">{rosterError || "Could not load the roster."}</p>
                ) : (
                  prepared.branch_codes.map((bc) => {
                    const list = roster.branches[bc] || [];
                    const out = list.filter((s) => !s.included).length;
                    return (
                      <div key={bc}>
                        <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-neutral-400">
                          {labelOf(city as City, bc as BranchCode)} <span className="text-neutral-600">({list.length - out})</span>
                        </p>
                        {list.length === 0 && <p className="mb-2 text-xs text-neutral-500">Nobody yet — add staff below.</p>}
                        <div className="space-y-0.5">
                          {list.map((s, i) => (
                            <div key={s.staff_name}
                              className={`flex flex-wrap items-center gap-2 rounded px-2 py-1 text-sm ${s.included ? "text-zinc-200 hover:bg-white/5" : "text-red-400/70"}`}>
                              <input type="checkbox" checked={s.included} onChange={() => rosterToggle(bc, i)}
                                aria-label={`Include ${s.staff_name}`} className="h-3.5 w-3.5 shrink-0 rounded accent-sky-500" />
                              <span className={`min-w-0 flex-1 ${s.included ? "" : "line-through"}`}>
                                {s.staff_name}
                                {s.home_branch && s.home_branch !== bc && (
                                  <span className="ml-1.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">staff record: {s.home_branch}</span>
                                )}
                                {s.note && <span className="ml-1.5 text-[10px] text-neutral-500">{s.note}</span>}
                              </span>
                              <span className="shrink-0 text-xs text-neutral-500">{s.days ? `${s.days}d` : ""}</span>
                              <label className="flex shrink-0 items-center gap-1 text-[10px] text-neutral-500"
                                title="Last working day. Nothing after it is in the draft.">
                                Last day
                                <input type="date" value={s.last_day || ""} aria-label={`Last day for ${s.staff_name}`}
                                  onChange={(e) => rosterLastDay(bc, i, e.target.value)}
                                  className="rounded border border-white/10 bg-white/5 px-1 py-0.5 text-[11px] text-zinc-200 [color-scheme:dark]" />
                                {s.hr_last_day && s.hr_last_day === s.last_day && (
                                  <span className="text-amber-300/80">from HR</span>
                                )}
                              </label>
                              <button type="button" disabled={i === 0} onClick={() => rosterMove(bc, i, -1)}
                                aria-label={`Move ${s.staff_name} up`} className="px-1 text-xs text-neutral-400 hover:text-white disabled:opacity-30">↑</button>
                              <button type="button" disabled={i === list.length - 1} onClick={() => rosterMove(bc, i, 1)}
                                aria-label={`Move ${s.staff_name} down`} className="px-1 text-xs text-neutral-400 hover:text-white disabled:opacity-30">↓</button>
                              <div className="w-24 shrink-0">
                                <SelectDark
                                  value={bc}
                                  onChange={(v) => v && rosterChangeBranch(bc, i, v)}
                                  options={prepared.branch_codes}
                                  aria-label={`Branch for ${s.staff_name}`}
                                />
                              </div>
                              <button type="button" onClick={() => rosterRemove(bc, i)}
                                aria-label={`Remove ${s.staff_name}`} className="px-1 text-xs text-neutral-500 hover:text-red-300">✕</button>
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 max-w-xs">
                          <SelectDark
                            value=""
                            onChange={(name) => name && rosterAdd(bc, name)}
                            options={roster.available.map((a) => ({
                              value: a.staff_name,
                              label: a.home_branch ? `${a.staff_name} (${a.home_branch})` : a.staff_name,
                            }))}
                            placeholder="+ Add staff"
                            aria-label={`Add staff to ${bc}`}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
                {roster && (
                  <div className="flex flex-wrap items-center gap-3">
                    <button type="button" onClick={() => void saveRoster()} disabled={rosterSaving || !rosterDirty}
                      className={`${SECONDARY_BUTTON} disabled:opacity-50`}>
                      {rosterSaving ? "Saving…" : "Save roster"}
                    </button>
                    {rosterMessage && <span className="text-xs text-neutral-300">{rosterMessage}</span>}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {error ? <div className={`${BADGE_ERROR} mt-3 whitespace-pre-wrap px-4 py-2 text-sm`}>{error}</div> : null}
      </div>

      {/* Config Panels */}
      <div className="space-y-3">
        <ForecastSettingsPanel city={city} approverName={approverName} pin={pin} />
        <OperatingHoursPanel city={city} approverName={approverName} pin={pin} targetMonth={targetMonth} />
        <StaffingRulesPanel city={city} approverName={approverName} pin={pin} />
        <DemandEventsPanel city={city} approverName={approverName} pin={pin} targetMonth={targetMonth} />
        <ExclusionManagerPanel city={city} approverName={approverName} pin={pin} />
      </div>

      {generateResult ? (
        <div className={`${GLASS_CARD} p-6`}>
          <div className="mb-4 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <h2 className={T_SECTION}>Generate Result</h2>
          </div>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <div>
              <p className={T_LABEL}>Target Month</p>
              <p className="mt-1 text-sm text-zinc-200">{generateResult.target_month}</p>
            </div>
            <div>
              <p className={T_LABEL}>Branches Generated</p>
              <p className="mt-1 text-sm text-zinc-200">{fmtNum(generateResult.branches_generated)}</p>
            </div>
            <div>
              <p className={T_LABEL}>Rows Inserted</p>
              <p className="mt-1 text-sm text-zinc-200">{fmtNum(generateResult.total_rows_inserted)}</p>
            </div>
            <div>
              <p className={T_LABEL}>Overtime Hours</p>
              <p className={`mt-1 text-sm ${generateResult.total_overtime_hours > 0 ? "text-amber-400 font-semibold" : "text-zinc-200"}`}>{fmtNum(generateResult.total_overtime_hours)}</p>
            </div>
            <div>
              <p className={T_LABEL}>Unresolved Hours</p>
              <p className={`mt-1 text-sm ${generateResult.total_unresolved_hours > 0 ? "text-red-400 font-semibold" : "text-zinc-200"}`}>{fmtNum(generateResult.total_unresolved_hours)}</p>
            </div>
          </div>
          {generateResult.skipped_branches?.length ? (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <span className="font-semibold">Skipped (no previous data): </span>
                {generateResult.skipped_branches.map((s) => s.branch_code).join(", ")}
                <span className="ml-1 text-amber-400/70">— add staff manually via the draft editor.</span>
              </div>
            </div>
          ) : null}
          {generateResult.failed_branches.length ? (
            <div className={`${BADGE_WARNING} mt-4 px-4 py-2 text-sm`}>
              failed_branches: {generateResult.failed_branches.map((item) => item.branch_code).join(", ")}
            </div>
          ) : null}

          {/* Auto-export status banner */}
          {(autoExportBusy || autoExportRan) && (
            <div className={`mt-4 rounded-xl border px-4 py-3 ${aeBorderCls}`}>
              <div className="flex items-center gap-2 mb-1">
                {autoExportBusy && <RefreshCw className="h-3.5 w-3.5 text-sky-400 animate-spin" />}
                {!autoExportBusy && aeAllFailed && <XCircle className="h-3.5 w-3.5 text-red-400" />}
                {!autoExportBusy && aePartialFail && <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />}
                {!autoExportBusy && !aeAllFailed && !aePartialFail && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                <span className={`text-xs font-semibold ${aeLabelCls}`}>{aeLabelText}</span>
              </div>
              {!autoExportBusy && aeHasSuccess && (
                <div className="flex flex-wrap gap-3 mt-2">
                  {Object.entries(autoExportResults).map(([bc, url]) =>
                    url ? (
                      <a key={bc} href={url} target="_blank" rel="noopener noreferrer"
                        className="flex items-center gap-1 text-xs text-emerald-400 underline underline-offset-2 hover:text-emerald-300">
                        <ExternalLink className="h-3 w-3" />
                        {labelOf(city, bc)}
                      </a>
                    ) : null
                  )}
                </div>
              )}
              {!autoExportBusy && aeHasError && (
                <div className="mt-2 space-y-1">
                  {Object.entries(autoExportErrors).map(([bc, msg]) => (
                    <div key={bc} className="text-xs text-red-300">
                      <span className="font-semibold">{labelOf(city, bc)}:</span> {msg}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
            {generateResult.versions.map((item) => {
              const coverage = typeof item.summary?.demand_coverage_ratio === "number" ? item.summary.demand_coverage_ratio : null;
              const avgRel = typeof item.summary?.avg_branch_reliability === "number" ? item.summary.avg_branch_reliability : null;
              const ot = item.summary?.total_overtime_hours ?? 0;
              const unres = item.summary?.total_unresolved_hours ?? 0;
              const relRows = item.reliability_summary || [];
              const atRisk = relRows.filter((r) => r.reliability_score < 0.82);
              const isOpen = openReliabilityBranch === item.branch_code;
              return (
                <div key={item.branch_code} className={`${GLASS_CARD} p-4`}>
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-sm font-semibold text-neutral-100">{item.branch_name}</div>
                    <div className="flex gap-2 flex-wrap justify-end">
                      {coverage !== null && (
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${coverage >= 0.9 ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400" : coverage >= 0.75 ? "bg-amber-500/15 border-amber-500/30 text-amber-400" : "bg-red-500/15 border-red-500/30 text-red-400"}`}>
                          Coverage {(coverage * 100).toFixed(0)}%
                        </span>
                      )}
                      {avgRel !== null && (
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${avgRel >= 0.9 ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400" : avgRel >= 0.82 ? "bg-amber-500/15 border-amber-500/30 text-amber-400" : "bg-red-500/15 border-red-500/30 text-red-400"}`}>
                          Reliability {(avgRel * 100).toFixed(0)}%
                        </span>
                      )}
                    </div>
                  </div>
                  {coverage !== null && (
                    <div className="mb-3">
                      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div className={`h-full rounded-full transition-all ${coverage >= 0.9 ? "bg-emerald-500" : coverage >= 0.75 ? "bg-amber-500" : "bg-red-500"}`} style={{ width: `${Math.min(100, coverage * 100)}%` }} />
                      </div>
                    </div>
                  )}
                  <div className="space-y-1 text-xs text-neutral-400">
                    <div>rows: <span className="text-neutral-200">{fmtNum(item.rows_inserted)}</span> &nbsp;·&nbsp; days: <span className="text-neutral-200">{fmtNum(item.days_generated)}</span></div>
                    {ot > 0 && <div className="text-amber-400">⚠ Overtime: {fmtNum(ot)}h</div>}
                    {unres > 0 && <div className="text-red-400">⚠ Unresolved: {fmtNum(unres)}h</div>}
                    {item.summary?.reliability_buffer_hours != null && item.summary.reliability_buffer_hours > 0 && (
                      <div className="text-sky-400">↑ Reliability buffer: +{item.summary.reliability_buffer_hours}h</div>
                    )}
                    {((item.summary?.fulltime_enforcement_days_added ?? 0) > 0 || (item.summary?.fulltime_enforcement_days_removed ?? 0) > 0) && (
                      <div className="text-violet-400 flex items-center gap-1">
                        <ShieldCheck className="h-3 w-3" />
                        6-day rule:
                        {(item.summary?.fulltime_enforcement_days_added ?? 0) > 0 && (
                          <span className="text-emerald-400 ml-1">+{item.summary!.fulltime_enforcement_days_added} added</span>
                        )}
                        {(item.summary?.fulltime_enforcement_days_removed ?? 0) > 0 && (
                          <span className="text-amber-400 ml-1">−{item.summary!.fulltime_enforcement_days_removed} removed</span>
                        )}
                      </div>
                    )}
                    {(item.summary?.ramadan_shifts_adjusted ?? 0) > 0 && (
                      <div className="text-orange-400 flex items-center gap-1">
                        🌙 Ramadan 6h cap: {item.summary!.ramadan_shifts_adjusted} shifts adjusted
                      </div>
                    )}
                    {((item.summary?.opening_crew_shifts_added ?? 0) > 0 || (item.summary?.opening_crew_target ?? 0) > 0) && (
                      <div className="text-teal-400 flex items-center gap-1">
                        🍱 Opening crew: {item.summary?.opening_crew_shifts_added ?? 0} opener shifts added (target {item.summary?.opening_crew_target ?? 1}/day)
                      </div>
                    )}
                  </div>
                  {relRows.length > 0 && (
                    <div className="mt-3 border-t border-white/8 pt-3">
                      <button
                        type="button"
                        onClick={() => setOpenReliabilityBranch(isOpen ? null : item.branch_code)}
                        className="flex w-full items-center justify-between text-xs font-semibold text-zinc-400 hover:text-zinc-200 transition-colors"
                      >
                        <span className="flex items-center gap-1.5">
                          <AlertTriangle className="h-3 w-3 text-amber-400" />
                          Staff Reliability Flags
                          {atRisk.length > 0 && <span className="ml-1 rounded-full bg-red-500/20 px-1.5 py-0.5 text-red-400 text-[10px]">{atRisk.length} at risk</span>}
                        </span>
                        {isOpen ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                      {isOpen && (
                        <div className="mt-2 space-y-1.5">
                          {relRows.map((r) => {
                            const sc = r.reliability_score;
                            const scColor = sc >= 0.9 ? "text-emerald-400" : sc >= 0.82 ? "text-amber-400" : "text-red-400";
                            const label = sc >= 0.9 ? "Good" : sc >= 0.82 ? "Caution" : "At Risk";
                            return (
                              <div key={r.staff_name} className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2">
                                <div>
                                  <div className="text-xs font-medium text-zinc-200">{r.staff_name}</div>
                                  <div className="text-[10px] text-zinc-500 mt-0.5">{r.absence_days}d absent · {r.late_days}d late · {r.shift_days}s shifts</div>
                                </div>
                                <div className="text-right">
                                  <div className={`text-xs font-bold ${scColor}`}>{(sc * 100).toFixed(0)}%</div>
                                  <div className={`text-[10px] ${scColor}`}>{label}</div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* ① Staff Master Panel */}
          <div className="mt-5">
            <ShiftMasterPanel
              masterData={shiftMaster}
              targetMonth={generateResult.target_month}
              onLoaded={(data) => {
                setShiftMaster(data);
              }}
              onCleared={() => {
                setShiftMaster(null);
                setViolations([]);
              }}
            />
          </div>

          {/* ② Violation Panel */}
          {violations.length > 0 && (
            <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/5 p-4">
              <div className="flex items-center gap-2 mb-3">
                <AlertTriangle className="h-4 w-4 text-red-400" />
                <span className={T_SECTION}>Rule Violations Detected ({violations.length})</span>
              </div>
              <div className="space-y-2">
                {violations.map((v, i) => (
                  <div
                    key={i}
                    className={`flex items-start gap-2 rounded-xl border px-3 py-2 ${
                      v.severity === "CRITICAL"
                        ? "border-red-500/20 bg-red-950/20"
                        : v.severity === "HIGH"
                          ? "border-amber-500/20 bg-amber-950/10"
                          : "border-zinc-500/20 bg-zinc-950/10"
                    }`}
                  >
                    <span className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded ${
                      v.severity === "CRITICAL"
                        ? "bg-red-500/20 text-red-400"
                        : v.severity === "HIGH"
                          ? "bg-amber-500/20 text-amber-400"
                          : "bg-zinc-500/20 text-zinc-400"
                    }`}>
                      {v.ruleId}
                    </span>
                    <div className="flex-1 min-w-0">
                      <span className="text-xs text-zinc-300">{v.message}</span>
                      <span className="ml-2 text-[10px] text-zinc-600">{v.date}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* AI Analysis Button */}
          <div className="mt-5 flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={runAiAnalysis}
              disabled={aiBusy}
              className={`${PRIMARY_BUTTON} flex items-center gap-2 text-sm disabled:opacity-60`}
            >
              {aiBusy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {aiBusy ? "Analyzing…" : "AI Schedule Analysis"}
            </button>
            {shiftMaster && (
              <span className="text-[10px] text-emerald-500 flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3" /> Staff rules context will be included in AI analysis
              </span>
            )}
            {aiError && <span className="text-xs text-red-400">{aiError}</span>}
          </div>

          {/* AI Analysis Result */}
          {aiAnalysis && (
            <div ref={aiRef} className="mt-4 rounded-2xl border border-violet-500/20 bg-violet-500/5 p-5">
              <div className="flex items-center gap-2 mb-4">
                <Bot className="h-4 w-4 text-violet-400" />
                <span className={T_SECTION}>AI Schedule Analysis</span>
                <span className={`ml-2 text-xs font-bold px-2 py-0.5 rounded-full ${
                  aiAnalysis.overall_rating === "GOOD" ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30" :
                  aiAnalysis.overall_rating === "FAIR" ? "bg-amber-500/15 text-amber-400 border border-amber-500/30" :
                  "bg-red-500/15 text-red-400 border border-red-500/30"
                }`}>
                  {aiAnalysis.overall_rating === "GOOD" ? "🟢" : aiAnalysis.overall_rating === "FAIR" ? "🟡" : "🔴"} {aiAnalysis.overall_rating}
                </span>
              </div>
              <p className="text-sm text-zinc-300 mb-4">{aiAnalysis.overall_comment}</p>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {aiAnalysis.key_risks.length > 0 && (
                  <div>
                    <p className={`${T_LABEL} mb-2`}>⚠ Key Risks</p>
                    <ul className="space-y-1.5">
                      {aiAnalysis.key_risks.map((r, i) => (
                        <li key={i} className="text-xs text-zinc-400 flex gap-2"><span className="text-red-400 mt-0.5">•</span>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {aiAnalysis.recommendations.length > 0 && (
                  <div>
                    <p className={`${T_LABEL} mb-2`}>✓ Recommendations</p>
                    <ul className="space-y-1.5">
                      {aiAnalysis.recommendations.map((r, i) => (
                        <li key={i} className="text-xs text-zinc-400 flex gap-2"><span className="text-emerald-400 mt-0.5">•</span>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              {Object.keys(aiAnalysis.branch_notes).length > 0 && (
                <div className="mt-4 border-t border-white/8 pt-4">
                  <p className={`${T_LABEL} mb-2`}>Branch Notes</p>
                  <div className="space-y-1.5">
                    {Object.entries(aiAnalysis.branch_notes).map(([branch, note]) => (
                      <div key={branch} className="text-xs text-zinc-400"><span className="text-zinc-200 font-medium">{branch}:</span> {note}</div>
                    ))}
                  </div>
                </div>
              )}
              {/* ── Recommended Actions ── */}
              {(aiAnalysis.recommended_actions || []).length > 0 && (
                <div className="mt-5 border-t border-violet-400/20 pt-5">
                  <div className="flex items-center gap-2 mb-3">
                    <Zap className="h-4 w-4 text-amber-400" />
                    <span className={T_SECTION}>Recommended Actions</span>
                    <span className="text-xs text-zinc-500 ml-1">— select and apply to regenerate with these settings</span>
                  </div>
                  <div className="space-y-2">
                    {(aiAnalysis.recommended_actions || []).map((action) => {
                      const checked = selectedActions.has(action.id);
                      const isRule = action.type === "staffing_rule";
                      const typeLabel = isRule
                        ? `+${(action as any).adjustment > 0 ? "+" : ""}${(action as any).adjustment} staff · ${(action as any).condition_type}`
                        : `${(action as any).setting_key} → ${(action as any).setting_value}`;
                      const typeColor = isRule ? "text-sky-400 bg-sky-500/10 border-sky-500/20" : "text-amber-400 bg-amber-500/10 border-amber-500/20";
                      return (
                        <label
                          key={action.id}
                          className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${checked ? "border-violet-500/40 bg-violet-500/10" : "border-white/8 bg-white/3 hover:bg-white/5"}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSelectedActions((prev) => {
                                const next = new Set(prev);
                                if (next.has(action.id)) next.delete(action.id);
                                else next.add(action.id);
                                return next;
                              })
                            }
                            className="mt-0.5 h-4 w-4 rounded accent-violet-500 shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-medium text-zinc-100">{action.label}</span>
                              <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${typeColor}`}>{typeLabel}</span>
                            </div>
                            <p className="text-xs text-zinc-400 mt-0.5">{action.rationale}</p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                  <div className="mt-4 flex items-center gap-3 flex-wrap">
                    <button
                      type="button"
                      disabled={selectedActions.size === 0 || applyingActions}
                      onClick={applyAndRegenerate}
                      className={`${PRIMARY_BUTTON} flex items-center gap-2 text-sm disabled:opacity-50`}
                    >
                      {applyingActions
                        ? <><RefreshCw className="h-4 w-4 animate-spin" /> Applying & Regenerating…</>
                        : <><Wand2 className="h-4 w-4" /> Apply Selected & Regenerate</>
                      }
                    </button>
                    <span className="text-xs text-zinc-500">
                      {selectedActions.size} of {(aiAnalysis.recommended_actions || []).length} selected
                    </span>
                    {applyActionsError && <span className="text-xs text-red-400">{applyActionsError}</span>}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : null}

      {canOperate ? (
        <div className={`${GLASS_CARD} p-6`}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <ClipboardList className="h-4 w-4 text-sky-400" />
              <h2 className={T_SECTION}>Pending Sheet Proposals</h2>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadPendingProposals}
                disabled={pendingBusy}
                className={`${SECONDARY_BUTTON} flex items-center gap-2 text-sm disabled:opacity-60`}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh Pending
              </button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-x-6 gap-y-1 mb-5">
            {(["Prepare & Confirm Generate → spreadsheet is created with MAIN tabs", "Branch managers fill in shift changes in their MAIN tab", "Select month & branch, then click \"Sync Proposals From Sheet\" — auto-reads the correct MAIN tab", "Review the imported rows, select them, then Approve or Reject"] as const).map((text, i) => (
              <div key={i} className="flex items-start gap-1.5 text-xs text-zinc-400">
                <span className="text-sky-500 font-semibold shrink-0">{["①","②","③","④"][i]}</span>
                <span>{text}</span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
            <div>
              <label className={`${T_LABEL} block mb-1.5`}>Month</label>
              <input type="month" className={INPUT_CLASS} value={applyMonth} onChange={(e) => setApplyMonth(e.target.value)} />
            </div>
            <div>
              <label className={`${T_LABEL} block mb-1.5`}>Branch</label>
              <SelectDark
                className={SELECT_CLASS}
                value={syncBranchCode}
                onChange={setSyncBranchCode}
                options={[
                  { value: "", label: "All branches" },
                  ...(BRANCHES[city as City] ?? []).map((b) => ({ value: b.code, label: b.name })),
                ]}
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={syncFromSheet}
                disabled={pendingBusy || !syncBranchCode}
                className={`${PRIMARY_BUTTON} w-full flex items-center justify-center gap-2 text-sm disabled:opacity-40`}
              >
                <ArrowDownToLine className="h-4 w-4" />
                Sync Proposals From Sheet
              </button>
            </div>
          </div>

          <hr className="border-white/5 mb-4" />

          <div className="flex flex-wrap items-center gap-3 mb-3">
            <button
              type="button"
              onClick={() => runBulkDecision("APPROVE")}
              disabled={pendingBusy || selectedProposalIds.length === 0}
              className={`${PRIMARY_BUTTON} flex items-center gap-2 text-sm bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/30 from-transparent to-transparent shadow-none disabled:opacity-60`}
            >
              <CheckCircle2 className="h-4 w-4" />
              Approve Selected
            </button>
            <button
              type="button"
              onClick={() => runBulkDecision("REJECT")}
              disabled={pendingBusy || selectedProposalIds.length === 0}
              className={`${DANGER_BUTTON} flex items-center gap-2 text-sm disabled:opacity-60`}
            >
              <XCircle className="h-4 w-4" />
              Reject Selected
            </button>
            <span className={T_CAPTION}>
              selected: {fmtNum(selectedProposalIds.length)} / {fmtNum(pendingVisibleRows.length)}
            </span>
          </div>
          <div className="mb-4">
            <input
              className={`${INPUT_CLASS} max-w-sm`}
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder="Note for this decision (optional)"
            />
          </div>

          {pendingMessage ? <div className={`${BADGE_WARNING} mb-4 px-4 py-2 text-sm`}>{pendingMessage}</div> : null}

          {syncStats && (
            <div className="mb-3 flex flex-wrap gap-4 text-xs text-zinc-400">
              <span>Rows scanned: <span className="text-zinc-200">{syncStats.rows_scanned}</span></span>
              <span>Changed rows detected: <span className="text-zinc-200">{syncStats.changed_rows}</span></span>
              <span>Imported: <span className="text-emerald-400 font-semibold">{syncStats.parsed_proposals}</span></span>
              {syncSkipped.length > 0 && (
                <span>Skipped: <span className="text-amber-400 font-semibold">{syncSkipped.length}</span></span>
              )}
            </div>
          )}

          {syncSkipped.length > 0 && (
            <div className="mb-4 rounded-lg border border-amber-500/25 bg-amber-500/5 overflow-hidden">
              <button
                type="button"
                className="w-full flex items-center justify-between px-4 py-2.5 text-left"
                onClick={() => setSyncSkippedOpen((v) => !v)}
              >
                <span className="text-xs font-semibold text-amber-400">
                  ⚠️ {syncSkipped.length} rows skipped — click to {syncSkippedOpen ? "hide" : "view"} details
                </span>
                <span className="text-zinc-500 text-xs">{syncSkippedOpen ? "▲" : "▼"}</span>
              </button>
              {syncSkippedOpen && (
                <div className="px-4 pb-3 max-h-60 overflow-y-auto space-y-1">
                  {syncSkipped.map((w, i) => (
                    <div key={i} className="text-xs text-amber-300/80 py-0.5 border-b border-white/5 last:border-0">
                      {w}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-white/8 overflow-hidden">
            <table className="w-full">
              <thead className="bg-white/3">
                <tr>
                  <th className="px-4 py-3">
                    <input
                      type="checkbox"
                      className="accent-amber-500 h-4 w-4"
                      checked={pendingVisibleRows.length > 0 && pendingVisibleRows.every((r) => selectedProposalIds.includes(r.id))}
                      onChange={(e) => toggleSelectAllVisible(e.target.checked)}
                    />
                  </th>
                  {["Date", "Branch", "Before", "After", "Swap", "Note", "By"].map((col) => (
                    <th key={col} className={`${TABLE_HEADER} px-4 py-3 text-left`}>
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!pendingVisibleRows.length ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <InboxIcon className="h-8 w-8 text-zinc-700" />
                        <p className={T_CAPTION}>{pendingBusy ? "Loading..." : "No pending proposals."}</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  pendingVisibleRows.map((r, index) => (
                    <motion.tr
                      key={r.id}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{ duration: 0.25, delay: index * 0.03 }}
                      className={TABLE_ROW}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          className="accent-amber-500 h-4 w-4"
                          checked={selectedProposalIds.includes(r.id)}
                          onChange={(e) => toggleSelectProposal(r.id, e.target.checked)}
                        />
                      </td>
                      <td className={`${TABLE_CELL} px-4`}>{r.work_date}</td>
                      <td className={`${TABLE_CELL} px-4`}>
                        <span className={BADGE_INFO}>{labelOf(city, r.branch_code as BranchCode) || r.branch_code}</span>
                        {r.proposed_branch_code && r.proposed_branch_code !== r.branch_code ? (
                          <span className={`${BADGE_WARNING} ml-1`}>
                            → {labelOf(city, r.proposed_branch_code as BranchCode) || r.proposed_branch_code}
                          </span>
                        ) : null}
                      </td>
                      <td className={`${TABLE_CELL} px-4 text-zinc-500 line-through text-xs`}>
                        {r.staff_name} {rangeText(Number(r.start_hour || 0), Number(r.end_hour || 0))}
                      </td>
                      <td
                        className={`${TABLE_CELL} px-4 text-xs font-medium ${
                          r.staff_name !== (r.proposed_staff_name || r.staff_name) ||
                          Number(r.start_hour || 0) !== Number(r.proposed_start_hour ?? r.start_hour ?? 0) ||
                          Number(r.end_hour || 0) !== Number(r.proposed_end_hour ?? r.end_hour ?? 0)
                            ? "text-emerald-400"
                            : "text-zinc-300"
                        }`}
                      >
                        {(r.proposed_staff_name || r.staff_name) + " "}
                        {rangeText(Number(r.proposed_start_hour ?? r.start_hour ?? 0), Number(r.proposed_end_hour ?? r.end_hour ?? 0))}
                      </td>
                      <td className={`${TABLE_CELL} px-4`}>
                        {r.swap_with_staff ? <span className={BADGE_WARNING}>{r.swap_with_staff}</span> : <span className="text-zinc-600">-</span>}
                      </td>
                      <td className={`${TABLE_CELL} px-4 text-zinc-500 text-xs`}>{r.note || "-"}</td>
                      <td className={`${TABLE_CELL} px-4 text-zinc-500 text-xs`}>
                        <div>{r.proposed_by || "-"}</div>
                        <div className="text-[10px] text-zinc-600">
                          {(r.source_tab || "-")}#{r.source_row_number || 0}
                        </div>
                      </td>
                    </motion.tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {versions.length ? (
        <div className={`${GLASS_CARD} p-6`}>
          <div className="mb-4 flex items-center gap-2">
            <Send className="h-4 w-4 text-emerald-400" />
            <h2 className={T_SECTION}>Apply Draft To Published</h2>
          </div>
          <p className={T_CAPTION}>
            Select a month to publish. All weeks included in that month are applied for all generated branches in the selected city.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={`${T_LABEL} mb-1.5 block`}>Month to Publish</label>
              <input type="month" className={INPUT_CLASS} value={applyMonth} onChange={(e) => setApplyMonth(e.target.value)} />
              {monthRangeLabel(applyMonth) ? <div className={`${T_CAPTION} mt-2`}>Export range: {monthRangeLabel(applyMonth)}</div> : null}
              {applyWeekStarts.length ? <div className={`${T_CAPTION} mt-2`}>Weeks included: {applyWeekStarts.join(", ")}</div> : null}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={prepareApply}
              disabled={loading || !canOperate || !approverName.trim() || !pin.trim() || !applyMonth || !applyWeekStarts.length}
              className={`${PRIMARY_BUTTON} disabled:opacity-60`}
            >
              Prepare Apply
            </button>
            <button
              type="button"
              onClick={() => confirmApply()}
              disabled={loading}
              className={`${SECONDARY_BUTTON} disabled:opacity-60`}
            >
              Confirm Apply
            </button>
          </div>

          {/* Refused: this draft rosters somebody on a day already approved off,
              or at hours they already work at another branch. */}
          {applyDayOffBlock && (
            <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3">
              <div className="mb-2 text-sm font-semibold text-rose-300">
                {applyDayOffBlock.kind === "day_off" ? (
                  <>Not applied — {applyDayOffBlock.branch_name} {applyDayOffBlock.week_start} already
                  given off ({countDayOffConflicts(applyDayOffBlock.conflicts)})</>
                ) : (
                  <>Not applied — {applyDayOffBlock.branch_name} {applyDayOffBlock.week_start} rosters{" "}
                  {applyDayOffBlock.overlaps.length} shift{applyDayOffBlock.overlaps.length === 1 ? "" : "s"} at
                  hours already published at another branch</>
                )}
              </div>
              <div className="max-h-40 overflow-y-auto">
                {applyDayOffBlock.kind === "day_off"
                  ? applyDayOffBlock.conflicts.map((c, i) => (
                      <p key={`ado${i}`} className="text-xs text-rose-200/90">{describeDayOffConflict(c)}</p>
                    ))
                  : applyDayOffBlock.overlaps.map((o, i) => (
                      <p key={`axb${i}`} className="text-xs text-rose-200/90">{describeCrossBranchOverlap(o)}</p>
                    ))}
              </div>
              <p className="mt-2 text-xs text-rose-300/70">
                {applyDayOffBlock.applied_before > 0
                  ? `${applyDayOffBlock.applied_before} earlier week${applyDayOffBlock.applied_before === 1 ? " was" : "s were"} applied before this one stopped. `
                  : "Nothing has been applied. "}
                {applyDayOffBlock.kind === "day_off"
                  ? "Set those days to Day Off in the draft and Confirm Apply again."
                  : "Take them out of this draft, or remove the shift at the other branch in Manual Shift, and Confirm Apply again."}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setApplyDayOffBlock(null)}
                  className="rounded-lg border border-rose-400/40 bg-white/5 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-white/10"
                >
                  Let me fix the draft
                </button>
                <button
                  type="button"
                  onClick={() => confirmApply(applyDayOffBlock.kind)}
                  disabled={loading}
                  className="rounded-lg border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 text-xs text-rose-100 transition hover:bg-rose-500/30 disabled:opacity-50"
                >
                  {loading
                    ? "Applying…"
                    : applyDayOffBlock.kind === "day_off"
                      ? "Apply anyway — the day off no longer stands"
                      : "Apply anyway — they are expected at both"}
                </button>
              </div>
            </div>
          )}

          {applyPrepared?.ok ? (
            <div className={`${GLASS_CARD} mt-4 p-4`}>
              <div className="space-y-1 text-xs text-neutral-400">
                <div>jobs_ready: <span className="text-neutral-200">{fmtNum(applyPrepared.items.length)}</span></div>
                <div>preview: {fmtNum(applyPrepared.total_rows_count)} rows / {fmtNum(applyPrepared.total_staff_count)} staff</div>
              </div>
              {(() => {
                // Weeks that run into the neighbouring month: say which days are
                // applied, once per week rather than once per branch.
                const seen = new Map<string, string>();
                for (const i of applyPrepared.items) {
                  if (i.apply_window && !seen.has(i.week_start)) seen.set(i.week_start, i.apply_window.message);
                }
                if (!seen.size) return null;
                return (
                  <div className="mt-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200">
                    {[...seen.entries()].map(([w, m]) => <div key={w}>Week of {w}: {m}</div>)}
                  </div>
                );
              })()}
              {applyPrepared.items.some(i => (i.cross_branch_overlaps?.length ?? 0) > 0) && (
                <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3">
                  <div className="mb-2 text-sm font-semibold text-rose-300">
                    Already published at another branch —{" "}
                    {applyPrepared.items.reduce((n, i) => n + (i.cross_branch_overlaps?.length ?? 0), 0)} shift(s)
                  </div>
                  <p className="mb-2 text-xs text-rose-200/70">
                    Confirm Apply will stop at these weeks and ask, one week at a time.
                  </p>
                  <div className="max-h-40 space-y-1 overflow-y-auto">
                    {applyPrepared.items.filter(i => (i.cross_branch_overlaps?.length ?? 0) > 0).map(i => (
                      <div key={`pxb-${i.branch_code}-${i.week_start}`} className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2">
                        <div className="text-xs font-semibold text-rose-200">
                          {i.branch_name} <span className="ml-2 font-normal text-rose-400/60">{i.week_start}</span>
                        </div>
                        {(i.cross_branch_overlaps || []).map((o, k) => (
                          <p key={`pxbo${k}`} className="mt-1 text-[11px] text-rose-200/70">{describeCrossBranchOverlap(o)}</p>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {applyPrepared.items.some(i => (i.day_off_conflicts?.length ?? 0) > 0) && (
                <div className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3">
                  <div className="mb-2 text-sm font-semibold text-rose-300">
                    Already given off —{" "}
                    {countDayOffConflicts(applyPrepared.items.flatMap(i => i.day_off_conflicts || []))}
                  </div>
                  <p className="mb-2 text-xs text-rose-200/70">
                    Confirm Apply will refuse these weeks. Set the days to Day Off in the draft first.
                  </p>
                  <div className="max-h-40 space-y-1 overflow-y-auto">
                    {applyPrepared.items.filter(i => (i.day_off_conflicts?.length ?? 0) > 0).map(i => (
                      <div key={`pdo-${i.branch_code}-${i.week_start}`} className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2">
                        <div className="text-xs font-semibold text-rose-200">
                          {i.branch_name} <span className="ml-2 font-normal text-rose-400/60">{i.week_start}</span>
                        </div>
                        {(i.day_off_conflicts || []).map((c, k) => (
                          <p key={`pdoc${k}`} className="mt-1 text-[11px] text-rose-200/70">{describeDayOffConflict(c)}</p>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {applyPrepared.items.some(i => i.conflict) && (
                <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                  <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-amber-300">
                    Manual corrections made after this draft
                  </div>
                  <p className="mb-3 text-xs text-amber-200/70">
                    These weeks have published shifts that were corrected <strong>after</strong> this draft was generated.
                    Confirm Apply keeps those corrections and publishes the rest of the draft. Each week&apos;s result
                    lists the shifts it kept. To use the draft&apos;s version of a kept shift, edit that cell in the
                    draft and apply again.
                  </p>
                  <div className="space-y-2">
                    {applyPrepared.items.filter(i => i.conflict).map(i => (
                      <div key={`${i.branch_code}-${i.week_start}`} className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs">
                        <span className="font-semibold text-amber-200">{i.branch_name}</span>
                        <span className="ml-2 text-amber-400/60">{i.week_start}</span>
                        {(i.conflict?.kept_cells || []).map((line, k) => (
                          <div key={`kc${k}`} className="mt-1 text-amber-200/70">{line}</div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {applyResult?.ok ? (
            <div className={`${GLASS_CARD} mt-4 p-4`}>
              <div className="text-sm font-semibold">Apply result</div>
              <div className="mt-2 space-y-1 text-xs text-neutral-400">
                <div>jobs_applied: <span className="text-neutral-200">{fmtNum(applyResult.items.length)}</span></div>
                <div>rows_copied: <span className="text-neutral-200">{fmtNum(applyResult.total_rows_copied)}</span></div>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {applyResult.items.map((item) => (
                  <div key={`${item.branch_code}-${item.week_start}`} className={`${GLASS_CARD} p-4`}>
                    <div className="text-sm font-semibold text-neutral-100">{item.branch_name}</div>
                    <div className="mt-2 space-y-1 text-xs text-neutral-400">
                      <div>week_start: <span className="text-neutral-200">{item.week_start}</span></div>
                      <div>published_version_id: <span className="text-neutral-200">{item.published_version_id || "-"}</span></div>
                      <div>rows_copied: <span className="text-neutral-200">{String(item.rows_copied ?? "-")}</span></div>
                      {item.warning ? <div className={BADGE_WARNING}>{item.warning}</div> : null}
                      {item.export?.main_url ? (
                        <div>
                          Main: <a className="underline hover:text-white" href={item.export.main_url} target="_blank" rel="noreferrer">open</a>
                        </div>
                      ) : null}
                      {item.export?.headcount_url ? (
                        <div>
                          Headcount: <a className="underline hover:text-white" href={item.export.headcount_url} target="_blank" rel="noreferrer">open</a>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {versions.length ? (
        <div className={`${GLASS_CARD} p-6`}>
          <div className="mb-4 flex items-center gap-2">
            <PencilLine className="h-4 w-4 text-sky-400" />
            <h2 className={T_SECTION}>Branch Edit</h2>
          </div>
          <div className={T_CAPTION}>
            branch: <span className="text-neutral-200">{version?.branch_name || "-"}</span> • version_id:{" "}
            <span className="text-neutral-200">{version?.version_id || "-"}</span> • rows:{" "}
            <span className="text-neutral-200">{fmtNum(rows.length)}</span> • staff:{" "}
            <span className="text-neutral-200">{fmtNum(uniqueStaffCount(rows))}</span>
          </div>

          <div className={`${TAB_CONTAINER} mt-4`}>
            {versions.map((item) => (
              <button
                key={item.branch_code}
                type="button"
                onClick={() => setActiveBranchCode(item.branch_code)}
                className={activeBranchCode === item.branch_code ? TAB_ACTIVE : TAB_INACTIVE}
              >
                {item.branch_name}
              </button>
            ))}
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
            <div>
              <div className={`${T_LABEL} mb-1.5`}>Date</div>
              <input
                className={INPUT_CLASS}
                value={newWorkDate}
                onChange={(e) => setNewWorkDate(e.target.value)}
                placeholder="YYYY-MM-DD"
              />
              <div className="mt-2 flex flex-wrap gap-2">
                {targetMonthDates.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setNewWorkDate(d)}
                    className={newWorkDate === d ? TAB_ACTIVE : TAB_INACTIVE}
                  >
                    {d.slice(5)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className={`${T_LABEL} mb-1.5`}>Staff</div>
              <input className={INPUT_CLASS} value={newStaffName} onChange={(e) => setNewStaffName(e.target.value)} placeholder="Staff name" />
            </div>

            <div>
              <div className={`${T_LABEL} mb-1.5`}>Role</div>
              <input className={INPUT_CLASS} value={newRole} onChange={(e) => setNewRole(e.target.value)} placeholder="Role" />
            </div>

            <div>
              <div className={`${T_LABEL} mb-1.5`}>Start</div>
              <input type="number" className={INPUT_CLASS} value={newStartHour} onChange={(e) => setNewStartHour(e.target.value)} />
            </div>

            <div>
              <div className={`${T_LABEL} mb-1.5`}>End</div>
              <input type="number" className={INPUT_CLASS} value={newEndHour} onChange={(e) => setNewEndHour(e.target.value)} />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={saveRow}
              disabled={loading || !version?.version_id || !norm(newWorkDate) || !norm(newStaffName)}
              className={`${PRIMARY_BUTTON} disabled:opacity-60`}
            >
              {editingRow ? "Save Update" : "Add Row"}
            </button>

            {editingRow ? (
              <button type="button" onClick={cancelEdit} disabled={loading} className={`${SECONDARY_BUTTON} disabled:opacity-60`}>
                Cancel Edit
              </button>
            ) : null}
          </div>

          <div className="mt-5 space-y-4">
            {!grouped.length ? <div className="text-sm text-neutral-500">No draft rows.</div> : null}

            {grouped.map(([day, dayRows]) => (
              <div key={day} className={`${GLASS_CARD} p-4`}>
                <div className="mb-3 text-sm font-semibold">{day}</div>

                <div className="space-y-2">
                  {dayRows.map((r, idx) => {
                    const isEditing = editingRow?.id === r.id;

                    return (
                      <div key={`${r.id}-${idx}`} className={`${GLASS_CARD} p-3`}>
                        {!isEditing ? (
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-1">
                              <div className="text-sm font-medium">{r.staff_name}</div>
                              <div className="text-xs text-neutral-400">
                                {r.role || "-"} • {rangeText(r.start_hour, r.end_hour)}
                                {r.source ? ` • ${r.source}` : ""}
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              <button type="button" onClick={() => startEditRow(r)} disabled={loading} className={`${SMALL_BUTTON} disabled:opacity-60`}>
                                Edit
                              </button>

                              <button type="button" onClick={() => deleteRow(r)} disabled={loading} className={`${DANGER_BUTTON} px-3 py-1 text-xs disabled:opacity-60`}>
                                Delete
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <div className="text-sm font-semibold text-amber-200">Editing</div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
                              <input className={INPUT_CLASS} value={newStaffName} onChange={(e) => setNewStaffName(e.target.value)} placeholder="Staff name" />
                              <input className={INPUT_CLASS} value={newRole} onChange={(e) => setNewRole(e.target.value)} placeholder="Role" />
                              <input type="number" className={INPUT_CLASS} value={newStartHour} onChange={(e) => setNewStartHour(e.target.value)} />
                              <input type="number" className={INPUT_CLASS} value={newEndHour} onChange={(e) => setNewEndHour(e.target.value)} />
                              <div className="flex gap-2">
                                <button type="button" onClick={saveRow} disabled={loading} className={`${PRIMARY_BUTTON} px-3 py-2 text-xs disabled:opacity-60`}>
                                  Save
                                </button>
                                <button type="button" onClick={cancelEdit} disabled={loading} className={`${SECONDARY_BUTTON} px-3 py-2 text-xs disabled:opacity-60`}>
                                  Cancel
                                </button>
                              </div>
                            </div>

                            <div className="text-xs text-neutral-500">{newWorkDate} • editing row</div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {published ? (
        <div className={`${GLASS_CARD} p-6`}>
          <div className="mb-4 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className={T_SECTION}>Published Week</h2>
            <span className={BADGE_SUCCESS}>published</span>
          </div>
          <div className={T_CAPTION}>
            week_start: <span className="text-neutral-200">{published.week_start}</span> • count:{" "}
            <span className="text-neutral-200">{fmtNum(published.count)}</span>
          </div>

          <div className="mt-4 space-y-4">
            {published.rows.length === 0 ? <div className="text-sm text-neutral-500">No published rows yet.</div> : null}

            {Object.entries(
              published.rows.reduce<Record<string, typeof published.rows>>((acc, r) => {
                if (!acc[r.work_date]) acc[r.work_date] = [];
                acc[r.work_date].push(r);
                return acc;
              }, {})
            )
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([day, dayRows]) => (
                <div key={day} className={`${GLASS_CARD} p-4`}>
                  <div className="mb-3 text-sm font-semibold">{day}</div>
                  <div className="space-y-2">
                    {dayRows.map((r, idx) => (
                      <div key={`${day}-${r.staff_name}-${r.start_hour}-${r.end_hour}-${idx}`} className={`${GLASS_CARD} p-3`}>
                        <div className="text-sm font-medium">{r.staff_name}</div>
                        <div className="mt-1 text-xs text-neutral-400">
                          {r.branch_code} • {r.role || "-"} • {rangeText(r.start_hour, r.end_hour)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>
        </div>
      ) : null}
        </>
      )}
    </motion.div>
    </>
  );
}