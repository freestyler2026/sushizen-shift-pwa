"use client";

import { useEffect, useState, useCallback } from "react";
import { getAuth } from "@/lib/auth";
import { apiGet, apiPost } from "@/lib/api";
import { SALARY_HIDDEN, isSalaryHidden } from "@/lib/salary";

const API = "/api/admin/manila-payroll";

// Clock-ins in a cutoff that have not reached the DTR yet. The allowance only
// counts what is in the DTR, and Cutoff 2's 11th-15th belong to a payroll period
// that is normally synced after the allowance is paid.
interface UnsyncedCutoff {
  days: number;
  staff: number;
  date_from: string | null;
  date_to: string | null;
  by_staff: Record<string, number>;
  // Only the missing dates, split by payroll period. Paid periods are left out.
  sync_ranges?: { date_from: string; date_to: string; period_id: number | null; period_label: string | null }[];
  in_paid_period?: string[];
}
type Unsynced = { cutoff1: UnsyncedCutoff; cutoff2: UnsyncedCutoff } | null;
// The DTR was edited or synced after the list was computed (2026-12-19): the
// figures below are the old ones until somebody presses Compute.
type Outdated = { staff_name: string; why: "dtr_changed" | "not_listed" };

type RequestDetail = { work_date: string; request_type: string; why: "rejected" | "late_filed"; days_before: number | null };

const REQUEST_TYPE_TEXT: Record<string, string> = {
  day_off: "Day off", absence: "Absence", time_change: "Time change", swap: "Swap",
};

/** The requests counted against the ₱500, one line each, so HR can see which
 *  ones and why instead of a bare count. */
function RequestLines({ details }: { details?: RequestDetail[] | null }) {
  if (!details || details.length === 0) return null;
  return (
    <ul className="ml-3 space-y-0.5 text-[11px] text-red-300/90">
      {details.map((d, i) => (
        <li key={i}>
          {d.work_date} · {REQUEST_TYPE_TEXT[d.request_type] || d.request_type} ·{" "}
          {d.why === "rejected" ? "rejected, and the day was not worked" : `filed ${d.days_before ?? "?"} days ahead and not approved`}
        </li>
      ))}
    </ul>
  );
}

interface AllowanceItem {
  id: number;
  staff_name: string;
  cutoff1_start: string;
  cutoff1_end: string;
  cutoff1_working_days: number;
  cutoff1_late_count: number;
  cutoff1_late_minutes: number;
  cutoff1_awol_days: number;
  cutoff1_rejected_requests: number;
  cutoff1_flag_no_notice: boolean;
  cutoff1_eligible: boolean;
  cutoff1_disqualify_reasons: string;
  cutoff1_amount: number | null;
  cutoff2_start: string;
  cutoff2_end: string;
  cutoff2_working_days: number;
  cutoff2_late_count: number;
  cutoff2_late_minutes: number;
  cutoff2_awol_days: number;
  cutoff2_rejected_requests: number;
  cutoff2_flag_no_notice: boolean;
  cutoff2_eligible: boolean;
  cutoff2_disqualify_reasons: string;
  cutoff2_amount: number | null;
  pa_late_count: number;
  pa_late_minutes: number;
  pa_awol_days: number;
  // v2: days dropped because the shift was too short to hold a meal break,
  // and which rulebook this month ran on. Absent on rows computed before the
  // columns existed, so every read is defensive.
  cutoff1_short_days?: number | null;
  cutoff2_short_days?: number | null;
  rules_version?: string | null;
  // Which shift-change requests were counted, and why (from the November 2026
  // payout). Empty on rows computed before the column existed.
  cutoff1_request_details?: RequestDetail[] | null;
  cutoff2_request_details?: RequestDetail[] | null;
  pa_eligible: boolean;
  pa_disqualify_reasons: string;
  pa_amount: number | null;
  // New-hire transport support (2026-12-18): the ₱1,000 taken back for a breach
  // comes off the meal allowance, never the pay. Absent on older rows.
  transport_return_amount?: number | null;
  transport_return_note?: string | null;
  total_amount: number | null;
  override_note: string;
  computed_at: string;
}

function fmtDate(d: string) {
  if (!d) return "—";
  return d.slice(0, 10);
}

function Badge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-semibold ${
      ok ? "bg-emerald-500/20 text-emerald-300" : "bg-red-500/20 text-red-300"
    }`}>
      {label}
    </span>
  );
}

export default function ManilaAllowancesPage() {
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(defaultMonth);
  const [items, setItems] = useState<AllowanceItem[]>([]);
  const [cutoff1, setCutoff1] = useState<{ start: string; end: string } | null>(null);
  const [cutoff2, setCutoff2] = useState<{ start: string; end: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [computing, setComputing] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [expandedStaff, setExpandedStaff] = useState<string | null>(null);
  const [patchingStaff, setPatchingStaff] = useState<string | null>(null);
  const [unsynced, setUnsynced] = useState<Unsynced>(null);
  const [syncing, setSyncing] = useState(false);
  const [outdated, setOutdated] = useState<Outdated[]>([]);

  const load = useCallback(async (m: string) => {
    setLoading(true); setError("");
    try {
      const res = await apiGet<{ items: AllowanceItem[]; cutoff1: { start: string; end: string }; cutoff2: { start: string; end: string }; unsynced?: Unsynced; outdated?: Outdated[] }>(
        `${API}/allowances?month=${m}`
      );
      setItems(res.items || []);
      setCutoff1(res.cutoff1 || null);
      setCutoff2(res.cutoff2 || null);
      setUnsynced(res.unsynced ?? null);
      setOutdated(res.outdated ?? []);
    } catch (e: any) {
      if (!String(e).includes("404")) setError(e?.message || String(e));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(month); }, [month, load]);

  async function compute(skipConfirm = false) {
    if (!skipConfirm && !confirm(`Compute Meal Allowance & Perfect Attendance for ${month}?\n\nThis will recalculate from attendance data. Manual flags (No Prior Notice) will be preserved.`)) return;
    setComputing(true); setError(""); setSuccess("");
    try {
      const res = await apiPost<{
        staff_count: number;
        cutoff1: string;
        cutoff2: string;
        removed_stale?: { staff_name: string; total_amount: number }[];
      }>(
        `${API}/allowances/compute?month=${month}`,
        {}
      );
      // A row left under a name that was later corrected used to survive the recompute
      // and still count toward the Grand Total. Say so when the run clears one.
      const dropped = res.removed_stale ?? [];
      const droppedNote = dropped.length
        ? ` Removed ${dropped.length} stale row${dropped.length > 1 ? "s" : ""} with no attendance in this period: ${dropped
            .map((d) => d.staff_name)
            .join(", ")}.`
        : "";
      setSuccess(
        `Computed for ${res.staff_count} staff members. Cutoff1: ${res.cutoff1} / Cutoff2: ${res.cutoff2}.${droppedNote}`,
      );
      await load(month);
    } catch (e: any) { setError(e?.message || String(e)); }
    finally { setComputing(false); }
  }

  // Pull the missing days from OS Attendance into the DTR, then recompute.
  //
  // Only the missing dates are sent, one payroll period at a time: the sync
  // rebuilds every unapproved row on a date it is given, so one range from the
  // first gap to the last would rewrite weeks of other people's DTR. Dates in a
  // paid period are never sent.
  async function syncMissingAndRecompute() {
    const ranges = [unsynced?.cutoff1, unsynced?.cutoff2].flatMap(c => c?.sync_ranges ?? []);
    if (ranges.length === 0) return;
    const label = ranges
      .map(r => (r.date_from === r.date_to ? fmtDate(r.date_from) : `${fmtDate(r.date_from)} → ${fmtDate(r.date_to)}`))
      .join(", ");
    if (!confirm(
      `Sync attendance into the DTR for ${label}, then recompute ${month}?\n\n` +
      "On those dates every DTR row that is not yet approved is rebuilt from the clock-ins and the published shift, " +
      "and open payroll runs of anyone whose days change are recomputed.",
    )) return;
    setSyncing(true); setError(""); setSuccess("");
    let synced = 0, absent = 0, skipped = 0, recomputed = 0, heldBack = 0;
    try {
      for (const r of ranges) {
        const res = await apiPost<{
          synced?: number; synced_absent?: number;
          skipped_suspicious?: unknown[]; skipped_no_shift?: unknown[];
          recompute?: { recomputed?: unknown[]; held_back?: unknown[] } | null;
        }>(`${API}/sync-dtr-os`, {
          date_from: r.date_from, date_to: r.date_to,
          ...(r.period_id ? { period_id: r.period_id } : {}),
        });
        synced += res.synced ?? 0;
        absent += res.synced_absent ?? 0;
        skipped += (res.skipped_suspicious?.length ?? 0) + (res.skipped_no_shift?.length ?? 0);
        recomputed += res.recompute?.recomputed?.length ?? 0;
        heldBack += res.recompute?.held_back?.length ?? 0;
      }
      await compute(true);
      setSuccess(prev =>
        `Synced ${synced} day${synced === 1 ? "" : "s"} (+${absent} absences) for ${label}.` +
        (skipped ? ` ${skipped} skipped by the sync — open DTR Upload to see why.` : "") +
        (recomputed ? ` ${recomputed} payroll run${recomputed === 1 ? "" : "s"} recomputed.` : "") +
        (heldBack ? ` ${heldBack} held back.` : "") +
        (prev ? ` ${prev}` : ""));
    } catch (e: any) { setError(e?.message || String(e)); }
    finally { setSyncing(false); }
  }

  async function patchFlag(
    staffName: string,
    field: "cutoff1_flag_no_notice" | "cutoff2_flag_no_notice",
    value: boolean
  ) {
    setPatchingStaff(staffName);
    try {
      await apiPost<{ ok: boolean }>(
        `${API}/allowances/${encodeURIComponent(staffName)}/flags?month=${month}`,
        { [field]: value }
      );
      // The server recomputes the person, so the ₱500 and the total move too.
      await load(month);
    } catch (e: any) { setError(e?.message || String(e)); }
    finally { setPatchingStaff(null); }
  }

  // Allowance amounts are null for every role except HQ (backend masking).
  const sumAllow = (pick: (it: AllowanceItem) => number | null): number | null =>
    items.length > 0 && items.every(it => isSalaryHidden(pick(it)))
      ? null
      : items.reduce((s, it) => s + Number(pick(it) ?? 0), 0);
  const fmtTotal = (v: number | null) => isSalaryHidden(v) ? SALARY_HIDDEN : `₱${(v as number).toLocaleString()}`;
  const totalMeal = sumAllow(it => it.cutoff1_amount === null && it.cutoff2_amount === null ? null : Number(it.cutoff1_amount ?? 0) + Number(it.cutoff2_amount ?? 0));
  const totalPA = sumAllow(it => it.pa_amount);
  const totalAll = sumAllow(it => it.total_amount);
  const isV2 = (it: AllowanceItem) => (it.rules_version || "") === "v2";
  // The ₱500 forgives one late arrival of up to 30 minutes across the month.
  // Mirrors PA_LATE_COUNT_LIMIT_V2 / PA_LATE_MINUTES_LIMIT_V2 in the engine —
  // colouring every minute red would contradict the verdict printed under it.
  const PA_LATE_COUNT_LIMIT = 2;
  const PA_LATE_MINUTES_LIMIT = 30;
  const lateTone = (it: AllowanceItem, count: number, minutes: number) => {
    if (!isV2(it)) return count > 0 || minutes > 0 ? "text-red-300" : "text-emerald-300";
    if (count >= PA_LATE_COUNT_LIMIT || minutes > PA_LATE_MINUTES_LIMIT) return "text-red-300";
    return count > 0 || minutes > 0 ? "text-amber-300" : "text-emerald-300";
  };
  // Under v2 nothing disqualifies the meal allowance except the Back Office
  // rule, so a zero is almost always "worked no days", not "lost it". Showing
  // those 25 of 146 cutoffs as a red ✗ with no reason said the opposite.
  const noDaysWorked = (it: AllowanceItem, cutoff: 1 | 2) =>
    isV2(it) &&
    !(cutoff === 1 ? it.cutoff1_eligible : it.cutoff2_eligible) &&
    !(cutoff === 1 ? it.cutoff1_disqualify_reasons : it.cutoff2_disqualify_reasons);

  // A new hire's first 14 days carry the transport support instead of the meal
  // allowance (2026-12-18); the engine says how many days came off in the reasons.
  const welcomeNote = (reasons?: string | null) =>
    (reasons || "").split("; ").find(r => r.includes("first 14 days")) || "";

  // A day the company cut short (12-15, Christmas party) is paid as a full day
  // even under six hours (owner, 2026-12-18); the engine names it in the reasons.
  const companyDayNote = (reasons?: string | null) =>
    (reasons || "").split("; ").filter(r => r.includes("shortened by the company")).join("; ");

  // The footer states the rules, so it has to say which set the shown month ran under.
  const monthIsV2 = items.length > 0 && items.every(isV2);
  const paCount = items.filter(it => it.pa_eligible).length;
  const fullEligCount = items.filter(it => it.cutoff1_eligible && it.cutoff2_eligible).length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Meal Allowance & Perfect Attendance</h1>
          <p className="mt-0.5 text-sm text-zinc-500">Manila — auto-calculated per cutoff period</p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="month"
            value={month}
            onChange={e => setMonth(e.target.value)}
            className="rounded-xl border border-white/10 bg-white/6 px-3 py-2 text-sm text-white"
          />
          <button
            onClick={() => void compute()}
            disabled={computing || loading}
            className="flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            {computing ? "Computing…" : "⟳ Compute"}
          </button>
        </div>
      </div>

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
      {success && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">{success}</div>}

      {unsynced && (unsynced.cutoff1.days > 0 || unsynced.cutoff2.days > 0) && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 space-y-2">
          <p className="font-medium">Some worked days are not in the DTR yet, so they are not counted below.</p>
          <ul className="text-xs text-amber-200/90 space-y-0.5">
            {(["cutoff1", "cutoff2"] as const).map(k => {
              const u = unsynced[k];
              if (!u || u.days === 0) return null;
              return (
                <li key={k}>
                  {k === "cutoff1" ? "Cutoff 1" : "Cutoff 2"}: {u.days} day{u.days > 1 ? "s" : ""} from {u.staff} staff,{" "}
                  {u.date_from === u.date_to ? fmtDate(u.date_from as string) : `${fmtDate(u.date_from as string)} → ${fmtDate(u.date_to as string)}`}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-amber-200/70">
            Cutoff 2 runs to the 15th, but the 11th–15th belong to the next payroll period, which is normally synced after the 25th.
            Sync those days before paying the allowance. Only the missing dates are synced. A day that stays here after syncing was skipped by the DTR sync — open DTR Upload to see why.
          </p>
          {[unsynced.cutoff1, unsynced.cutoff2].some(u => (u?.in_paid_period?.length ?? 0) > 0) && (
            <p className="text-xs text-amber-200/70">
              Not synced from here, because the payroll period is already paid:{" "}
              {[unsynced.cutoff1, unsynced.cutoff2].flatMap(u => u?.in_paid_period ?? []).map(fmtDate).join(", ")}.
            </p>
          )}
          <button
            onClick={() => void syncMissingAndRecompute()}
            disabled={syncing || computing || loading ||
              ![unsynced.cutoff1, unsynced.cutoff2].some(u => (u?.sync_ranges?.length ?? 0) > 0)}
            className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-900 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {syncing ? "Syncing…" : "Sync these days and recompute"}
          </button>
        </div>
      )}

      {outdated.length > 0 && (
        <div className="space-y-2 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200" data-testid="allowance-outdated">
          <p className="font-medium">
            The DTR changed after this list was computed. {outdated.length} {outdated.length === 1 ? "person is" : "people are"} out of date below.
          </p>
          <p className="text-xs text-red-200/90">
            {outdated.map(o => (o.why === "not_listed" ? `${o.staff_name} (not on the list yet)` : o.staff_name)).join(", ")}
          </p>
          <button
            onClick={() => void compute(true)}
            disabled={computing || syncing || loading}
            className="rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-400 disabled:opacity-50"
          >
            {computing ? "Computing…" : "Recompute now"}
          </button>
        </div>
      )}

      {/* Cutoff info */}
      {(cutoff1 || cutoff2) && (
        <div className="grid grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-white/8 bg-white/4 p-3">
            <div className="text-zinc-500">Cutoff 1 (Meal)</div>
            <div className="mt-1 font-medium text-zinc-200">{cutoff1 ? `${fmtDate(cutoff1.start)} → ${fmtDate(cutoff1.end)}` : "—"}</div>
          </div>
          <div className="rounded-xl border border-white/8 bg-white/4 p-3">
            <div className="text-zinc-500">Cutoff 2 (Meal)</div>
            <div className="mt-1 font-medium text-zinc-200">{cutoff2 ? `${fmtDate(cutoff2.start)} → ${fmtDate(cutoff2.end)}` : "—"}</div>
          </div>
          <div className="rounded-xl border border-white/8 bg-white/4 p-3">
            <div className="text-zinc-500">Perfect Attendance period</div>
            <div className="mt-1 font-medium text-zinc-200">
              {cutoff1 && cutoff2 ? `${fmtDate(cutoff1.start)} → ${fmtDate(cutoff2.end)}` : "—"}
            </div>
          </div>
        </div>
      )}

      {/* KPI row */}
      {items.length > 0 && (
        <div className="grid grid-cols-4 gap-3">
          {[
            { label: "Total Meal Allowance", value: fmtTotal(totalMeal), color: "text-violet-300" },
            { label: "Total Perfect Att.", value: fmtTotal(totalPA), color: "text-amber-300" },
            { label: "Grand Total", value: fmtTotal(totalAll), color: "text-white" },
            { label: "Perfect Att. Recipients", value: `${paCount} / ${items.length}`, color: "text-emerald-300" },
          ].map(k => (
            <div key={k.label} className="rounded-xl border border-white/8 bg-white/4 p-3">
              <div className="text-xs text-zinc-500">{k.label}</div>
              <div className={`mt-1 text-xl font-semibold ${k.color}`}>{k.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Table */}
      {loading ? (
        <div className="flex items-center gap-2 text-sm text-zinc-500">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-violet-500 border-t-transparent" />
          Loading…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-white/8 bg-white/4 p-8 text-center text-sm text-zinc-500">
          No data for {month}. Click <strong className="text-zinc-300">Compute</strong> to calculate.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-white/8">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/8 text-left text-xs text-zinc-500">
                <th className="px-4 py-3 font-medium">Staff</th>
                <th className="px-4 py-3 font-medium text-center">Cutoff 1</th>
                <th className="px-4 py-3 font-medium text-center">Cutoff 2</th>
                <th className="px-4 py-3 font-medium text-center">Perfect Att.</th>
                <th className="px-4 py-3 font-medium text-right">Total</th>
                <th className="px-3 py-3" />
              </tr>
            </thead>
            <tbody>
              {items.map(it => {
                const isExpanded = expandedStaff === it.staff_name;
                const patching = patchingStaff === it.staff_name;
                return (
                  <>
                    <tr
                      key={it.staff_name}
                      className="border-b border-white/5 hover:bg-white/3 cursor-pointer"
                      onClick={() => setExpandedStaff(isExpanded ? null : it.staff_name)}
                    >
                      <td className="px-4 py-3 font-medium text-zinc-200">{it.staff_name}</td>

                      {/* Cutoff 1 */}
                      <td className="px-4 py-3 text-center">
                        <div className="flex flex-col items-center gap-1">
                          {noDaysWorked(it, 1) ? (
                            <>
                              <span className="rounded-md bg-zinc-700/40 px-2 py-0.5 text-xs text-zinc-400">— ₱0</span>
                              <span className="text-[10px] text-zinc-500">no days worked</span>
                            </>
                          ) : (
                            <>
                              <Badge ok={it.cutoff1_eligible} label={it.cutoff1_eligible ? `✓ ${fmtTotal(it.cutoff1_amount)}` : "✗ ₱0"} />
                              {!it.cutoff1_eligible && it.cutoff1_disqualify_reasons && (
                                <span className="text-[10px] text-red-400">{it.cutoff1_disqualify_reasons}</span>
                              )}
                              {it.cutoff1_eligible && (
                                <span className="text-[10px] text-zinc-500">
                                  {it.cutoff1_working_days}d × ₱50
                                  {isV2(it) && (it.cutoff1_short_days ?? 0) > 0 && (
                                    <span className="text-amber-400/80"> (−{it.cutoff1_short_days}d short)</span>
                                  )}
                                  {welcomeNote(it.cutoff1_disqualify_reasons) && (
                                    <span className="block text-amber-400/80">{welcomeNote(it.cutoff1_disqualify_reasons)}</span>
                                  )}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </td>

                      {/* Cutoff 2 */}
                      <td className="px-4 py-3 text-center">
                        <div className="flex flex-col items-center gap-1">
                          {noDaysWorked(it, 2) ? (
                            <>
                              <span className="rounded-md bg-zinc-700/40 px-2 py-0.5 text-xs text-zinc-400">— ₱0</span>
                              <span className="text-[10px] text-zinc-500">no days worked</span>
                            </>
                          ) : (
                            <>
                              <Badge ok={it.cutoff2_eligible} label={it.cutoff2_eligible ? `✓ ${fmtTotal(it.cutoff2_amount)}` : "✗ ₱0"} />
                              {!it.cutoff2_eligible && it.cutoff2_disqualify_reasons && (
                                <span className="text-[10px] text-red-400">{it.cutoff2_disqualify_reasons}</span>
                              )}
                              {it.cutoff2_eligible && (
                                <span className="text-[10px] text-zinc-500">
                                  {it.cutoff2_working_days}d × ₱50
                                  {isV2(it) && (it.cutoff2_short_days ?? 0) > 0 && (
                                    <span className="text-amber-400/80"> (−{it.cutoff2_short_days}d short)</span>
                                  )}
                                  {welcomeNote(it.cutoff2_disqualify_reasons) && (
                                    <span className="block text-amber-400/80">{welcomeNote(it.cutoff2_disqualify_reasons)}</span>
                                  )}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </td>

                      {/* Perfect Attendance */}
                      <td className="px-4 py-3 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <Badge ok={it.pa_eligible} label={it.pa_eligible ? "✓ ₱500" : "✗ ₱0"} />
                          {!it.pa_eligible && it.pa_disqualify_reasons && (
                            <span className="text-[10px] text-red-400">{it.pa_disqualify_reasons}</span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-semibold text-zinc-100">
                        {fmtTotal(it.total_amount)}
                        {Number(it.transport_return_amount || 0) > 0 && (
                          <span className="block text-[10px] font-normal text-amber-300" data-testid="transport-return">
                            incl. −{fmtTotal(Number(it.transport_return_amount))} transport support
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-zinc-500 text-xs">{isExpanded ? "▲" : "▼"}</td>
                    </tr>

                    {/* Expanded detail row */}
                    {isExpanded && (
                      <tr key={`${it.staff_name}-detail`} className="border-b border-white/8 bg-white/2">
                        <td colSpan={6} className="px-6 py-4">
                          <div className="grid grid-cols-3 gap-4 text-xs">
                            {/* Cutoff 1 detail */}
                            <div className="space-y-1.5">
                              <p className="font-semibold text-zinc-300">Cutoff 1: {fmtDate(it.cutoff1_start)} → {fmtDate(it.cutoff1_end)}</p>
                              <p className="text-zinc-400">
                                {isV2(it) ? "Days paid" : "Working days"}: <span className="text-zinc-200">{it.cutoff1_working_days}</span>
                                {isV2(it) && (it.cutoff1_short_days ?? 0) > 0 && (
                                  <span className="text-amber-400/80"> · {it.cutoff1_short_days} dropped, under 6h</span>
                                )}
                                {isV2(it) && companyDayNote(it.cutoff1_disqualify_reasons) && (
                                  <span className="block text-[10px] text-emerald-400/80" data-testid="company-day-note">{companyDayNote(it.cutoff1_disqualify_reasons)}</span>
                                )}
                                {(unsynced?.cutoff1.by_staff?.[it.staff_name] ?? 0) > 0 && (
                                  <span className="text-amber-300"> · {unsynced?.cutoff1.by_staff[it.staff_name]} more not in the DTR yet</span>
                                )}
                              </p>
                              {isV2(it) && (
                                <p className="text-[10px] text-zinc-500 pt-0.5">
                                  The figures below no longer affect this allowance — they decide the ₱500.
                                </p>
                              )}
                              <p className="text-zinc-400">Late count: <span className={!isV2(it) && it.cutoff1_late_count >= 3 ? "text-red-300" : "text-zinc-200"}>{it.cutoff1_late_count}x</span><span className="text-[10px] text-zinc-600"> · this cutoff</span></p>
                              <p className="text-zinc-400">Late minutes: <span className={!isV2(it) && it.cutoff1_late_minutes >= 60 ? "text-red-300" : "text-zinc-200"}>{it.cutoff1_late_minutes}min</span></p>
                              <p className="text-zinc-400">AWOL days: <span className={it.cutoff1_awol_days > 0 ? "text-red-300" : "text-zinc-200"}>{it.cutoff1_awol_days}</span></p>
                              <p className="text-zinc-400">Rejected or late-filed changes: <span className={it.cutoff1_rejected_requests > 0 ? "text-red-300" : "text-zinc-200"}>{it.cutoff1_rejected_requests}</span>
                                {(it.cutoff1_request_details?.length ?? 0) === 0 && it.cutoff1_rejected_requests > 0 && (
                                  <span className="text-[10px] text-zinc-600"> · listed from the Nov 2026 payout on — compute again if this is that month or later</span>
                                )}
                              </p>
                              <RequestLines details={it.cutoff1_request_details} />
                              {/* Condition 4 manual flag */}
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={it.cutoff1_flag_no_notice}
                                  disabled={patching}
                                  onChange={e => void patchFlag(it.staff_name, "cutoff1_flag_no_notice", e.target.checked)}
                                  onClick={e => e.stopPropagation()}
                                  className="accent-red-500"
                                />
                                <span className={it.cutoff1_flag_no_notice ? "text-red-300" : "text-zinc-500"}>
                                  No advance notice of tardiness{isV2(it) ? " — voids the ₱500" : " (condition 4)"}
                                </span>
                              </label>
                            </div>

                            {/* Cutoff 2 detail */}
                            <div className="space-y-1.5">
                              <p className="font-semibold text-zinc-300">Cutoff 2: {fmtDate(it.cutoff2_start)} → {fmtDate(it.cutoff2_end)}</p>
                              <p className="text-zinc-400">
                                {isV2(it) ? "Days paid" : "Working days"}: <span className="text-zinc-200">{it.cutoff2_working_days}</span>
                                {isV2(it) && (it.cutoff2_short_days ?? 0) > 0 && (
                                  <span className="text-amber-400/80"> · {it.cutoff2_short_days} dropped, under 6h</span>
                                )}
                                {isV2(it) && companyDayNote(it.cutoff2_disqualify_reasons) && (
                                  <span className="block text-[10px] text-emerald-400/80" data-testid="company-day-note">{companyDayNote(it.cutoff2_disqualify_reasons)}</span>
                                )}
                                {(unsynced?.cutoff2.by_staff?.[it.staff_name] ?? 0) > 0 && (
                                  <span className="text-amber-300"> · {unsynced?.cutoff2.by_staff[it.staff_name]} more not in the DTR yet</span>
                                )}
                              </p>
                              {isV2(it) && (
                                <p className="text-[10px] text-zinc-500 pt-0.5">
                                  The figures below no longer affect this allowance — they decide the ₱500.
                                </p>
                              )}
                              <p className="text-zinc-400">Late count: <span className={!isV2(it) && it.cutoff2_late_count >= 3 ? "text-red-300" : "text-zinc-200"}>{it.cutoff2_late_count}x</span><span className="text-[10px] text-zinc-600"> · this cutoff</span></p>
                              <p className="text-zinc-400">Late minutes: <span className={!isV2(it) && it.cutoff2_late_minutes >= 60 ? "text-red-300" : "text-zinc-200"}>{it.cutoff2_late_minutes}min</span></p>
                              <p className="text-zinc-400">AWOL days: <span className={it.cutoff2_awol_days > 0 ? "text-red-300" : "text-zinc-200"}>{it.cutoff2_awol_days}</span></p>
                              <p className="text-zinc-400">Rejected or late-filed changes: <span className={it.cutoff2_rejected_requests > 0 ? "text-red-300" : "text-zinc-200"}>{it.cutoff2_rejected_requests}</span>
                                {(it.cutoff2_request_details?.length ?? 0) === 0 && it.cutoff2_rejected_requests > 0 && (
                                  <span className="text-[10px] text-zinc-600"> · listed from the Nov 2026 payout on — compute again if this is that month or later</span>
                                )}
                              </p>
                              <RequestLines details={it.cutoff2_request_details} />
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={it.cutoff2_flag_no_notice}
                                  disabled={patching}
                                  onChange={e => void patchFlag(it.staff_name, "cutoff2_flag_no_notice", e.target.checked)}
                                  onClick={e => e.stopPropagation()}
                                  className="accent-red-500"
                                />
                                <span className={it.cutoff2_flag_no_notice ? "text-red-300" : "text-zinc-500"}>
                                  No advance notice of tardiness{isV2(it) ? " — voids the ₱500" : " (condition 4)"}
                                </span>
                              </label>
                            </div>

                            {/* Perfect Attendance detail */}
                            <div className="space-y-1.5">
                              <p className="font-semibold text-zinc-300">Perfect Attendance ({fmtDate(it.cutoff1_start)} → {fmtDate(it.cutoff2_end)})</p>
                              <p className="text-zinc-400">
                                Total late count: <span className={lateTone(it, it.pa_late_count, it.pa_late_minutes)}>{it.pa_late_count}x</span>
                                {isV2(it) && <span className="text-[10px] text-zinc-600"> · {PA_LATE_COUNT_LIMIT}x or more loses it</span>}
                              </p>
                              <p className="text-zinc-400">
                                Total late minutes: <span className={lateTone(it, it.pa_late_count, it.pa_late_minutes)}>{it.pa_late_minutes}min</span>
                                {isV2(it) && <span className="text-[10px] text-zinc-600"> · over {PA_LATE_MINUTES_LIMIT}min loses it</span>}
                              </p>
                              <p className="text-zinc-400">Total AWOL days: <span className={it.pa_awol_days > 0 ? "text-red-300" : "text-emerald-300"}>{it.pa_awol_days}</span></p>
                              <div className={`mt-2 rounded-lg px-3 py-2 text-center font-semibold ${it.pa_eligible ? "bg-emerald-500/15 text-emerald-300" : "bg-red-500/15 text-red-300"}`}>
                                {it.pa_eligible ? "✓ ₱500 Eligible" : `✗ Not eligible — ${it.pa_disqualify_reasons}`}
                              </div>
                            </div>
                          </div>
                          {it.transport_return_note && (
                            <p className="mt-3 text-xs text-amber-300">
                              {it.transport_return_note} — taken off the meal allowance (HR Onboarding → Transport support).
                            </p>
                          )}
                          {it.override_note && (
                            <p className="mt-3 text-xs text-amber-400">Note: {it.override_note}</p>
                          )}
                          {it.computed_at && (
                            <p className="mt-1 text-[10px] text-zinc-600">Last computed: {it.computed_at.slice(0, 16).replace("T", " ")}</p>
                          )}
                        </td>
                      </tr>
                    )}
                  </>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {monthIsV2 ? (
        <p className="text-xs text-zinc-600">
          Meal allowance: ₱50 for every day worked. A shift under 6 hours (punch span minus the scheduled break) does not
          count as a day; 15 minutes short or less still counts, and a day the company shortened (2026-12-15, Christmas party) counts in full. Back Office staff hired after the policy change do not receive it. A new hire&apos;s first 14 days (from the December 20 payout, work from 2026-11-16) are not paid, whether or not they go on to earn it: those days belong to the new-hire ₱2,000 (Welcome Allowance), not a transport service. A ₱1,000 transport support return that payroll chose in HR Onboarding comes off the total. Nothing else removes it.
          <br />
          Perfect attendance ₱500, lost by: any absence without pay, being late twice or more, more than 30 minutes
          late in total, an unapproved shift change, or no advance notice of tardiness — the last must be flagged
          manually below. One late arrival of up to 30 minutes across the month is forgiven. Lateness is judged over
          the whole month, not per cutoff.
        </p>
      ) : (
        <p className="text-xs text-zinc-600">
          Conditions auto-checked: (1) AWOL / shift change filed &lt;15 days in advance or rejected, (2) Late ≥3x, (3) Cumulative late &gt;60min.
          Condition (4) No advance notice of tardiness (staff did not notify manager ≥2 hours before shift start) must be flagged manually.
        </p>
      )}
    </div>
  );
}
