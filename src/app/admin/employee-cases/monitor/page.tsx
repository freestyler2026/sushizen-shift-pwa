"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { RefreshCw, AlertCircle, CheckCircle, Plus, ChevronRight } from "lucide-react";
import { getAuth, getAuthHeaders, hasPermission, refreshAuthFromApi } from "@/lib/auth";
import {
  GLASS_CARD,
  PRIMARY_BUTTON,
  SMALL_BUTTON,
  INPUT_CLASS,
  T_PAGE_TITLE,
  T_SECTION,
  T_LABEL,
  T_BODY,
  T_CAPTION,
  TABLE_HEADER,
  TABLE_ROW,
  TABLE_CELL,
} from "@/lib/ui-tokens";
import SelectDark from "@/components/SelectDark";

/** Where every NTE case is, who has it, and whether it is late.
 *
 *  Owner, 2026-12-11: a request for a notice went in and nobody could tell what
 *  happened to it. 51 notices were open, 42 with no explanation, 9 explained and
 *  never decided, and the requests carried no owner and no due date. This page
 *  is the one place that answers "where is it now" for every case.
 *
 *  One of three people decides whether a notice goes out and names the HR
 *  person who issues it. Everyone else with the page sees the cases they
 *  reported, so a store manager can follow their own reports.
 *
 *  Deadlines count business days (Mon–Fri, public holidays excluded); the
 *  backend works them out, this page only shows them.
 */

type StageKey = "decide" | "issue" | "acknowledge" | "explain" | "close" | "approve" | "improve" | "review" | "formal";

type Stage = {
  key: StageKey;
  step: string;
  label: string;
  who: string;
  open: number;
  overdue: number;
  avg_days_waiting: number | null;
};

type Case = {
  kind: "request" | "notice" | "formal";
  id: string;
  request_id: string;
  nte_id: string;
  city: string;
  staff_name: string;
  branch: string;
  case_type: string;
  violation_code: string;
  reason: string;
  requested_by: string;
  source: string;
  stage: StageKey;
  step: string;
  stage_label: string;
  owner: string;
  since: string | null;
  due: string | null;
  days_waiting: number | null;
  days_overdue: number;
  overdue: boolean;
  // notices only
  acknowledged_at?: string | null;
  ack_method?: string;
  ack_witness?: string;
  explanation?: string;
  explain_due?: string | null;
  can_decide_now?: boolean;
  followups?: number;
  last_followup?: { at: string; by: string; note: string } | null;
  decision?: {
    outcome: string;
    label: string;
    detail: string;
    level: string;
    decided_by: string;
    suspension_days: number | null;
    suspension_from: string | null;
  } | null;
  returned_note?: string;
  // ⑥+ the formal (DOLE) case: in NTE v2, run on NTE Management
  formal?: {
    ir_id: string;
    ir_ref: string | null;
    case_id: string | null;
    nte_ref: string | null;
    status: string;
    from_decision: boolean;
  };
  // ⑦⑧ improvement period and the manager's review
  monitor?: {
    until: string | null;
    days: number | null;
    responsible: string;
    /** yuejim, 2026-12-18: one from HR watches it with the store */
    hr_responsible?: string;
    from?: string | null;
    attendance?: {
      from: string; to: string; synced_through: string | null; worked: number;
      late: { date: string; minutes: number }[]; absent: string[];
    } | null;
    notes?: { id: string; note: string; created_by: string; created_at: string }[];
    targets: string;
    round: number;
    review_result: string;
    review_label: string;
    review_note: string;
    review_by: string;
    returned_note: string;
  };
};

type Outcome = {
  key: string;
  label: string;
  hint: string;
  level: string;
  note_required: boolean;
  /** ⑦ "required" | "optional" | "" — whether an improvement period follows */
  monitor: string;
};

type Closed = {
  kind: "request" | "notice";
  id: string;
  city: string;
  staff_name: string;
  requested_by: string | null;
  status: string;
  outcome: string;
  note: string | null;
  closed_by: string | null;
  closed_at: string | null;
};

type Tally = { name: string; open: number; overdue: number };

type Monitor = {
  city: string;
  today: string;
  scope: "all" | "mine";
  can_decide: boolean;
  deadlines: Record<StageKey, number>;
  summary: { open: number; overdue: number; closed_30d: number };
  by_stage: Stage[];
  by_owner: Tally[];
  by_branch: Tally[];
  cash_drafts?: { count: number; oldest: string | null } | null;
  cases: Case[];
  /** Open cases of people marked SEPARATED: not counted, closed with one click. */
  left_cases?: Case[];
  closed: Closed[];
};

type Config = {
  can_decide: boolean;
  deciders: string[];
  assignees: string[];
  decisions: { key: string; label: string }[];
  outcomes: Outcome[];
  can_approve: string[];
  default_monitor_days: number;
  review_results: { key: string; label: string }[];
  can_approve_review: boolean;
};

type Draft = { decision: string; assigned_to: string; note: string };

const DUE_RULE: Record<StageKey, (d: Record<StageKey, number>) => string> = {
  decide: (d) => `Due ${d.decide} business day after the report`,
  issue: (d) => `Due ${d.issue} business days after it is assigned`,
  acknowledge: (d) => `Due ${d.acknowledge} business days after it is issued`,
  explain: (d) => `Due ${d.explain} business days after receipt`,
  close: (d) => `Due ${d.close} business days after the explanation (or once it is overdue)`,
  approve: (d) => `Due ${d.approve} business days after it is proposed`,
  improve: () => "The manager reviews it on the last day of the improvement period",
  review: (d) => `Due ${d.review} business days after the manager's review`,
  formal: () => "Each formal step has its own legal deadline (NTE Management)",
};

/** The notice as a PDF (yuejim, 2026-12-14): as written, with its receipt and record. */
async function downloadNotice(nteId: string, staffName: string): Promise<string> {
  const auth = getAuth();
  const res = await fetch(`/api/admin/nte/staff-records/${encodeURIComponent(nteId)}/letter`, {
    headers: (auth ? getAuthHeaders(auth) : {}) as Record<string, string>,
  });
  if (!res.ok) return `Could not make the PDF (${res.status}).`;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = `NTE_${staffName.replace(/[^A-Za-z0-9]+/g, "_")}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
  return "";
}

/** Issue Notice, opened on this request with its report in the form. */
const issueHref = (requestId: string) =>
  `/admin/employee-cases?tab=issue&request=${encodeURIComponent(requestId)}`;

const OUTCOME_LABEL: Record<string, string> = {
  COACHING: "Coaching only — no notice",
  RECORD_ONLY: "Record only — no notice",
  REJECT: "Rejected",
  RESOLVED: "Closed",
  WITHDRAWN: "Withdrawn",
  NO_ACTION: "No action — explanation accepted",
  VERBAL_WARNING: "Verbal warning",
  WRITTEN_WARNING: "Written warning",
  FINAL_WARNING: "Final written warning",
  SUSPENSION: "Suspension",
  DISMISSAL: "Dismissal process started",
  SEPARATED: "Closed — the employee has left",
};

const ACK_LABEL: Record<string, string> = {
  app: "signed in the app",
  paper: "signed a paper copy",
  refused: "refused to sign",
  hr_recorded: "answered HR in person",
  answered: "answered in the app",
};

const LEVEL_LABEL: Record<string, string> = { HR_MANAGER: "HR Manager", HQ: "HQ" };

function fmt(d: string | null | undefined): string {
  if (!d) return "—";
  const dt = new Date(`${d.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function LateBadge({ c }: { c: Case }) {
  if (!c.due) return <span className={T_CAPTION}>—</span>;
  if (c.overdue) {
    return (
      <span className="whitespace-nowrap rounded-md bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-300">
        {c.days_overdue} day{c.days_overdue === 1 ? "" : "s"} late
      </span>
    );
  }
  return <span className="whitespace-nowrap text-xs text-zinc-300">due {fmt(c.due)}</span>;
}

/** ④ receipt, ⑤ follow-up, ⑥ decision and approval for one notice. Shown to
 *  HR and HQ; a reporter sees only where it stands. */
function NoticeDetail({
  c,
  hr,
  me,
  outcomes,
  canApprove,
  reviewResults,
  canApproveReview,
  defaultDays,
  busy,
  post,
}: {
  c: Case;
  hr: boolean;
  me: string;
  outcomes: Outcome[];
  canApprove: string[];
  reviewResults: { key: string; label: string }[];
  canApproveReview: boolean;
  defaultDays: number;
  busy: string;
  post: (path: string, body: object, done: string) => Promise<unknown>;
}) {
  const base = `/api/admin/nte/staff-records/${c.nte_id}`;
  const [witness, setWitness] = useState("");
  const [follow, setFollow] = useState("");
  const [outcome, setOutcome] = useState("");
  const [detail, setDetail] = useState("");
  const [days, setDays] = useState("");
  const [from, setFrom] = useState("");
  const [backNote, setBackNote] = useState("");
  // ⑦ improvement period set with the decision
  const [mDays, setMDays] = useState(String(defaultDays || 7));
  const [mWho, setMWho] = useState("");
  const [mHr, setMHr] = useState(me || "");
  const [mTargets, setMTargets] = useState("");
  // An accepted explanation is closed unless HR asks for a period (2026-12-18).
  const [mSkip, setMSkip] = useState(false);
  const [pNote, setPNote] = useState("");
  // ⑧ the manager's review
  const [rResult, setRResult] = useState("");
  const [rNote, setRNote] = useState("");
  const [extend, setExtend] = useState("");
  const [record, setRecord] = useState<EmployeeRecord | null>(null);
  const o = outcomes.find((x) => x.key === outcome);
  const monitoring = !!o && (o.monitor === "required" || (o.monitor === "optional" && !mSkip));
  const ready =
    !!o &&
    (!o.note_required || !!detail.trim()) &&
    (o.key !== "SUSPENSION" || (!!days && !!from)) &&
    (!monitoring || (!!mDays && !!mWho.trim() && !!mHr.trim() && !!mTargets.trim()));
  const mine = (n?: string) => !!me && !!n && me.trim().toLowerCase() === n.trim().toLowerCase();
  const mayReview = hr || mine(c.monitor?.responsible) || mine(c.monitor?.hr_responsible);

  const loadRecord = async () => {
    const auth = getAuth();
    if (!auth) return;
    const res = await fetch(
      `/api/admin/nte/employee-record?name=${encodeURIComponent(c.staff_name)}&city=${c.city || "manila"}`,
      { headers: getAuthHeaders(auth) as Record<string, string>, cache: "no-store" }
    );
    if (res.ok) setRecord((await res.json()) as EmployeeRecord);
  };

  const status = c.acknowledged_at
    ? `Received ${fmt(c.acknowledged_at)} — ${ACK_LABEL[c.ack_method || ""] || c.ack_method}${
        c.ack_witness ? ` (witness: ${c.ack_witness})` : ""
      }`
    : "Not acknowledged yet";

  return (
    <div className="space-y-3" onClick={(e) => e.stopPropagation()}>
      <div className="grid gap-1 text-xs text-zinc-300 sm:grid-cols-2">
        <p>④ {status}</p>
        <p>
          ⑤ {c.explanation ? "Explanation received" : `Explanation due ${fmt(c.explain_due)}`}
          {c.followups ? ` · ${c.followups} follow-up${c.followups === 1 ? "" : "s"}` : ""}
        </p>
      </div>
      {c.explanation && (
        <p className="whitespace-pre-wrap rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-zinc-200">
          {c.explanation}
        </p>
      )}
      {c.last_followup && (
        <p className={T_CAPTION}>
          Last follow-up {fmt(c.last_followup.at)} by {c.last_followup.by}: {c.last_followup.note}
        </p>
      )}
      {c.returned_note && c.stage === "close" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2 text-xs text-amber-200">
          Sent back: {c.returned_note}
        </p>
      )}

      {hr && c.stage === "acknowledge" && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`${SMALL_BUTTON} text-xs`}
            disabled={!!busy}
            onClick={() => void post(`${base}/acknowledgment`, { method: "paper" }, `${c.staff_name}: paper copy signed.`)}
          >
            Signed a paper copy
          </button>
          <input
            className={`${INPUT_CLASS} w-44 text-xs`}
            placeholder="Witness name"
            value={witness}
            onChange={(e) => setWitness(e.target.value)}
          />
          <button
            type="button"
            className={`${SMALL_BUTTON} text-xs`}
            disabled={!!busy || !witness.trim()}
            onClick={() =>
              void post(`${base}/acknowledgment`, { method: "refused", witness }, `${c.staff_name}: refusal recorded.`)
            }
          >
            Refused to sign (witnessed)
          </button>
        </div>
      )}

      {hr && (c.stage === "acknowledge" || c.stage === "explain") && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${INPUT_CLASS} min-w-0 flex-1 text-xs`}
            placeholder="Follow-up — what was done (e.g. reminded at the store, answer promised Monday)"
            value={follow}
            onChange={(e) => setFollow(e.target.value)}
          />
          <button
            type="button"
            className={`${SMALL_BUTTON} text-xs`}
            disabled={!!busy || !follow.trim()}
            onClick={() => void post(`${base}/followups`, { note: follow }, "Follow-up saved.").then(() => setFollow(""))}
          >
            Save follow-up
          </button>
        </div>
      )}

      {hr && (c.stage === "close" || ((c.stage === "acknowledge" || c.stage === "explain") && c.can_decide_now)) && (
        <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3">
          <p className={T_LABEL}>⑥ Decision</p>
          {!c.explanation && (
            <p className={T_CAPTION}>The explanation is overdue — you can decide without it.</p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <SelectDark
              value={outcome}
              onChange={(v) => { setOutcome(v); setMSkip(v === "NO_ACTION"); }}
              options={[
                { value: "", label: "Choose the outcome…" },
                ...outcomes.map((x) => ({ value: x.key, label: `${x.label} — ${LEVEL_LABEL[x.level] || x.level}` })),
              ]}
            />
            <input
              className={INPUT_CLASS}
              placeholder={o?.note_required ? "What was decided and why (required)" : "Note (optional)"}
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
            />
          </div>
          {o?.key === "SUSPENSION" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                className={INPUT_CLASS}
                type="number"
                min={1}
                max={30}
                placeholder="Days of suspension"
                value={days}
                onChange={(e) => setDays(e.target.value)}
              />
              <input className={INPUT_CLASS} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
          )}
          {o && o.monitor && (
            <div className="space-y-2 rounded-lg border border-white/10 p-3">
              <p className={T_LABEL}>⑦ Improvement period</p>
              {o.monitor === "optional" && (
                <label className="flex items-center gap-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={!mSkip} onChange={(e) => setMSkip(!e.target.checked)} />
                  Watch whether it improves — HR and the store check it for a set period
                </label>
              )}
              {monitoring && (
                <>
                  <div className="grid gap-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
                    <input
                      className={INPUT_CLASS}
                      type="number"
                      min={1}
                      max={180}
                      placeholder="Days"
                      value={mDays}
                      onChange={(e) => setMDays(e.target.value)}
                    />
                    <span className={`${T_CAPTION} self-center`}>days, from the day the decision is approved</span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className={INPUT_CLASS}
                      list="nte-staff-names"
                      placeholder="Store: who watches it and reviews it at the end"
                      value={mWho}
                      onChange={(e) => setMWho(e.target.value)}
                    />
                    <input
                      className={INPUT_CLASS}
                      list="nte-staff-names"
                      placeholder="HR: who watches it with them"
                      value={mHr}
                      onChange={(e) => setMHr(e.target.value)}
                    />
                  </div>
                  <textarea
                    className={INPUT_CLASS}
                    rows={2}
                    placeholder="Improvement targets — what must change (e.g. on time for every shift for 2 weeks)"
                    value={mTargets}
                    onChange={(e) => setMTargets(e.target.value)}
                  />
                </>
              )}
            </div>
          )}
          {o && <p className={T_CAPTION}>{o.hint}</p>}
          <button
            type="button"
            className={`${PRIMARY_BUTTON} text-sm disabled:opacity-40`}
            disabled={!ready || !!busy}
            onClick={() =>
              void post(
                `${base}/decision`,
                {
                  outcome,
                  detail,
                  suspension_days: days ? Number(days) : null,
                  suspension_from: from,
                  monitor_days: monitoring ? Number(mDays) : null,
                  responsible: monitoring ? mWho : "",
                  hr_responsible: monitoring ? mHr : "",
                  targets: monitoring ? mTargets : "",
                },
                `${c.staff_name}: decision saved.`
              )
            }
          >
            Save decision
          </button>
        </div>
      )}

      {c.stage === "approve" && c.decision && (
        <div className="space-y-2 rounded-xl border border-violet-500/30 bg-violet-950/10 p-3">
          <p className="text-sm text-white">
            <span className="font-semibold">{c.decision.label}</span> proposed by {c.decision.decided_by}
            {c.decision.suspension_days
              ? ` · ${c.decision.suspension_days} day(s) from ${fmt(c.decision.suspension_from)}`
              : ""}
          </p>
          {c.decision.detail && <p className={`${T_CAPTION} whitespace-pre-wrap`}>{c.decision.detail}</p>}
          {canApprove.includes(c.decision.level) ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={`${PRIMARY_BUTTON} text-sm`}
                disabled={!!busy}
                onClick={() => void post(`${base}/decision/approve`, {}, `${c.staff_name}: decision approved and sent.`)}
              >
                Approve — close and tell the employee
              </button>
              <input
                className={`${INPUT_CLASS} min-w-0 flex-1 text-xs`}
                placeholder="Why it goes back (required)"
                value={backNote}
                onChange={(e) => setBackNote(e.target.value)}
              />
              <button
                type="button"
                className={`${SMALL_BUTTON} text-xs`}
                disabled={!!busy || !backNote.trim()}
                onClick={() => void post(`${base}/decision/return`, { note: backNote }, `${c.staff_name}: sent back to HR.`)}
              >
                Send back
              </button>
            </div>
          ) : (
            <p className={T_CAPTION}>Waiting for {LEVEL_LABEL[c.decision.level] || c.decision.level} to approve.</p>
          )}
        </div>
      )}

      {(c.stage === "improve" || c.stage === "review") && c.monitor && (
        <div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-950/10 p-3">
          <p className="text-sm text-white">
            <span className="font-semibold">{c.decision?.label}</span> · ⑦ improvement period
            {c.monitor.round > 1 ? ` (round ${c.monitor.round})` : ""}
            {c.monitor.from ? ` from ${fmt(c.monitor.from)}` : ""} until {fmt(c.monitor.until)}
          </p>
          <p className={T_CAPTION}>
            Watching: store — {c.monitor.responsible || "—"} · HR — {c.monitor.hr_responsible || "not named"}
          </p>
          <p className={`${T_CAPTION} whitespace-pre-wrap`}>Targets: {c.monitor.targets || "—"}</p>
          {/* What the attendance shows inside the period (payroll attendance, synced every few days). */}
          {c.monitor.attendance && (
            <div className="rounded-lg border border-white/10 bg-black/20 p-2 text-xs text-zinc-300" data-testid="period-attendance">
              <p>
                Attendance {fmt(c.monitor.attendance.from)} – {fmt(c.monitor.attendance.to)}:{" "}
                {c.monitor.attendance.worked} day(s) worked ·{" "}
                <span className={c.monitor.attendance.late.length ? "text-amber-300" : ""}>
                  late {c.monitor.attendance.late.length}×
                  {c.monitor.attendance.late.length
                    ? ` (${c.monitor.attendance.late.map((l) => `${fmt(l.date)} ${l.minutes}m`).join(", ")})`
                    : ""}
                </span>{" "}
                ·{" "}
                <span className={c.monitor.attendance.absent.length ? "text-red-300" : ""}>
                  unexcused absence {c.monitor.attendance.absent.length}
                  {c.monitor.attendance.absent.length ? ` (${c.monitor.attendance.absent.map(fmt).join(", ")})` : ""}
                </span>
              </p>
              {c.monitor.attendance.synced_through && (
                <p className="mt-0.5 text-[11px] text-zinc-500">Attendance synced through {fmt(c.monitor.attendance.synced_through)}.</p>
              )}
            </div>
          )}
          {/* What HR and the store saw during the period. */}
          <div className="space-y-1">
            <p className={T_LABEL}>Notes during the period</p>
            {(c.monitor.notes || []).length === 0 && <p className={T_CAPTION}>Nothing written yet.</p>}
            {(c.monitor.notes || []).map((n) => (
              <p key={n.id} className="text-xs text-zinc-300">
                <span className="text-zinc-500">{fmt(n.created_at)} · {n.created_by}:</span> {n.note}
              </p>
            ))}
            {mayReview && c.stage === "improve" && (
              <div className="flex gap-2">
                <input
                  className={`${INPUT_CLASS} min-w-0 flex-1 text-xs`}
                  placeholder="What you saw — e.g. on time all week; asleep again on 12/20"
                  value={pNote}
                  onChange={(e) => setPNote(e.target.value)}
                />
                <button
                  type="button"
                  className={`${SMALL_BUTTON} text-xs`}
                  disabled={!!busy || !pNote.trim()}
                  onClick={async () => {
                    if (await post(`${base}/followups`, { note: pNote }, `${c.staff_name}: note saved.`)) setPNote("");
                  }}
                >
                  Add note
                </button>
              </div>
            )}
          </div>
          {c.monitor.returned_note && c.stage === "improve" && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2 text-xs text-amber-200">
              Review sent back: {c.monitor.returned_note}
            </p>
          )}
          {c.stage === "improve" && mayReview && (
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
              <SelectDark
                value={rResult}
                onChange={setRResult}
                options={[{ value: "", label: "⑧ How did it go?" }, ...reviewResults.map((r) => ({ value: r.key, label: r.label }))]}
              />
              <input
                className={INPUT_CLASS}
                placeholder={rResult && rResult !== "IMPROVED" ? "What is still not right (required)" : "Note (optional)"}
                value={rNote}
                onChange={(e) => setRNote(e.target.value)}
              />
              <button
                type="button"
                className={`${PRIMARY_BUTTON} text-sm disabled:opacity-40`}
                disabled={!!busy || !rResult || (rResult !== "IMPROVED" && !rNote.trim())}
                onClick={() => void post(`${base}/review`, { result: rResult, note: rNote }, `${c.staff_name}: review saved.`)}
              >
                Save review
              </button>
            </div>
          )}
          {c.stage === "review" && (
            <>
              <p className="text-sm text-white">
                ⑧ {c.monitor.review_label} — by {c.monitor.review_by}
              </p>
              {c.monitor.review_note && <p className={`${T_CAPTION} whitespace-pre-wrap`}>{c.monitor.review_note}</p>}
              {canApproveReview ? (
                <div className="flex flex-wrap items-center gap-2">
                  {c.monitor.review_result === "PARTIAL" && (
                    <input
                      className={`${INPUT_CLASS} w-36 text-xs`}
                      type="number"
                      min={1}
                      placeholder={`Extend by ${c.monitor.days || 7} days`}
                      value={extend}
                      onChange={(e) => setExtend(e.target.value)}
                    />
                  )}
                  <button
                    type="button"
                    className={`${PRIMARY_BUTTON} text-sm`}
                    disabled={!!busy}
                    onClick={() =>
                      void post(
                        `${base}/review/approve`,
                        { extend_days: extend ? Number(extend) : null },
                        c.monitor?.review_result === "PARTIAL"
                          ? `${c.staff_name}: period extended.`
                          : c.monitor?.review_result === "NOT_IMPROVED"
                            ? `${c.staff_name}: closed — a new report is waiting for a decision.`
                            : `${c.staff_name}: case closed.`
                      )
                    }
                  >
                    Approve
                  </button>
                  <input
                    className={`${INPUT_CLASS} min-w-0 flex-1 text-xs`}
                    placeholder="Why it goes back (required)"
                    value={backNote}
                    onChange={(e) => setBackNote(e.target.value)}
                  />
                  <button
                    type="button"
                    className={`${SMALL_BUTTON} text-xs`}
                    disabled={!!busy || !backNote.trim()}
                    onClick={() => void post(`${base}/review/return`, { note: backNote }, `${c.staff_name}: review sent back.`)}
                  >
                    Send back
                  </button>
                </div>
              ) : (
                <p className={T_CAPTION}>Waiting for the HR Manager to approve.</p>
              )}
            </>
          )}
        </div>
      )}

      {hr && (
        <div>
          {!record ? (
            <button type="button" className={`${SMALL_BUTTON} text-xs`} onClick={() => void loadRecord()}>
              ⑨ {c.staff_name}&rsquo;s record
            </button>
          ) : (
            <div className="space-y-1 rounded-lg border border-white/10 p-3">
              <p className={T_LABEL}>
                ⑨ {record.staff_name}: {record.notices.length} notice{record.notices.length === 1 ? "" : "s"} ·{" "}
                −{record.points_last_180_days} evaluation point{record.points_last_180_days === 1 ? "" : "s"} (last{" "}
                {record.score_rules.window_days} days)
              </p>
              {record.notices.map((r) => (
                <p key={r.id} className={T_CAPTION}>
                  {fmt(r.issued_date)} · {r.case_type} · {r.decision_label || (r.status === "ACTIVE" ? "open" : r.status.toLowerCase())}
                  {(r.review_history || []).length
                    ? ` · review: ${(r.review_history || []).map((h) => h.result.toLowerCase().replace("_", " ")).join(", ")}`
                    : ""}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type EmployeeRecord = {
  staff_name: string;
  notices: {
    id: string;
    issued_date: string;
    case_type: string;
    status: string;
    decision_label: string;
    review_history: { result: string }[] | null;
  }[];
  points_last_180_days: number;
  score_rules: { window_days: number; cap: number };
};

export default function NteMonitorPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [city, setCity] = useState<"manila" | "dubai" | "all">("manila");
  const [staffNames, setStaffNames] = useState<string[]>([]);
  const [data, setData] = useState<Monitor | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [stageFilter, setStageFilter] = useState<StageKey | "">("");
  const [openRow, setOpenRow] = useState<string>("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState("");
  const [me, setMe] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const raw = getAuth();
      if (!raw?.hasSession && !raw?.accessToken) {
        router.replace("/login?next=/admin/employee-cases/monitor");
        return;
      }
      const resolved = (await refreshAuthFromApi(raw)) || raw;
      const role = String(resolved?.role || "").toUpperCase();
      const allowed =
        ["ADMIN", "HQ", "HR_MANAGER", "MANILA_MANAGEMENT", "MANILA_MANAGER"].includes(role) ||
        hasPermission("channel.admin.employee_cases.view", resolved);
      if (!allowed) {
        router.replace("/week");
        return;
      }
      if (!cancelled) {
        if (String(resolved?.city || "").toLowerCase() === "dubai") setCity("dubai");
        setMe(String(resolved?.staffName || ""));
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  const load = useCallback(async () => {
    const auth = getAuth();
    if (!auth) return;
    setLoading(true);
    setError("");
    try {
      const headers = getAuthHeaders(auth) as Record<string, string>;
      const [m, c] = await Promise.all([
        fetch(`/api/admin/cases/monitor?city=${city}`, { headers, cache: "no-store" }),
        fetch(`/api/admin/cases/triage-config`, { headers, cache: "no-store" }),
      ]);
      if (!m.ok) throw new Error(`Could not load the cases (${m.status})`);
      setData((await m.json()) as Monitor);
      if (c.ok) setConfig((await c.json()) as Config);
      // Names to pick who watches an improvement period (the server checks the roster).
      fetch(`/api/admin/staff_master/names?city=${city === "all" ? "manila" : city}&limit=300`, { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => { if (Array.isArray(d?.names)) setStaffNames([...d.names].sort()); })
        .catch(() => {});
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [city]);

  useEffect(() => {
    if (ready) void load();
  }, [ready, load]);

  const post = async (path: string, body: object, done: string): Promise<boolean> => {
    const auth = getAuth();
    if (!auth) return false;
    setBusy(path);
    setError("");
    setOk("");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { ...(getAuthHeaders(auth) as Record<string, string>), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((j as { detail?: string }).detail || `HTTP ${res.status}`);
      setOk(done);
      await load();
      return true;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy("");
    }
  };

  const draftOf = (id: string): Draft => drafts[id] || { decision: "NTE", assigned_to: "", note: "" };
  const setDraft = (id: string, patch: Partial<Draft>) =>
    setDrafts((d) => ({ ...d, [id]: { ...draftOf(id), ...patch } }));

  const decide = (c: Case) => {
    const d = draftOf(c.request_id);
    if (d.decision === "NTE" && !d.assigned_to) {
      setError("Choose the HR person who will issue the notice.");
      return;
    }
    if (d.decision === "REJECT" && !d.note.trim()) {
      setError("Say why the request is rejected — the person who filed it will read it.");
      return;
    }
    const label = config?.decisions.find((x) => x.key === d.decision)?.label || d.decision;
    void post(`/api/admin/cases/requests/${c.request_id}/triage`, d, `${c.staff_name}: ${label}.`).then((done) => {
      // Decided and handed to yourself: go straight to writing it (yuejim,
      // 2026-12-14 -- the case went to "Waiting to be issued" and the notice
      // had to be found again on another page).
      if (done && d.decision === "NTE" && d.assigned_to && d.assigned_to.trim().toLowerCase() === me.trim().toLowerCase()) {
        router.push(issueHref(c.request_id));
      }
    });
  };

  const all = data?.scope === "all";
  const canDecide = !!(data?.can_decide && config?.can_decide);
  const toDecide = useMemo(() => (data?.cases || []).filter((c) => c.stage === "decide"), [data]);
  const shown = useMemo(
    () =>
      (data?.cases || []).filter(
        (c) => (!stageFilter || c.stage === stageFilter) && !(canDecide && c.stage === "decide" && !stageFilter)
      ),
    [data, stageFilter, canDecide]
  );
  const assigneeOptions = [
    { value: "", label: "Who issues it…" },
    ...(config?.assignees || []).map((n) => ({ value: n, label: n })),
  ];

  if (!ready) return null;

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <datalist id="nte-staff-names">
        {staffNames.map((n) => <option key={n} value={n} />)}
      </datalist>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className={T_PAGE_TITLE}>{all || !data ? "NTE Cases" : "My NTE Reports"}</h2>
          <p className={`${T_BODY} mt-1 max-w-2xl`}>
            {all || !data
              ? "Every notice from report to close: which stage it is at, who has it, and whether it is past its deadline."
              : "The staff issues you reported: whether a notice went out, whether the employee has answered, and what was decided."}
          </p>
          <p className={`${T_CAPTION} mt-1`}>
            Deadlines count business days — Monday to Friday, public holidays excluded.
            {config?.deciders?.length ? ` Whether a notice goes out is decided by ${config.deciders.join(", ")}.` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {all && (
            <div className="flex overflow-hidden rounded-xl border border-white/10">
              {(["manila", "dubai", "all"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCity(c)}
                  className={`px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                    city === c ? "bg-white/15 text-white" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {c === "all" ? "Both" : c}
                </button>
              ))}
            </div>
          )}
          <Link href="/admin/employee-cases?tab=request" className={`${PRIMARY_BUTTON} flex items-center gap-1.5 text-sm`}>
            <Plus className="h-4 w-4" /> Report a staff issue
          </Link>
          <button type="button" onClick={() => void load()} className={`${SMALL_BUTTON} flex items-center gap-1.5`}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-950/20 px-4 py-3 text-sm text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {ok && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-4 py-3 text-sm text-emerald-300">
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0" /> {ok}
        </div>
      )}

      {data && (
        <>
          <p className={T_BODY}>
            <span className={data.summary.overdue ? "font-semibold text-red-300" : "font-semibold text-white"}>
              {data.summary.overdue} of {data.summary.open}
            </span>{" "}
            open case{data.summary.open === 1 ? "" : "s"} past the deadline · {data.summary.closed_30d} closed in the
            last 30 days
          </p>

          {!!data.cash_drafts?.count && (
            <Link
              href="/admin/employee-cases?tab=cash"
              className="block rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-sm text-amber-200 hover:bg-amber-950/30"
            >
              {data.cash_drafts.count} cash discrepancy draft{data.cash_drafts.count === 1 ? "" : "s"} not yet sent to
              a decision or dismissed{data.cash_drafts.oldest ? ` — oldest from ${fmt(data.cash_drafts.oldest)}` : ""}.
              Sending one makes it a report here. <ChevronRight className="inline h-4 w-4" />
            </Link>
          )}

          {/* People who have left are not late on anything (Keven, 2026-12-14). Marking
              them Separated closes their cases by itself; these are the ones left over
              from before that, or marked some other way. */}
          {!!data.left_cases?.length && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-zinc-300" data-testid="left-cases">
              <p className="mb-2">
                {data.left_cases.length} open case{data.left_cases.length === 1 ? "" : "s"} for people who have left —
                not counted above.
              </p>
              <div className="flex flex-wrap gap-2">
                {Array.from(new Set(data.left_cases.map((c) => `${c.city}|${c.staff_name}`))).map((k) => {
                  const [c0, n] = k.split("|");
                  return (
                    <button
                      key={k}
                      type="button"
                      disabled={!!busy}
                      className={`${SMALL_BUTTON} text-xs`}
                      onClick={() =>
                        void post("/api/admin/nte/close-for-separation", { staff_name: n, city: c0 || "manila" },
                          `${n}: cases closed — the employee has left.`)
                      }
                    >
                      Close {n}&rsquo;s cases — has left
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* The stages — click one to list only its cases */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {data.by_stage.map((s) => {
              const active = stageFilter === s.key;
              return (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setStageFilter(active ? "" : s.key)}
                  className={`${GLASS_CARD} space-y-1.5 p-4 text-left transition-colors ${
                    active ? "ring-1 ring-sky-400/60" : "hover:border-white/20"
                  }`}
                >
                  <p className={T_CAPTION}>
                    {s.step} · {s.who}
                  </p>
                  <p className={`${T_LABEL} text-white`}>{s.label}</p>
                  <p className="flex items-baseline gap-2">
                    <span className="text-2xl font-semibold tabular-nums text-white">{s.open}</span>
                    {s.overdue > 0 && (
                      <span className="text-sm font-semibold tabular-nums text-red-300">{s.overdue} late</span>
                    )}
                  </p>
                  <p className={T_CAPTION}>
                    {DUE_RULE[s.key](data.deadlines)}
                    {s.avg_days_waiting != null ? ` · waiting ${s.avg_days_waiting} days on average` : ""}
                  </p>
                </button>
              );
            })}
          </div>

          {/* ① Decide — only for the three who decide */}
          {canDecide && toDecide.length > 0 && !stageFilter && (
            <div className={`${GLASS_CARD} space-y-3 p-5`}>
              <div>
                <p className={T_SECTION}>① Decide ({toDecide.length})</p>
                <p className={T_CAPTION}>
                  Choose what happens to each report. With &ldquo;Issue a notice&rdquo;, name who issues it: it is due{" "}
                  {data.deadlines.issue} business days later. Nothing reaches the employee until it is issued.
                </p>
              </div>
              {toDecide.map((c) => {
                const d = draftOf(c.request_id);
                const path = `/api/admin/cases/requests/${c.request_id}/triage`;
                return (
                  <div key={c.id} className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className={`${T_BODY} font-semibold text-white`}>
                          {c.staff_name}
                          {c.branch ? <span className="ml-2 text-xs font-normal text-zinc-400">{c.branch}</span> : null}
                          {c.city && city === "all" ? (
                            <span className="ml-2 text-xs font-normal uppercase text-sky-300">{c.city}</span>
                          ) : null}
                        </p>
                        <p className={T_CAPTION}>
                          Reported by {c.requested_by || "—"} on {fmt(c.since)}
                          {c.violation_code ? ` · ${c.violation_code}` : ""}
                        </p>
                      </div>
                      <LateBadge c={c} />
                    </div>
                    <p className={`${T_CAPTION} whitespace-pre-wrap`}>{c.reason}</p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto]">
                      <SelectDark
                        value={d.decision}
                        onChange={(v) => setDraft(c.request_id, { decision: v })}
                        options={(config?.decisions || []).map((x) => ({ value: x.key, label: x.label }))}
                      />
                      {d.decision === "NTE" ? (
                        <SelectDark
                          value={d.assigned_to}
                          onChange={(v) => setDraft(c.request_id, { assigned_to: v })}
                          options={assigneeOptions}
                        />
                      ) : (
                        <div className="hidden sm:block" />
                      )}
                      <input
                        className={INPUT_CLASS}
                        placeholder={d.decision === "REJECT" ? "Why (required)" : "Note (optional)"}
                        value={d.note}
                        onChange={(e) => setDraft(c.request_id, { note: e.target.value })}
                      />
                      <button
                        type="button"
                        disabled={busy === path}
                        onClick={() => decide(c)}
                        className={`${PRIMARY_BUTTON} text-sm disabled:opacity-40`}
                      >
                        {busy === path ? "Saving…" : "Save decision"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Every open case */}
          <div className={`${GLASS_CARD} space-y-3 p-5`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className={T_SECTION}>
                {stageFilter
                  ? `${data.by_stage.find((s) => s.key === stageFilter)?.label} (${shown.length})`
                  : `Open cases (${shown.length})`}
              </p>
              {stageFilter && (
                <button type="button" className={`${SMALL_BUTTON} text-xs`} onClick={() => setStageFilter("")}>
                  Show every stage
                </button>
              )}
            </div>
            {shown.length === 0 ? (
              <p className={`${T_BODY} py-4 text-center`}>
                {loading ? "Loading…" : all ? "Nothing open here." : "You have no open reports."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className={TABLE_HEADER}>
                      <th className={`${TABLE_CELL} text-left`}>Employee</th>
                      <th className={`${TABLE_CELL} text-left`}>Stage</th>
                      <th className={`${TABLE_CELL} text-left`}>With</th>
                      <th className={`${TABLE_CELL} text-left`}>Since</th>
                      <th className={`${TABLE_CELL} text-left`}>Deadline</th>
                      <th className={`${TABLE_CELL} text-left`}>Reported by</th>
                      <th className={`${TABLE_CELL}`} />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((c) => {
                      const expanded = openRow === c.id;
                      const reassignPath = `/api/admin/cases/requests/${c.request_id}/reassign`;
                      return (
                        <Fragment key={c.id}>
                          <tr
                            className={`${TABLE_ROW} cursor-pointer`}
                            onClick={() => setOpenRow(expanded ? "" : c.id)}
                          >
                            <td className={TABLE_CELL}>
                              <span className="font-medium text-white">{c.staff_name}</span>
                              <span className="ml-2 text-xs text-zinc-400">
                                {[c.branch, city === "all" ? c.city : ""].filter(Boolean).join(" · ")}
                              </span>
                            </td>
                            <td className={TABLE_CELL}>
                              <span className="text-zinc-400">{c.step}</span> {c.stage_label}
                            </td>
                            <td className={TABLE_CELL}>
                              {c.owner === "Unassigned" ? <span className="text-amber-300">Unassigned</span> : c.owner || "—"}
                            </td>
                            <td className={`${TABLE_CELL} tabular-nums`}>
                              {fmt(c.since)}
                              {c.days_waiting != null && <span className="ml-1 text-xs text-zinc-400">({c.days_waiting}d)</span>}
                            </td>
                            <td className={TABLE_CELL}>
                              <LateBadge c={c} />
                            </td>
                            <td className={TABLE_CELL}>{c.requested_by || <span className="text-zinc-500">—</span>}</td>
                            <td className={`${TABLE_CELL} text-right`}>
                              <ChevronRight className={`inline h-4 w-4 text-zinc-500 transition-transform ${expanded ? "rotate-90" : ""}`} />
                            </td>
                          </tr>
                          {expanded && (
                            <tr className="border-b border-white/5">
                              <td colSpan={7} className="px-4 pb-4 pt-1">
                                {/* Stays in view when the table scrolls sideways on a phone. */}
                                <div className="sticky left-0 max-w-[calc(100vw-7.5rem)] space-y-3">
                                <p className={`${T_CAPTION} whitespace-pre-wrap`}>
                                  {c.violation_code ? `${c.violation_code} · ` : ""}
                                  {c.reason || "No reason on file."}
                                </p>
                                {c.kind === "formal" && c.formal && (
                                  <div className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-950/10 p-3 text-sm text-white">
                                    <p>
                                      {c.formal.from_decision ? "Dismissal decided — " : "Formal case already in the system — "}
                                      {c.formal.nte_ref || c.formal.ir_ref || "incident report"} is at{" "}
                                      <span className="font-semibold">{c.formal.status.replace(/_/g, " ").toLowerCase()}</span>.
                                    </p>
                                    <p className={T_CAPTION}>
                                      The hearing, the written decision and the notice of decision are done in NTE
                                      Management. This case closes here when the formal case ends.
                                    </p>
                                    {all && (
                                      <Link href="/admin/nte" className={`${SMALL_BUTTON} inline-block text-xs`}>
                                        Open NTE Management
                                      </Link>
                                    )}
                                  </div>
                                )}
                                {c.kind === "notice" && (
                                  <NoticeDetail
                                    c={c}
                                    hr={all}
                                    me={me}
                                    outcomes={config?.outcomes || []}
                                    canApprove={config?.can_approve || []}
                                    reviewResults={config?.review_results || []}
                                    canApproveReview={!!config?.can_approve_review}
                                    defaultDays={config?.default_monitor_days || 7}
                                    busy={busy}
                                    post={post}
                                  />
                                )}
                                <div className="flex flex-wrap items-center gap-2">
                                  {canDecide && c.stage === "issue" && c.request_id && (
                                    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                                      <span className={T_CAPTION}>Hand to</span>
                                      <div className="w-48">
                                        <SelectDark
                                          value=""
                                          onChange={(v) =>
                                            v && void post(reassignPath, { assigned_to: v }, `${c.staff_name}: now with ${v}.`)
                                          }
                                          options={assigneeOptions}
                                        />
                                      </div>
                                    </div>
                                  )}
                                  {all && c.kind !== "formal" && (
                                    <Link
                                      href={c.stage === "issue" && c.request_id
                                        ? issueHref(c.request_id)
                                        : "/admin/employee-cases?tab=history"}
                                      className={`${SMALL_BUTTON} text-xs`}
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {c.stage === "issue" ? "Write and issue the notice" : "Open in Case History"}
                                    </Link>
                                  )}
                                  {all && c.nte_id && c.kind === "notice" && (
                                    <button
                                      type="button"
                                      className={`${SMALL_BUTTON} text-xs`}
                                      data-testid="download-notice"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void downloadNotice(c.nte_id, c.staff_name).then((m) => m && setError(m));
                                      }}
                                    >
                                      Download NTE (PDF)
                                    </button>
                                  )}
                                </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Who has them, and where */}
          {all && (data.by_owner.length > 0 || data.by_branch.length > 0) && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {([
                ["With", data.by_owner],
                ["Store", data.by_branch],
              ] as [string, Tally[]][]).map(([title, rows]) => (
                <div key={title} className={`${GLASS_CARD} p-5`}>
                  <p className={`${T_SECTION} mb-2`}>By {title.toLowerCase()}</p>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className={TABLE_HEADER}>
                        <th className={`${TABLE_CELL} text-left`}>{title}</th>
                        <th className={`${TABLE_CELL} text-right`}>Open</th>
                        <th className={`${TABLE_CELL} text-right`}>Late</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.name} className={TABLE_ROW}>
                          <td className={TABLE_CELL}>{r.name}</td>
                          <td className={`${TABLE_CELL} text-right tabular-nums`}>{r.open}</td>
                          <td className={`${TABLE_CELL} text-right tabular-nums ${r.overdue ? "text-red-300" : ""}`}>
                            {r.overdue}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}

          {/* What was decided recently */}
          <div className={`${GLASS_CARD} space-y-2 p-5`}>
            <p className={T_SECTION}>Closed in the last 30 days ({data.closed.length})</p>
            {data.closed.length === 0 ? (
              <p className={T_CAPTION}>Nothing closed in the last 30 days.</p>
            ) : (
              <div className="divide-y divide-white/5">
                {data.closed.map((c) => (
                  <div key={`${c.kind}-${c.id}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className={`${T_BODY} text-white`}>
                        {c.staff_name}{" "}
                        <span className="text-xs text-zinc-400">
                          · {OUTCOME_LABEL[c.outcome] || c.outcome}
                          {c.closed_by ? ` by ${c.closed_by}` : ""}
                        </span>
                      </p>
                      {c.note && <p className={`${T_CAPTION} whitespace-pre-wrap`}>{c.note}</p>}
                    </div>
                    <span className={`${T_CAPTION} tabular-nums`}>{fmt(c.closed_at)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
