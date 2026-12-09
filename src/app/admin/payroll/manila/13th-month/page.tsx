"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiGet, apiPost } from "@/lib/api";
import { SALARY_HIDDEN, isSalaryHidden } from "@/lib/salary";
import { LATE_ABSENT_LABEL } from "@/lib/manila-late-absent";

// 13th month for the year (Peter Villafuerte, HR, 2026-11-17): the basic less
// late / absent / undertime, cut-off by cut-off, added up and divided by twelve.
// Allowances are not in it. Cut-offs paid before the OS (before 2026-08-2H) come
// from the old payslips, imported by HQ.
//
// Paid on 15 Dec (owner, 2026-12-09): the cut-offs not yet computed go in at
// half the monthly basic, HR locks the amounts and marks them released, and the
// 11-25 Dec payroll settles the difference ("13th Month Pay Adjustment").

type Cutoff = {
  source: "os" | "import" | "assumed"; period_label: string; cutoff: string; start_date: string | null; end_date: string | null;
  period_status: string; released: boolean; basic_pay: number | null; late_absent: number | null; basic_earned: number | null;
};
type Payout = {
  amount: number | null; basic_earned: number | null; basic_assumed: number | null;
  actual_through: string | null; assumed_from: string | null; assumed_to: string | null;
  locked_by: string; locked_at: string | null; released_by: string; released_at: string | null;
};
type Row = {
  staff_name: string; cutoffs: Cutoff[]; basic_pay: number | null; late_absent: number | null;
  basic_earned: number | null; thirteenth_month: number | null;
  os_cutoffs: number; imported_cutoffs: number; unpaid_cutoffs: number; unreleased_cutoffs: number; salary_hidden?: boolean;
  assumed_cutoffs?: Cutoff[]; basic_assumed?: number | null; thirteenth_month_to_pay?: number | null;
  payable?: boolean; not_payable_reason?: string; missing_cutoffs?: string[]; payout?: Payout | null;
  // Cut-offs since the OS with no run: counted as nothing paid, shown for HR to check.
  no_run_cutoffs?: string[]; assumed_note?: string;
};
type Report = {
  year: number; rows: Row[]; first_os_period: string | null;
  actual_through?: string | null; assumed_from?: string | null; assumed_to?: string | null;
};
type LockResult = { locked: string[]; skipped: { staff_name: string; reason: string }[] };

const money = (n: number | null | undefined) =>
  isSalaryHidden(n) ? SALARY_HIDDEN : `₱${(n as number).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric" }) : "";

function status(r: Row): { text: string; tone: string } {
  if (r.payout?.released_at) return { text: `Released ${day(r.payout.released_at)}`, tone: "text-emerald-300" };
  if (r.payout) return { text: "Locked", tone: "text-sky-300" };
  if (r.payable === false) return { text: r.not_payable_reason || "Not payable", tone: "text-slate-500" };
  if (r.missing_cutoffs?.[0]?.startsWith("Hire date")) return { text: r.missing_cutoffs[0], tone: "text-amber-300" };
  if (r.missing_cutoffs?.length) return { text: `${r.missing_cutoffs.length} cut-off${r.missing_cutoffs.length === 1 ? "" : "s"} missing`, tone: "text-amber-300" };
  return { text: "Ready to lock", tone: "text-slate-300" };
}

export default function ThirteenthMonthPage() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [skipped, setSkipped] = useState<LockResult["skipped"]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { setData(await apiGet<Report>(`/api/admin/manila-payroll/13th-month?year=${year}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load."); setData(null); }
    finally { setLoading(false); }
  }, [year]);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => (data?.rows || []).filter((r) => r.staff_name.toLowerCase().includes(q.trim().toLowerCase())), [data, q]);
  const all = data?.rows || [];
  const hidden = rows.some((r) => isSalaryHidden(r.thirteenth_month_to_pay ?? r.thirteenth_month));
  const total = hidden ? null : rows.reduce((s, r) => s + ((r.payout ? r.payout.amount : r.thirteenth_month_to_pay) || 0), 0);
  const unreleased = all.filter((r) => r.unreleased_cutoffs > 0).length;
  const missing = all.filter((r) => r.payable && !r.payout && (r.missing_cutoffs?.length || 0) > 0).length;
  const ready = all.filter((r) => r.payable && !r.payout?.released_at && !(r.missing_cutoffs?.length)).length;
  const lockedOnly = all.filter((r) => r.payout && !r.payout.released_at);
  const assumedSpan = data?.assumed_from && data?.assumed_to ? `${day(data.assumed_from)} – ${day(data.assumed_to)}` : "";

  const toggle = (name: string) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(name)) n.delete(name); else n.add(name);
    return n;
  });

  async function act(path: string, body: Record<string, unknown>, done: (res: any) => string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const res = await apiPost<any>(`/api/admin/manila-payroll/13th-month/${year}/${path}`, body);
      setNotice(done(res));
      setSkipped(res.skipped || []);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }
  const lockAll = () => act("lock", {}, (r: LockResult) =>
    `Locked ${r.locked.length} employee${r.locked.length === 1 ? "" : "s"}.${r.skipped.length ? ` ${r.skipped.length} not locked — see below.` : ""}`);
  const releaseAll = () => {
    if (!window.confirm(`Mark the 13th month of ${lockedOnly.length} employee${lockedOnly.length === 1 ? "" : "s"} as released? After this the amounts are final, and the Dec 11–25 payroll settles the difference.`)) return;
    act("release", {}, (r: { released: string[] }) => `Marked ${r.released.length} as released.`);
  };
  const unlock = (name: string) => act("unlock", { staff_names: [name] }, () => `Unlocked ${name}.`);

  async function exportXlsx() {
    if (!data) return;
    const XLSX = await import("xlsx");
    const summary = rows.map((r) => ({
      Employee: r.staff_name,
      "Basic pay": r.basic_pay, [LATE_ABSENT_LABEL]: r.late_absent, "Basic earned (actual)": r.basic_earned,
      [`Assumed${assumedSpan ? ` (${assumedSpan})` : ""}`]: r.basic_assumed ?? 0,
      "13th month to pay (÷12)": r.thirteenth_month_to_pay ?? r.thirteenth_month,
      Status: status(r).text,
      "Locked amount": r.payout?.amount ?? "",
      "Released on": r.payout?.released_at ? r.payout.released_at.slice(0, 10) : "",
      "Missing cut-offs": (r.missing_cutoffs || []).join(", "),
      "No OS payroll (counted as zero)": (r.no_run_cutoffs || []).join(", "),
      "Assumed note": r.assumed_note || "",
      "Cut-offs from OS": r.os_cutoffs, "Cut-offs from old payslips": r.imported_cutoffs,
    }));
    const detail = rows.flatMap((r) => [...r.cutoffs, ...(r.assumed_cutoffs || [])].map((c) => ({
      Employee: r.staff_name, "Payroll period": c.period_label, "Cut-off": c.cutoff,
      Source: c.source === "os" ? "OS" : c.source === "assumed" ? "Assumed (half the monthly basic)" : "Old payslip",
      "Released on OS": c.source === "os" ? (c.released ? "Yes" : "No — check the payslip") : "",
      "Basic pay": c.basic_pay, [LATE_ABSENT_LABEL]: c.late_absent, "Basic earned": c.basic_earned,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "13th month");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), "Cut-offs");
    XLSX.writeFile(wb, `13th_month_${data.year}.xlsx`);
  }

  return (
    <div className="space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/payroll/manila" className="text-xs text-slate-400 hover:text-white">← Manila Payroll</Link>
          <h1 className="mt-1 text-2xl font-light tracking-tight text-white">13th Month</h1>
          <p className="mt-1 max-w-3xl text-sm text-slate-400">
            Basic pay less {LATE_ABSENT_LABEL.toLowerCase()} for every cut-off of the year (Dec 26 to Dec 25), added up and divided by 12.
            Allowances, overtime and premiums are not included. Unpaid leave and unpaid holidays count as absences.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year"
            className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white">
            {[thisYear + 1, thisYear, thisYear - 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search employee" aria-label="Search employee"
            className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white placeholder:text-slate-500" />
          <button onClick={exportXlsx} disabled={!data || rows.length === 0}
            className="rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-40">Export Excel</button>
          <button onClick={lockAll} disabled={busy || ready === 0}
            className="rounded-lg bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-40">
            Lock amounts ({ready})
          </button>
          <button onClick={releaseAll} disabled={busy || lockedOnly.length === 0}
            className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-40">
            Mark released ({lockedOnly.length})
          </button>
        </div>
      </div>

      {assumedSpan && (
        <p data-testid="assumed-note" className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-100">
          Actual cut-offs up to {day(data?.actual_through)}. {assumedSpan} is not computed yet, so it is assumed at half the monthly basic.
          The Dec 11–25 payroll settles the difference on the payslip as “13th Month Pay Adjustment” — added if they earned more, deducted if less.
          Lock the amounts after the Nov 26 – Dec 10 payroll is computed.
        </p>
      )}
      {/* Only the people who cannot be locked. Counting everyone with no old
          payslip also counted the ones hired after the OS started and 7CZ staff,
          who need none -- 43 on a day when 6 were actually short. */}
      {data?.first_os_period && (
        <p data-testid="old-payslips-note"
          className={`rounded-lg border px-3 py-2 text-xs ${missing > 0
            ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
            : "border-white/10 bg-white/[0.03] text-slate-400"}`}>
          The OS payroll starts at {data.first_os_period}. Cut-offs before it come from the old payslips.
          {missing > 0
            ? ` ${missing} employee${missing === 1 ? "" : "s"} cannot be locked until a missing cut-off or hire date is filled in — open the row to see which.`
            : ""}
        </p>
      )}
      {unreleased > 0 && (
        <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {unreleased} employee{unreleased === 1 ? " has" : "s have"} cut-offs computed in the OS but never released to them
          (marked “not released on OS”) — paid another way, or not yet published. Check those cut-offs against the payslip that was released.
        </p>
      )}
      {notice && <p role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200">{notice}</p>}
      {skipped.length > 0 && (
        <ul data-testid="skipped" className="space-y-0.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {skipped.map((s) => <li key={s.staff_name}><span className="font-medium">{s.staff_name}</span> — {s.reason}</li>)}
        </ul>
      )}
      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full min-w-[1080px] text-sm">
          <thead className="bg-white/[0.04] text-left text-xs uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-3 py-2">Employee</th>
              <th className="px-3 py-2 text-right">Cut-offs</th>
              <th className="px-3 py-2 text-right">Basic pay</th>
              <th className="px-3 py-2 text-right">Late / absent / UT</th>
              <th className="px-3 py-2 text-right">Basic earned</th>
              <th className="px-3 py-2 text-right">Assumed</th>
              <th className="px-3 py-2 text-right">To pay (÷12)</th>
              <th className="px-3 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const st = status(r);
              const lines = [...r.cutoffs, ...(r.assumed_cutoffs || [])];
              return (
                <Fragment key={r.staff_name}>
                  <tr data-testid={`row-${r.staff_name}`} onClick={() => toggle(r.staff_name)} className="cursor-pointer border-t border-white/5 hover:bg-white/[0.03]">
                    <td className="px-3 py-2 text-white">
                      <span className="mr-2 inline-block w-3 text-slate-500">{open.has(r.staff_name) ? "▾" : "▸"}</span>{r.staff_name}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                      {r.cutoffs.length}
                      {r.unreleased_cutoffs > 0 && <span className="ml-1 text-xs text-red-300">({r.unreleased_cutoffs} not released on OS)</span>}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-200">{money(r.basic_pay)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-red-300">{isSalaryHidden(r.late_absent) ? SALARY_HIDDEN : `(${money(r.late_absent)})`}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-200">{money(r.basic_earned)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-sky-200">{r.basic_assumed ? money(r.basic_assumed) : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-300">
                      {money(r.payout ? r.payout.amount : r.thirteenth_month_to_pay ?? r.thirteenth_month)}
                    </td>
                    <td className={`px-3 py-2 text-xs ${st.tone}`}>
                      {st.text}
                      {r.payable && (r.no_run_cutoffs?.length || 0) > 0 && (
                        <span className="ml-2 text-amber-300">· {r.no_run_cutoffs!.length} with no OS payroll</span>
                      )}
                      {r.payable && r.assumed_note && <span className="ml-2 text-slate-400">· nothing assumed</span>}
                      {r.payout && !r.payout.released_at && (
                        <button onClick={(e) => { e.stopPropagation(); unlock(r.staff_name); }} disabled={busy}
                          className="ml-2 rounded border border-white/10 px-1.5 py-0.5 text-[11px] text-slate-300 hover:bg-white/5">Unlock</button>
                      )}
                    </td>
                  </tr>
                  {open.has(r.staff_name) && (r.missing_cutoffs?.length || 0) > 0 && (
                    <tr className="bg-amber-500/5 text-xs">
                      <td colSpan={8} className="py-1.5 pl-10 pr-3 text-amber-200">Missing: {r.missing_cutoffs!.join(", ")}</td>
                    </tr>
                  )}
                  {open.has(r.staff_name) && (r.no_run_cutoffs?.length || 0) > 0 && (
                    <tr className="bg-amber-500/5 text-xs">
                      <td colSpan={8} className="py-1.5 pl-10 pr-3 text-amber-200">
                        No OS payroll for {r.no_run_cutoffs!.join(", ")} — counted as nothing paid. Check against the payslips if they were paid another way.
                      </td>
                    </tr>
                  )}
                  {open.has(r.staff_name) && r.assumed_note && (
                    <tr className="bg-white/[0.015] text-xs">
                      <td colSpan={8} className="py-1.5 pl-10 pr-3 text-slate-400">{r.assumed_note}</td>
                    </tr>
                  )}
                  {open.has(r.staff_name) && lines.map((c) => (
                    <tr key={`${r.staff_name}-${c.source}-${c.period_label}`} className="bg-white/[0.015] text-xs">
                      <td className="py-1.5 pl-10 pr-3 text-slate-300">
                        {c.cutoff || c.period_label}
                        <span className="ml-2 text-slate-500">{c.source === "os" ? c.period_label : c.source === "assumed" ? "assumed — half the monthly basic" : "old payslip"}</span>
                        {!c.released && <span className="ml-2 text-red-300">not released on OS</span>}
                      </td>
                      <td />
                      <td className="px-3 py-1.5 text-right tabular-nums text-slate-400">{money(c.basic_pay)}</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-red-300/80">{isSalaryHidden(c.late_absent) ? SALARY_HIDDEN : `(${money(c.late_absent)})`}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums ${c.source === "assumed" ? "text-sky-200" : "text-slate-400"}`}>{money(c.basic_earned)}</td>
                      <td colSpan={3} />
                    </tr>
                  ))}
                </Fragment>
              );
            })}
            {!loading && !error && rows.length === 0 && (
              <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-400">No cut-offs for {year}.</td></tr>
            )}
            {loading && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-400">Loading…</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-white/10 bg-white/[0.04]">
                <td className="px-3 py-2 text-xs uppercase tracking-wider text-slate-400" colSpan={6}>Total to pay ({rows.filter((r) => r.payable !== false).length} employees)</td>
                <td className="px-3 py-2 text-right tabular-nums font-semibold text-white">{total === null ? SALARY_HIDDEN : money(total)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
