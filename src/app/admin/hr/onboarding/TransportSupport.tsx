"use client";

/**
 * New-hire transport support: PHP 2,000 after 14 clean days (yuejim / owner, 2026-12-17).
 *
 * Camilla checked each new hire's attendance by hand and paid the 2,000; from October
 * hiring outran her and some waited one or two months. The server judges the 14 days
 * from the payroll attendance and says who to pay; this is where the payment, or the
 * reason it does not apply, is recorded. Camilla and Peter are told on Discord when
 * somebody passes, and Yusuke and Peter every day once a payment is late.
 *
 * 2026-12-18 (Ayako / owner): no late arrival at all, one try only, and the ₱1,000
 * taken back for a breach comes off a Meal Allowance payout -- never the salary.
 */

import { useCallback, useEffect, useState } from "react";
import { apiGet, apiPost } from "@/lib/api";
import {
  BADGE_ERROR, BADGE_INFO, BADGE_SUCCESS, BADGE_WARNING, INPUT_COMPACT_CLASS, SMALL_BUTTON, T_CAPTION,
} from "@/lib/ui-tokens";

type Attempt = {
  n: number; start: string; end: string; due: string;
  state: "running" | "waiting_data" | "passed" | "failed"; day?: number;
  late_count?: number; late_minutes?: number; absences?: number; reasons?: string[];
};
type Rec = {
  staff_name: string; status: string; paid_on: string | null; method: string | null; reference: string | null;
  note: string; amount: number | null; recorded_by: string; recorded_at: string;
};
type Month = {
  key: "month1" | "month2"; label: string; start: string; end: string;
  state: "running" | "waiting_data" | "no_agreement" | "before_agreement" | "clean" | "breach" | "deducted" | "waived";
  detail?: string; reasons?: string[]; judged_from?: string;
  decision?: {
    status: string; amount: number | null; period_label: string | null; payout_month?: string | null;
    reason: string; decided_by: string;
  };
};
type Payout = { month: string; pay_date: string; label: string };
export type TsPerson = {
  staff_name: string; branch: string; hire_date: string | null; first_day: string | null;
  status: string; detail?: string; due?: string; days_overdue?: number; attempts: Attempt[]; record: Rec | null;
  months?: Month[]; left?: boolean; agreement_acknowledged_on?: string | null;
};
export type TsOverview = {
  today: string; synced_to: string | null; counts: Record<string, number>; people: TsPerson[];
  payouts?: Payout[]; agreement?: { id: number; title: string } | null;
  rules: { amount: number; summary: string; payer: string; follow_up: string[] };
};

// Most urgent first. The label is what a person reads; the key is the server's.
const GROUPS: { key: string; label: string; badge: string }[] = [
  { key: "overdue", label: "Late — pay and record now", badge: BADGE_ERROR },
  { key: "due", label: "Passed — pay within 2 days", badge: BADGE_WARNING },
  { key: "to_confirm", label: "Passed before the system — record whether it was paid", badge: BADGE_WARNING },
  { key: "waiting_data", label: "14 days done — waiting for payroll attendance", badge: BADGE_INFO },
  { key: "running", label: "In their 14 days", badge: BADGE_INFO },
  { key: "not_started", label: "No clock-in yet", badge: BADGE_INFO },
  { key: "not_eligible", label: "Did not pass the first 14 days", badge: BADGE_INFO },
  { key: "paid", label: "Paid", badge: BADGE_SUCCESS },
  { key: "not_applicable", label: "Does not apply", badge: BADGE_INFO },
];

const peso = (n: number) => `₱${n.toLocaleString("en-PH")}`;
const md = (s?: string | null) => (s ? s.slice(5) : "—");

function AttemptLine({ a }: { a: Attempt }) {
  const state =
    a.state === "passed" ? <span className="text-emerald-300">passed</span>
      : a.state === "failed" ? <span className="text-red-300">missed</span>
      : a.state === "running" ? <span className="text-sky-300">day {a.day} of 14</span>
      : <span className="text-zinc-400">waiting for attendance</span>;
  return (
    <p className="text-xs text-zinc-400">
      {a.n === 1 ? "First 14 days" : "Second try (before 2026-12-18)"} {md(a.start)}–{md(a.end)}: {state}
      {a.reasons && a.reasons.length > 0 && <span className="text-zinc-500"> — {a.reasons.join("; ")}</span>}
    </p>
  );
}

function PayForm({ person, today, onDone }: { person: TsPerson; today: string; onDone: (msg: string) => void }) {
  const passed = person.attempts.some((a) => a.state === "passed");
  const [mode, setMode] = useState<"" | "pay" | "na">("");
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr(""); setBusy(true);
    try {
      if (mode === "pay") {
        await apiPost("/api/admin/hr/onboarding/transport-support/pay",
          { staff_name: person.staff_name, paid_on: paidOn, method, reference, note });
        onDone(`Recorded: ${person.staff_name} paid`);
      } else {
        await apiPost("/api/admin/hr/onboarding/transport-support/not-applicable",
          { staff_name: person.staff_name, reason: note });
        onDone(`Recorded: does not apply to ${person.staff_name}`);
      }
      setMode("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (!mode) {
    return (
      <div className="flex flex-wrap gap-2">
        <button className={`${SMALL_BUTTON} text-emerald-300`} onClick={() => setMode("pay")}>Record payment</button>
        <button className={SMALL_BUTTON} onClick={() => setMode("na")}>Does not apply</button>
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-white/10 p-2" data-testid="ts-form">
      {mode === "pay" ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-zinc-400">Paid on
            <input type="date" className={`${INPUT_COMPACT_CLASS} ml-1`} value={paidOn} max={today}
              onChange={(e) => setPaidOn(e.target.value)} />
          </label>
          <label className="text-xs text-zinc-400">How
            <select className={`${INPUT_COMPACT_CLASS} ml-1`} value={method} onChange={(e) => setMethod(e.target.value)}
              aria-label="How it was paid">
              <option value="cash">Cash</option>
              <option value="gcash">GCash</option>
              <option value="bank">Bank</option>
            </select>
          </label>
          {method !== "cash" && (
            <input className={INPUT_COMPACT_CLASS} placeholder="Reference number" aria-label="Reference number"
              value={reference} onChange={(e) => setReference(e.target.value)} />
          )}
        </div>
      ) : (
        <p className="text-xs text-zinc-400" data-testid="ts-na-meal">
          Their first 14 days then get the Meal Allowance like anyone else, since no {peso(2000)} takes its place.
        </p>
      )}
      <input className={`${INPUT_COMPACT_CLASS} w-full`} aria-label="Note"
        placeholder={mode === "na" ? "Why it does not apply (for example: office staff, rehire)"
          : passed ? "Note (optional)" : "Why it was paid although the attendance does not pass"}
        value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-2">
        <button className={`${SMALL_BUTTON} text-emerald-300`} disabled={busy} onClick={() => void submit()}>
          {mode === "pay" ? `Save — ${peso(2000)} paid` : "Save"}
        </button>
        <button className={SMALL_BUTTON} onClick={() => { setMode(""); setErr(""); }}>Cancel</button>
      </div>
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  );
}

const MONTH_TEXT: Record<Month["state"], string> = {
  running: "running", waiting_data: "waiting for payroll attendance", no_agreement: "not applied — no agreement",
  before_agreement: "not applied — agreed after it", clean: "clean", breach: "breach — decide the ₱1,000",
  deducted: "₱1,000 deducted", waived: "not deducted",
};

function MonthLine({ p, m, payouts, onChanged }: { p: TsPerson; m: Month; payouts: Payout[]; onChanged: (msg: string) => void }) {
  const [mode, setMode] = useState<"" | "deduct" | "waive">("");
  const [payout, setPayout] = useState(payouts[0]?.month || "");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const colour = m.state === "breach" ? "text-red-300" : m.state === "clean" ? "text-emerald-300"
    : m.state === "deducted" ? "text-amber-300" : "text-zinc-400";

  async function post(path: string, body: Record<string, unknown>, done: string) {
    setErr(""); setBusy(true);
    try {
      await apiPost(path, { staff_name: p.staff_name, window: m.key, ...body });
      setMode("");
      onChanged(done);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-xs" data-testid={`ts-${m.key}`}>
      <p className="text-zinc-400">
        {m.label} {md(m.start)}–{md(m.end)}: <span className={colour}>{MONTH_TEXT[m.state]}</span>
        {m.reasons && m.reasons.length > 0 && <span className="text-zinc-500"> — {m.reasons.join("; ")}</span>}
        {m.detail && <span className="text-zinc-500"> — {m.detail}</span>}
        {m.decision && (
          <span className="text-zinc-500">
            {" "}— {m.decision.status === "deducted"
              ? (m.decision.payout_month ? `from the Meal Allowance of ${m.decision.payout_month}` : `in ${m.decision.period_label}`)
              : m.decision.reason} · {m.decision.decided_by}
          </span>
        )}
      </p>
      {m.state === "breach" && !mode && (
        <div className="mt-1 flex flex-wrap gap-2">
          <button className={`${SMALL_BUTTON} text-amber-300`} onClick={() => setMode("deduct")}>Deduct ₱1,000</button>
          <button className={SMALL_BUTTON} onClick={() => setMode("waive")}>Do not deduct</button>
        </div>
      )}
      {mode === "deduct" && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <select className={INPUT_COMPACT_CLASS} aria-label="Meal Allowance payout" value={payout} onChange={(e) => setPayout(e.target.value)}>
            {payouts.map((x) => <option key={x.month} value={x.month}>{x.label}</option>)}
          </select>
          <button className={`${SMALL_BUTTON} text-amber-300`} disabled={busy || !payout}
            onClick={() => void post("/api/admin/hr/onboarding/transport-support/deduction", { decision: "deduct", payout_month: payout },
              `₱1,000 comes off ${p.staff_name}'s Meal Allowance`)}>
            Take from Meal Allowance
          </button>
          <button className={SMALL_BUTTON} onClick={() => setMode("")}>Cancel</button>
        </div>
      )}
      {mode === "waive" && (
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input className={`${INPUT_COMPACT_CLASS} min-w-[16rem] flex-1`} aria-label="Why not deducted"
            placeholder="Why it is not deducted" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className={SMALL_BUTTON} disabled={busy}
            onClick={() => void post("/api/admin/hr/onboarding/transport-support/deduction", { decision: "waive", reason },
              `Not deducted: ${p.staff_name}`)}>
            Save
          </button>
          <button className={SMALL_BUTTON} onClick={() => setMode("")}>Cancel</button>
        </div>
      )}
      {(m.state === "deducted" || m.state === "waived") && (
        <button className={`${SMALL_BUTTON} mt-1 text-xs`} disabled={busy}
          onClick={() => { if (window.confirm(`Undo the ${m.label.toLowerCase()} decision for ${p.staff_name}?`)) {
            void post("/api/admin/hr/onboarding/transport-support/deduction/undo", {}, `Undone: ${p.staff_name} ${m.label.toLowerCase()}`);
          } }}>
          Undo decision
        </button>
      )}
      {err && <p className="text-red-400">{err}</p>}
    </div>
  );
}

function Row({ p, today, payouts, onChanged }: { p: TsPerson; today: string; payouts: Payout[]; onChanged: (msg: string) => void }) {
  const [err, setErr] = useState("");
  async function undo() {
    if (!window.confirm(`Undo the record for ${p.staff_name}?`)) return;
    setErr("");
    try {
      await apiPost("/api/admin/hr/onboarding/transport-support/undo", { staff_name: p.staff_name });
      onChanged(`Undone: ${p.staff_name}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }
  const recorded = p.status === "paid" || p.status === "not_applicable";
  return (
    <li className="space-y-1 py-3" data-testid="ts-row">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-white">
          {p.staff_name} <span className="text-xs text-zinc-500">{p.branch} · first clock-in {md(p.first_day)}</span>
        </p>
        {p.status === "overdue" && <span className={BADGE_ERROR}>{p.days_overdue} day{p.days_overdue === 1 ? "" : "s"} late</span>}
        {p.status === "due" && <span className={BADGE_WARNING}>Pay by {md(p.due)}</span>}
      </div>
      {p.attempts.map((a) => <AttemptLine key={a.n} a={a} />)}
      {p.status === "waiting_data" && <p className={T_CAPTION}>{p.detail}</p>}
      {p.record && (
        <p className="text-xs text-zinc-300">
          {p.record.status === "paid"
            ? `Paid ${peso(p.record.amount || 0)} on ${p.record.paid_on} by ${p.record.method}${p.record.reference ? ` (${p.record.reference})` : ""}`
            : "Does not apply"}
          {p.record.note ? ` — ${p.record.note}` : ""} · recorded by {p.record.recorded_by || "—"}
        </p>
      )}
      {p.left && <p className="text-xs text-amber-300">Has left — anything owed goes through final pay.</p>}
      {(p.months || []).map((m) => <MonthLine key={m.key} p={p} m={m} payouts={payouts} onChanged={onChanged} />)}
      {recorded ? (
        <button className={`${SMALL_BUTTON} text-xs`} onClick={() => void undo()}>Undo</button>
      ) : ["overdue", "due", "to_confirm", "not_eligible", "waiting_data", "running", "not_started"].includes(p.status) ? (
        <PayForm person={p} today={today} onDone={onChanged} />
      ) : null}
      {err && <p className="text-xs text-red-400">{err}</p>}
    </li>
  );
}

export default function TransportSupport({ city, onClose }: { city: string; onClose: () => void }) {
  const [data, setData] = useState<TsOverview | null>(null);
  const [err, setErr] = useState("");
  const [flash, setFlash] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await apiGet<TsOverview>(`/api/admin/hr/onboarding/transport-support?city=${encodeURIComponent(city)}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load");
    }
  }, [city]);
  useEffect(() => { void load(); }, [load]);

  function changed(msg: string) {
    setFlash(msg);
    void load();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <div className="h-full w-full max-w-2xl overflow-y-auto border-l border-white/10 bg-zinc-950 p-5" onClick={(e) => e.stopPropagation()}
        data-testid="transport-support">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Transport support · new hires</h2>
          <button className="text-sm text-zinc-400 hover:text-white" onClick={onClose}>Close</button>
        </div>
        {city !== "manila" ? (
          <p className={T_CAPTION}>This is for Manila new hires.</p>
        ) : (
          <>
            {err && <p className="mb-2 text-sm text-red-400">{err}</p>}
            {flash && <p className="mb-2 text-sm text-emerald-300">{flash}</p>}
            {!data && !err && <p className={T_CAPTION}>Loading…</p>}
            {data && (
              <div className="space-y-4">
                <div className="space-y-1">
                  <p className="text-sm text-zinc-300">{data.rules.summary}</p>
                  <p className={T_CAPTION}>
                    Judged from payroll attendance, synced to {data.synced_to || "—"}. {data.rules.payer} and{" "}
                    {data.rules.follow_up.at(-1)} are told on Discord when somebody passes; once a payment is late,{" "}
                    {data.rules.follow_up.join(" and ")} are told every day until it is recorded.
                  </p>
                  <p className={T_CAPTION}>
                    After it is paid, an unexcused absence, 3 late arrivals or more than 60 minutes late in the rest of
                    month 1, or in month 2, takes ₱1,000 back each time from the Meal Allowance (never the salary) — only
                    for someone who acknowledged the policy in Company Policies, and only from that day. Payroll decides
                    each one.
                  </p>
                  {!data.agreement && (
                    <p className="text-xs text-amber-300" data-testid="ts-no-agreement">
                      The Transport Support policy is not in Company Policies yet, so nothing can be taken back. Publish it
                      with &quot;Transport Support&quot; in the title and acknowledgement required.
                    </p>
                  )}
                </div>
                {GROUPS.map((g) => {
                  const people = data.people.filter((p) => p.status === g.key);
                  if (people.length === 0) return null;
                  return (
                    <section key={g.key} data-testid={`ts-group-${g.key}`}>
                      <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                        {g.label} <span className={g.badge}>{people.length}</span>
                      </h3>
                      <ul className="divide-y divide-white/5">
                        {people.map((p) => <Row key={p.staff_name} p={p} today={data.today} payouts={data.payouts || []} onChanged={changed} />)}
                      </ul>
                    </section>
                  );
                })}
                {data.people.length === 0 && <p className={T_CAPTION}>No new hires since October.</p>}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
