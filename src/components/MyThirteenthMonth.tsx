"use client";

/**
 * The employee's own 13th month statement (Cyrine, 2026-12-14): every cut-off's
 * basic, what came off it for late / absent / undertime, the basic earned, the
 * amount released on 15 Dec and the settlement on the 11-25 Dec payslip.
 *
 * The server only sends figures the employee has been given. Before HR locks
 * the amount, a cut-off whose payslip is not released yet comes without its
 * figures and is not counted in "so far".
 */
import { GLASS_CARD } from "@/lib/ui-tokens";
import { LATE_ABSENT_LABEL } from "@/lib/manila-late-absent";

export type ThirteenthCutoff = {
  period_label: string; cutoff: string; source: "os" | "import" | "assumed"; released: boolean;
  basic_pay: number | null; late_absent: number | null; basic_earned: number | null;
};
export type ThirteenthStatement = {
  year: number; available: boolean; reason?: string;
  state?: "in_progress" | "locked" | "released" | "settled";
  cutoffs?: ThirteenthCutoff[]; pending_cutoffs?: number;
  totals?: { basic_pay: number; late_absent: number; basic_earned: number; thirteenth_month: number };
  release?: {
    amount: number; basic_earned: number; basic_assumed: number; actual_through: string | null;
    assumed_from: string | null; assumed_to: string | null; locked_at: string | null; released_at: string | null;
  } | null;
  settlement?: { period_label: string; amount: number; note: string } | null;
  final?: number | null;
};

const php = (n: number | null | undefined) =>
  n == null ? "—" : `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso: string | null | undefined) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" }) : "";

const STATE: Record<string, { text: string; tone: string }> = {
  in_progress: { text: "Being finalised by HR", tone: "border-amber-500/30 bg-amber-500/10 text-amber-200" },
  locked: { text: "Confirmed by HR", tone: "border-sky-500/30 bg-sky-500/10 text-sky-200" },
  released: { text: "Paid", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200" },
  settled: { text: "Paid and settled", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200" },
};

export default function MyThirteenthMonth({ data }: { data: ThirteenthStatement }) {
  if (!data.available) {
    return (
      <div className={`${GLASS_CARD} p-6 text-center`} data-testid="thirteenth-unavailable">
        <p className="font-medium text-zinc-300">13th month {data.year}</p>
        <p className="mt-1 text-sm text-zinc-500">{data.reason || "Not available."}</p>
      </div>
    );
  }
  const t = data.totals!;
  const rel = data.release;
  const st = STATE[data.state || "in_progress"];
  const cutoffs = data.cutoffs || [];

  return (
    <div className="space-y-4" data-testid="thirteenth-statement">
      <div className={`${GLASS_CARD} p-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-base font-semibold text-white">13th month {data.year}</p>
          <span className={`rounded-full border px-2.5 py-0.5 text-xs ${st.tone}`}>{st.text}</span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-zinc-400">
          One-twelfth of the basic salary you earned in the payroll year (Dec 26 to Dec 25). Basic only — allowances,
          overtime and premiums are not included. Unpaid time (late, absent, undertime, unpaid leave) comes off the basic;
          paid leave does not.
        </p>

        {data.final != null ? (
          <Big label="Your 13th month (final)" value={php(data.final)} />
        ) : rel ? (
          <Big label={rel.released_at ? `Paid on ${day(rel.released_at)}` : "To be paid"} value={php(rel.amount)} />
        ) : (
          <Big label="So far, from your released payslips" value={php(t.thirteenth_month)}
               hint="Not final: HR confirms the amount before it is paid." />
        )}
      </div>

      {rel && (
        <div className={`${GLASS_CARD} space-y-2 p-4 text-sm`} data-testid="thirteenth-release">
          <p className="font-semibold text-zinc-200">How the amount paid in December was computed</p>
          <Line label={`Basic earned, cut-offs up to ${day(rel.actual_through)}`} value={php(rel.basic_earned)} />
          {rel.basic_assumed > 0 && (
            <Line label={`${day(rel.assumed_from)} – ${day(rel.assumed_to)}, not yet worked: counted at half your monthly basic`}
                  value={php(rel.basic_assumed)} />
          )}
          <Line label="Total ÷ 12" value={php(rel.amount)} strong />
          {data.settlement ? (
            <>
              <Line label={`13th Month Pay Adjustment on your ${data.settlement.period_label} payslip`}
                    value={`${data.settlement.amount >= 0 ? "+" : "−"}${php(Math.abs(data.settlement.amount))}`} />
              <Line label="Your 13th month (final)" value={php(data.final)} strong />
            </>
          ) : rel.basic_assumed > 0 ? (
            <p className="pt-1 text-xs text-zinc-500">
              Your Dec 11–25 payslip replaces the assumed amount with what you actually earned. Any difference appears
              there as &ldquo;13th Month Pay Adjustment&rdquo;.
            </p>
          ) : null}
        </div>
      )}

      <div className={`${GLASS_CARD} p-4`}>
        <p className="mb-2 text-sm font-semibold text-zinc-200">Basic earned per cut-off</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm tabular-nums">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-zinc-500">
                <th className="pb-2 font-semibold">Cut-off</th>
                <th className="pb-2 text-right font-semibold">Basic</th>
                <th className="pb-2 text-right font-semibold">{LATE_ABSENT_LABEL}</th>
                <th className="pb-2 text-right font-semibold">Basic earned</th>
              </tr>
            </thead>
            <tbody>
              {cutoffs.map((c) => (
                <tr key={`${c.period_label}-${c.cutoff}`} className="border-t border-white/5">
                  <td className="py-2 text-zinc-200">
                    {c.cutoff}
                    {c.source === "import" && <span className="ml-1.5 text-[10px] text-zinc-500">payslip before the OS</span>}
                  </td>
                  {c.basic_earned == null ? (
                    <td colSpan={3} className="py-2 text-right text-xs text-amber-300/80">Payslip not released yet — not counted</td>
                  ) : (
                    <>
                      <td className="py-2 text-right text-zinc-300">{php(c.basic_pay)}</td>
                      <td className="py-2 text-right text-rose-300/90">{c.late_absent ? `−${php(c.late_absent)}` : "—"}</td>
                      <td className="py-2 text-right text-zinc-100">{php(c.basic_earned)}</td>
                    </>
                  )}
                </tr>
              ))}
              <tr className="border-t border-white/15 font-semibold">
                <td className="py-2 text-zinc-200">Total</td>
                <td className="py-2 text-right text-zinc-200">{php(t.basic_pay)}</td>
                <td className="py-2 text-right text-rose-300/90">{t.late_absent ? `−${php(t.late_absent)}` : "—"}</td>
                <td className="py-2 text-right text-white">{php(t.basic_earned)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {!!data.pending_cutoffs && (
          <p className="mt-2 text-xs text-zinc-500">
            {data.pending_cutoffs} cut-off{data.pending_cutoffs === 1 ? "" : "s"} not counted yet: the payslip has not
            been released to you.
          </p>
        )}
        <p className="mt-2 text-xs text-zinc-500">Questions? Send them from the Inquiries tab.</p>
      </div>
    </div>
  );
}

function Big({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="mt-3">
      <p className="text-xs text-zinc-400">{label}</p>
      <p className="text-2xl font-bold tabular-nums text-white">{value}</p>
      {hint && <p className="text-[11px] text-zinc-500">{hint}</p>}
    </div>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 ${strong ? "border-t border-white/10 pt-2 font-semibold text-white" : "text-zinc-300"}`}>
      <span className="text-xs leading-snug sm:text-sm">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}
