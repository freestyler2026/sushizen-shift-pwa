"use client";

/**
 * Break Monitor — who is on break right now, branch by branch, and the record.
 *
 * Yusuke Uejima, 2026-12-08: Over Breaks at CK and Paranaque were found after
 * the fact, from 90- and 120-minute breaks. This page shows them while they
 * happen: elapsed time against the day's allowance, returns waiting for the
 * person in charge, how many are on break at once, returns pressed outside
 * the store. The back office reads it (owner, 2026-12-08); HR and management
 * can close a break nobody could confirm, and set who confirms returns.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, Clock, MapPinOff, RefreshCw, Save, Settings2, ShieldCheck, Users } from "lucide-react";
import SelectDark from "@/components/SelectDark";
import { getAuth, getAuthHeaders } from "@/lib/auth";
import { subscribeBreakPush } from "@/lib/break-push";
import { GLASS_CARD, INPUT_CLASS, PRIMARY_BUTTON, SECONDARY_BUTTON, T_PAGE_TITLE, T_SECTION, TAB_ACTIVE, TAB_INACTIVE } from "@/lib/ui-tokens";

type State = "ok" | "soon" | "due" | "over" | "serious" | "pending";

interface OnBreak {
  break_id: string; staff_name: string; break_in_at: string; elapsed_min: number;
  allowance_min: number; state: State; return_requested_at: string | null;
  pending_min: number | null; unconfirmed: boolean; outside: boolean; dist_m: number | null;
  start_unconfirmed?: boolean; start_confirmed_by?: string | null; start_earlier_min?: number | null;
  start_pressed_at?: string | null;
}
interface Branch {
  branch_code: string; on_shift: number; on_break: OnBreak[]; on_break_count: number;
  cap: number | null; over_cap: boolean; approval_required: boolean; start_approval_required?: boolean;
}
interface OverRow {
  break_id: string; staff_name: string; branch_code: string; work_date: string; break_in_at: string;
  break_out_at: string; minutes: number; allowance_min: number; over_min: number; serious: boolean;
  end_basis: string | null; approved_by: string | null;
}
interface EventRow {
  id: number; break_id: string | null; branch_code: string; staff_name: string; kind: string;
  detail: Record<string, unknown>; created_at: string;
}
interface Live {
  now: string; shift_date: string; branches: Branch[]; overbreaks_today: OverRow[]; events: EventRow[];
  can_resolve: boolean; can_edit_settings: boolean;
  alerts_last_checked?: string | null; alerts_error?: string | null;
  rules: { tolerance_min: number; grace_min: number; serious_over_min: number };
}
interface UnconfirmedStart {
  break_id: string; staff_name: string; branch_code: string; work_date: string; pressed_at: string;
  break_out_at: string | null; minutes: number;
}
interface History {
  from: string; to: string; overbreaks: OverRow[]; repeat: { staff_name: string; times: number }[]; events: EventRow[];
  unconfirmed_starts?: UnconfirmedStart[];
}
interface ApproverRow { branch_code: string; weekday: number | null; start_hour: number; end_hour: number; primary_staff: string; secondary_staff: string }
interface SettingsData {
  can_edit: boolean;
  branches: { branch_code: string; approval_required: boolean; start_approval_required: boolean; max_on_break: number | null; cap_mode: string; updated_by?: string | null }[];
  approvers: ApproverRow[]; extra_recipients: string[]; recipients: string[];
  /** The city's staff plus HQ and HR wherever they are registered. */
  people?: string[];
  rules: { grace_min: number; tolerance_min: number; serious_over_min: number; default_break_min: number; start_earlier_max_min?: number };
}

const STATE_STYLE: Record<State, { chip: string; label: string }> = {
  ok:      { chip: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200", label: "on break" },
  soon:    { chip: "border-amber-400/40 bg-amber-400/10 text-amber-200", label: "10 min left" },
  due:     { chip: "border-orange-500/50 bg-orange-500/15 text-orange-200", label: "time is up" },
  over:    { chip: "border-red-500/60 bg-red-500/20 text-red-100", label: "Over Break" },
  serious: { chip: "border-red-400 bg-red-700/50 text-white", label: "serious" },
  pending: { chip: "border-sky-400/50 bg-sky-500/15 text-sky-100", label: "waiting for PIC" },
};
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// Times in the branch's own city, not the viewer's: HQ reads Manila from Dubai.
const CITY_TZ: Record<string, string> = { manila: "Asia/Manila", dubai: "Asia/Dubai" };
let viewTz = "Asia/Manila";
const hm = (iso: string | null) =>
  (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: viewTz }) : "—");
const EVENT_LABEL: Record<string, string> = {
  outside: "Return pressed outside the store", alert65: "Over Break alert", alert90: "Serious Over Break",
  concurrency: "Started a break over the branch's limit", resolved: "Closed by hand",
  start_moved: "Start moved back by the PIC", start_unconfirmed: "Break start not confirmed",
  no_location: "Confirmed with the phone's location off",
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const a = getAuth();
  const res = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(a ? getAuthHeaders(a) : {}), ...(init?.headers || {}) } });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j as { detail?: string }).detail || `Request failed (${res.status})`);
  return j as T;
}

export default function BreakMonitorPage() {
  const [tab, setTab] = useState<"live" | "history" | "settings">("live");
  // Manila first (owner, 2026-12-08). A constant, not the signed-in city: read
  // from the browser it differs from the server render (React #418).
  const [city, setCity] = useState<string>("manila");
  viewTz = CITY_TZ[city] || "Asia/Manila";
  const [alertsMsg, setAlertsMsg] = useState("");
  return (
    <div className="min-h-screen bg-gradient-to-br from-zinc-950 via-zinc-900 to-zinc-950 p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className={T_PAGE_TITLE}>Break Monitor</h1>
            <p className="mt-1 text-xs text-zinc-400">Who is on break now, against the day&rsquo;s allowance. Returns are confirmed by the person in charge.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SelectDark className="max-w-[130px]" value={city} onChange={setCity}
              options={[{ value: "manila", label: "Manila" }, { value: "dubai", label: "Dubai" }]} />
            <button type="button" className={`${SECONDARY_BUTTON} flex items-center gap-1.5 text-xs`}
              onClick={() => void subscribeBreakPush().then((r) => setAlertsMsg(
                r === "on" ? "Break alerts are on for this device." :
                r === "denied" ? "Notifications are blocked for this site in the browser settings." :
                r === "unsupported" ? "This browser cannot receive alerts." : "Could not turn alerts on."))}>
              <BellRing className="h-3.5 w-3.5" />Get alerts on this device
            </button>
          </div>
        </div>
        {alertsMsg && <p role="status" className="text-xs text-zinc-400">{alertsMsg}</p>}
        <div className="flex gap-2">
          {(["live", "history", "settings"] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} className={tab === t ? TAB_ACTIVE : TAB_INACTIVE}>
              {t === "live" ? "Now" : t === "history" ? "Record" : "Settings"}
            </button>
          ))}
        </div>
        {tab === "live" && <LiveTab city={city} />}
        {tab === "history" && <HistoryTab city={city} />}
        {tab === "settings" && <SettingsTab city={city} />}
      </div>
    </div>
  );
}

// ── Now ────────────────────────────────────────────────────────────────────

function LiveTab({ city }: { city: string }) {
  const [data, setData] = useState<Live | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { setData(await call<Live>(`/api/admin/breaks/live?city=${city}`)); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load."); }
  }, [city]);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20000);
    return () => clearInterval(id);
  }, [load]);

  async function resolve(b: OnBreak, at: "request" | "now") {
    const note = window.prompt(`Close ${b.staff_name}'s break ${at === "request" ? `at the request (${hm(b.return_requested_at)})` : "now"}. Why could nobody confirm it?`);
    if (!note || !note.trim()) return;
    setBusy(b.break_id);
    try { await call(`/api/admin/breaks/${b.break_id}/resolve`, { method: "POST", body: JSON.stringify({ at, note }) }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not close it."); }
    finally { setBusy(""); }
  }

  if (!data && !error) return <div className={`${GLASS_CARD} py-10 text-center text-zinc-500`}>Loading…</div>;
  return (
    <div className="space-y-5">
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
      {data && (
        <>
          <div className="flex items-center justify-between text-[11px] text-zinc-500">
            <span>
              Updated {hm(data.now)} · refreshes every 20 s ·{" "}
              {(() => {
                // The alerts run once a minute on the server. Say so when they
                // have not, rather than let a quiet board look like a calm one.
                const last = data.alerts_last_checked ? new Date(data.alerts_last_checked).getTime() : 0;
                const stale = !last || new Date(data.now).getTime() - last > 3 * 60_000;
                return stale
                  ? <span data-testid="alerts-stale" className="text-red-300">alerts not running{data.alerts_error ? ` (${data.alerts_error})` : ""}</span>
                  : <span>alerts checked {hm(data.alerts_last_checked ?? null)}</span>;
              })()}
            </span>
            <button type="button" onClick={() => void load()} className="flex items-center gap-1 hover:text-zinc-300"><RefreshCw className="h-3 w-3" />Refresh</button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {data.branches.map((b) => (
              <div key={b.branch_code} data-testid={`branch-${b.branch_code}`} className={`${GLASS_CARD} p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-white">{b.branch_code}</h2>
                    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-500"><Users className="h-3 w-3" />{b.on_shift} clocked in</p>
                  </div>
                  <div className="text-right">
                    <p className={`text-2xl font-semibold tabular-nums ${b.over_cap ? "text-red-300" : "text-white"}`}>
                      {b.on_break_count}<span className="text-sm text-zinc-500">{b.cap ? ` / ${b.cap}` : ""}</span>
                    </p>
                    <p className="text-[11px] text-zinc-500">on break{b.cap ? " (limit)" : ""}</p>
                  </div>
                </div>
                {!b.approval_required && !b.start_approval_required && (
                  <p className="mt-2 text-[11px] text-zinc-500">QR not switched on — staff start and end their own break.</p>
                )}
                {!b.approval_required && b.start_approval_required && (
                  <p className="mt-2 text-[11px] text-zinc-500">QR start on, QR return off — staff end their own break.</p>
                )}
                {b.approval_required && !b.start_approval_required && (
                  <p className="mt-2 text-[11px] text-zinc-500">QR return on, QR start off — the start is not confirmed.</p>
                )}
                <div className="mt-3 space-y-2">
                  {b.on_break.length === 0 && <p className="text-xs text-zinc-600">Nobody on break.</p>}
                  {b.on_break.map((p) => (
                    <div key={p.break_id} className={`rounded-xl border px-3 py-2 ${STATE_STYLE[p.state].chip}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{p.staff_name}</span>
                        <span className="flex items-center gap-1 text-sm font-semibold tabular-nums">
                          <Clock className="h-3.5 w-3.5" />{p.elapsed_min}<span className="text-xs font-normal opacity-70">/ {p.allowance_min} min</span>
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] opacity-80">
                        <span>since {hm(p.break_in_at)}</span>
                        <span>{STATE_STYLE[p.state].label}</span>
                        {p.return_requested_at && <span>asked to return {hm(p.return_requested_at)} ({p.pending_min} min ago)</span>}
                        {p.outside && <span className="flex items-center gap-0.5"><MapPinOff className="h-3 w-3" />{p.dist_m} m from store</span>}
                        {p.start_unconfirmed && <span data-testid="start-unconfirmed" className="font-semibold text-amber-200">start not confirmed</span>}
                        {!p.start_unconfirmed && p.start_confirmed_by && (
                          <span>start confirmed by {p.start_confirmed_by}{p.start_earlier_min ? ` (moved back ${p.start_earlier_min} min from ${hm(p.start_pressed_at ?? null)})` : ""}</span>
                        )}
                      </div>
                      {p.unconfirmed && data.can_resolve && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          <span className="text-[11px] text-sky-200">Nobody confirmed in {data.rules.grace_min} min.</span>
                          <button type="button" disabled={busy === p.break_id} onClick={() => void resolve(p, "request")}
                            className="rounded-lg border border-white/20 px-2 py-0.5 text-[11px] hover:bg-white/10">Close at request</button>
                          <button type="button" disabled={busy === p.break_id} onClick={() => void resolve(p, "now")}
                            className="rounded-lg border border-white/20 px-2 py-0.5 text-[11px] hover:bg-white/10">Close now</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className={`${GLASS_CARD} p-4`}>
            <h3 className={T_SECTION}>Over Breaks today</h3>
            <p className="mt-0.5 text-[11px] text-zinc-500">More than the allowance + {data.rules.tolerance_min} min (65 on a 60-minute day). Serious at +{data.rules.serious_over_min}.</p>
            <OverTable rows={data.overbreaks_today} empty="None today." />
          </div>
          {data.events.length > 0 && (
            <div className={`${GLASS_CARD} p-4`}>
              <h3 className={T_SECTION}>Today&rsquo;s alerts</h3>
              <EventList rows={data.events} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function OverTable({ rows, empty }: { rows: OverRow[]; empty: string }) {
  if (!rows.length) return <p className="mt-3 text-xs text-zinc-600">{empty}</p>;
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-500">
            <th className="px-2 py-1.5">Date</th><th className="px-2 py-1.5">Staff</th><th className="px-2 py-1.5">Branch</th>
            <th className="px-2 py-1.5 text-right">Break</th><th className="px-2 py-1.5 text-right">Over</th><th className="px-2 py-1.5">Ended by</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.break_id} className="border-t border-white/5">
              <td className="px-2 py-1.5 text-xs text-zinc-400">{String(r.work_date).slice(5, 10)}</td>
              <td className="px-2 py-1.5 text-zinc-100">{r.staff_name}</td>
              <td className="px-2 py-1.5 text-xs text-zinc-400">{r.branch_code}</td>
              <td className="px-2 py-1.5 text-right tabular-nums text-zinc-300">{hm(r.break_in_at)}–{hm(r.break_out_at)} · {r.minutes}</td>
              <td className={`px-2 py-1.5 text-right font-semibold tabular-nums ${r.serious ? "text-red-300" : "text-amber-300"}`}>+{r.over_min}</td>
              <td className="px-2 py-1.5 text-xs text-zinc-400">
                {r.end_basis === "request" || r.end_basis === "approval" ? `QR · ${r.approved_by}` :
                 r.end_basis === "resolved" ? `by hand · ${r.approved_by}` : "own Break Out"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EventList({ rows }: { rows: EventRow[] }) {
  return (
    <ul className="mt-3 space-y-1.5">
      {rows.map((e) => (
        <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
          <span className="tabular-nums text-zinc-500">{new Date(e.created_at).toLocaleString([], { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: viewTz })}</span>
          <span className="text-zinc-200">{e.staff_name}</span>
          <span className="text-zinc-500">{e.branch_code}</span>
          <span className={e.kind === "outside" || e.kind === "alert90" ? "text-red-300" : "text-amber-300"}>{EVENT_LABEL[e.kind] || e.kind}</span>
          {typeof e.detail?.dist_m === "number" && <span className="text-zinc-500">{String(e.detail.dist_m)} m away</span>}
          {typeof e.detail?.elapsed_min === "number" && <span className="text-zinc-500">{String(e.detail.elapsed_min)} min</span>}
          {typeof e.detail?.note === "string" && <span className="text-zinc-500">“{String(e.detail.note)}”</span>}
          {typeof e.detail?.earlier_min === "number" && e.detail.earlier_min > 0 && (
            <span className="text-zinc-500">{String(e.detail.earlier_min)} min earlier than pressed, by {String(e.detail.by ?? "")}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

// ── Record ─────────────────────────────────────────────────────────────────

interface DayBreak {
  break_id: string; staff_name: string; branch_code: string;
  break_in_at: string; break_out_at: string | null; on_break: boolean;
  minutes: number; allowance_min: number; over_min: number; over: boolean; ended_at_clock_out?: boolean;
  start_qr: boolean; start_confirmed_by: string | null; start_earlier_min: number | null; start_no_location: boolean;
  approved_by: string | null; end_basis: string | null; approve_no_location: boolean;
  out_outside: boolean | null; out_dist_m: number | null;
}
interface DayData { date: string; today: string; breaks: DayBreak[] }

const BASIS_LABEL: Record<string, string> = { self: "self", resolved: "closed by hand" };

/**
 * Every break of one day, ended or not (Yusuke Uejima, 2026-12-11: once
 * someone pressed Break Out their break left the board and could not be
 * looked up).
 */
function DayList({ city }: { city: string }) {
  const [date, setDate] = useState("");
  const [data, setData] = useState<DayData | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setData(null); setError("");
    call<DayData>(`/api/admin/breaks/day?city=${city}${date ? `&date=${date}` : ""}`).then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [city, date]);
  const byBranch = useMemo(() => {
    const m = new Map<string, DayBreak[]>();
    for (const b of data?.breaks ?? []) m.set(b.branch_code, [...(m.get(b.branch_code) ?? []), b]);
    return [...m.entries()];
  }, [data]);
  const shown = date || data?.date || "";
  return (
    <div className={`${GLASS_CARD} p-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={T_SECTION}>Breaks on {data && shown === data.today ? `today (${shown.slice(5)})` : shown.slice(5) || "…"}</h3>
        <input type="date" aria-label="Day" className={`${INPUT_CLASS} max-w-[170px]`} value={shown}
          max={data?.today} onChange={(e) => setDate(e.target.value)} />
      </div>
      <p className="mt-0.5 text-[11px] text-zinc-500">Everyone&rsquo;s Break In and Break Out for the day, including breaks that have ended. Back office is not listed.</p>
      {error && <p className="mt-3 text-xs text-red-300">{error}</p>}
      {!data && !error && <p className="mt-3 text-xs text-zinc-600">Loading…</p>}
      {data && data.breaks.length === 0 && <p className="mt-3 text-xs text-zinc-600">No breaks recorded on this day.</p>}
      {byBranch.map(([branch, rows]) => (
        <div key={branch} className="mt-4">
          <p className="text-xs font-semibold text-zinc-300">{branch} <span className="font-normal text-zinc-500">· {rows.length}</span></p>
          <div className="mt-1.5 overflow-x-auto">
            <table className="w-full min-w-[560px] text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wide text-zinc-500">
                  <th className="py-1 pr-2 font-medium">Name</th>
                  <th className="py-1 pr-2 font-medium">In</th>
                  <th className="py-1 pr-2 font-medium">Out</th>
                  <th className="py-1 pr-2 text-right font-medium">Min</th>
                  <th className="py-1 pr-2 font-medium">Start confirmed</th>
                  <th className="py-1 font-medium">Return confirmed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.break_id} data-testid="day-break" className={`border-t border-white/5 ${b.over ? "text-red-200" : "text-zinc-300"}`}>
                    <td className="py-1.5 pr-2">{b.staff_name}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{hm(b.break_in_at)}</td>
                    <td className="py-1.5 pr-2 tabular-nums">{b.on_break ? <span className="text-amber-300">on break</span> : hm(b.break_out_at)}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {b.minutes}
                      {b.over && <span className="ml-1 rounded bg-red-500/20 px-1 text-[10px] text-red-200">+{b.over_min}</span>}
                    </td>
                    <td className="py-1.5 pr-2 text-zinc-400">
                      {b.start_confirmed_by ? (
                        <span className="inline-flex items-center gap-1">
                          {b.start_confirmed_by}
                          {!!b.start_earlier_min && <span className="text-amber-300">−{b.start_earlier_min}m</span>}
                          {b.start_no_location && <span role="img" aria-label="location off" title="Confirmed with the phone's location off"><MapPinOff className="h-3 w-3 text-amber-300" /></span>}
                        </span>
                      ) : b.start_qr ? <span className="text-amber-300">not confirmed</span> : "—"}
                    </td>
                    <td className="py-1.5 text-zinc-400">
                      {b.approved_by && b.end_basis !== "resolved" ? (
                        <span className="inline-flex items-center gap-1">
                          {b.approved_by}
                          {b.approve_no_location && <span role="img" aria-label="location off" title="Confirmed with the phone's location off"><MapPinOff className="h-3 w-3 text-amber-300" /></span>}
                        </span>
                      ) : b.end_basis ? (BASIS_LABEL[b.end_basis] ?? b.end_basis) : "—"}
                      {b.out_outside && <span className="ml-1 text-amber-300">· pressed {b.out_dist_m} m away</span>}
                      {b.ended_at_clock_out && <span className="ml-1 text-amber-300">· ended at clock-out (Break Out not pressed)</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {byBranch.length > 0 && (
        <p className="mt-3 flex items-center gap-1 text-[10px] text-zinc-600">
          Red: over the allowance + tolerance. <MapPinOff className="h-3 w-3" /> confirmed with the phone&rsquo;s location off.
        </p>
      )}
    </div>
  );
}

function HistoryTab({ city }: { city: string }) {
  const [days, setDays] = useState("14");
  const [data, setData] = useState<History | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setData(null);
    call<History>(`/api/admin/breaks/history?city=${city}&days=${days}`).then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load."));
  }, [city, days]);
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <SelectDark className="max-w-[160px]" value={days} onChange={setDays}
          options={[{ value: "7", label: "Last 7 days" }, { value: "14", label: "Last 14 days" }, { value: "30", label: "Last 30 days" }]} />
      </div>
      <DayList city={city} />
      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
      {!data ? <div className={`${GLASS_CARD} py-10 text-center text-zinc-500`}>Loading…</div> : (
        <>
          {data.repeat.length > 0 && (
            <div className={`${GLASS_CARD} p-4`}>
              <h3 className={T_SECTION}>Twice or more</h3>
              <p className="mt-0.5 text-[11px] text-zinc-500">The second Over Break in a calendar month drafts an NTE for HR to review (nothing is issued by itself).</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {data.repeat.map((r) => (
                  <span key={r.staff_name} className="rounded-full border border-red-500/40 bg-red-500/10 px-3 py-1 text-xs text-red-200">{r.staff_name} · {r.times}</span>
                ))}
              </div>
            </div>
          )}
          <div className={`${GLASS_CARD} p-4`}>
            <h3 className={T_SECTION}>Over Breaks {data.from.slice(5)} – {data.to.slice(5)}</h3>
            <OverTable rows={[...data.overbreaks].reverse()} empty="No Over Breaks in this period." />
          </div>
          {(data.unconfirmed_starts?.length ?? 0) > 0 && (
            <div className={`${GLASS_CARD} p-4`}>
              <h3 className={T_SECTION}>Break starts nobody confirmed</h3>
              <p className="mt-0.5 text-[11px] text-zinc-500">At branches with QR start on: Break In was pressed but no PIC scanned the start QR. The break counts from the press.</p>
              <ul className="mt-3 space-y-1.5">
                {data.unconfirmed_starts!.map((u) => (
                  <li key={u.break_id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <span className="tabular-nums text-zinc-500">{String(u.work_date).slice(5, 10)}</span>
                    <span className="text-zinc-200">{u.staff_name}</span>
                    <span className="text-zinc-500">{u.branch_code}</span>
                    <span className="text-amber-300">pressed {hm(u.pressed_at)}</span>
                    <span className="text-zinc-500">{u.break_out_at ? `ended ${hm(u.break_out_at)} · ${u.minutes} min` : "still on break"}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className={`${GLASS_CARD} p-4`}>
            <h3 className={T_SECTION}>Returns outside the store, starts moved back, breaks over the limit, closed by hand, confirmed with location off</h3>
            {data.events.length ? <EventList rows={data.events} /> : <p className="mt-3 text-xs text-zinc-600">Nothing recorded.</p>}
          </div>
        </>
      )}
    </div>
  );
}

// ── Settings ───────────────────────────────────────────────────────────────

function SettingsTab({ city }: { city: string }) {
  const [data, setData] = useState<SettingsData | null>(null);
  const [rows, setRows] = useState<ApproverRow[]>([]);
  const [branches, setBranches] = useState<SettingsData["branches"]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [adding, setAdding] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await call<SettingsData>(`/api/admin/breaks/settings?city=${city}`);
      setData(d); setBranches(d.branches);
      setRows(d.approvers.map((a) => ({ ...a, primary_staff: a.primary_staff || "", secondary_staff: a.secondary_staff || "" })));
      setExtra(d.extra_recipients); setError("");
      // The city's staff plus HQ and HR wherever they are registered: Yusuke
      // Uejima is on Dubai's list and could not find himself on Manila's.
      if (d.people?.length) setNames(d.people);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load."); }
  }, [city]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    call<{ names?: string[] }>(`/api/staff/names?city=${city}`)
      .then((d) => setNames((prev) => (prev.length ? prev : d.names || []))).catch(() => {});
  }, [city]);

  function addRecipient() {
    const typed = adding.trim();
    if (!typed) return;
    const match = names.find((n) => n.toLowerCase() === typed.toLowerCase());
    if (!match) { setError(`"${typed}" is not on the staff list. Pick a name from the suggestions.`); return; }
    setError("");
    setExtra((p) => (p.some((n) => n.toLowerCase() === match.toLowerCase()) ? p : [...p, match]));
    setAdding("");
  }

  const branchCodes = useMemo(() => branches.map((b) => b.branch_code), [branches]);
  const edit = !!data?.can_edit;

  async function save() {
    setSaving(true); setMsg(""); setError("");
    try {
      const d = await call<SettingsData>(`/api/admin/breaks/settings?city=${city}`, {
        method: "PUT",
        body: JSON.stringify({
          branches,
          approvers: rows.filter((r) => r.primary_staff.trim() || r.secondary_staff.trim()),
          // A name typed but not yet added is still meant: keep it.
          extra_recipients: (() => {
            const t = adding.trim().toLowerCase();
            const m = t ? names.find((n) => n.toLowerCase() === t) : undefined;
            return m && !extra.includes(m) ? [...extra, m] : extra;
          })(),
        }),
      });
      setData(d); setBranches(d.branches); setExtra(d.extra_recipients); setAdding(""); setMsg("Saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setSaving(false); }
  }

  if (!data) return error ? <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>
    : <div className={`${GLASS_CARD} py-10 text-center text-zinc-500`}>Loading…</div>;

  return (
    <div className="space-y-5">
      <datalist id="break-staff-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
      {!edit && <p className="text-xs text-zinc-500">Read only — HR or management change these.</p>}

      <div className={`${GLASS_CARD} p-4`}>
        <h3 className={`${T_SECTION} flex items-center gap-2`}><ShieldCheck className="h-4 w-4" />Branches</h3>
        <p className="mt-0.5 text-[11px] text-zinc-500">
          QR start on: after Break In the phone shows a QR and the person in charge scans it; they see when it was pressed and,
          if the person was already on break, move the start back (up to {data.rules.start_earlier_max_min ?? 60} min).
          QR return on: staff cannot end their own break; the person in charge scans their QR. Confirmed within {data.rules.grace_min} min,
          the break ends at the request. Limit: how many may be on break at once — over it, a warning is shown and recorded.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-wide text-zinc-500">
              <th className="px-2 py-1.5">Branch</th><th className="px-2 py-1.5">QR start</th><th className="px-2 py-1.5">QR return</th><th className="px-2 py-1.5">On break at once (limit)</th>
            </tr></thead>
            <tbody>
              {branches.map((b, i) => (
                <tr key={b.branch_code} className="border-t border-white/5">
                  <td className="px-2 py-2 text-zinc-100">{b.branch_code}</td>
                  <td className="px-2 py-2">
                    <label className="flex items-center gap-2 text-xs text-zinc-300">
                      <input type="checkbox" disabled={!edit} checked={!!b.start_approval_required}
                        aria-label={`QR start at ${b.branch_code}`}
                        onChange={(e) => setBranches((p) => p.map((x, j) => j === i ? { ...x, start_approval_required: e.target.checked } : x))}
                        className="h-4 w-4 accent-amber-500" />
                      {b.start_approval_required ? "On" : "Off"}
                    </label>
                  </td>
                  <td className="px-2 py-2">
                    <label className="flex items-center gap-2 text-xs text-zinc-300">
                      <input type="checkbox" disabled={!edit} checked={b.approval_required}
                        aria-label={`QR return at ${b.branch_code}`}
                        onChange={(e) => setBranches((p) => p.map((x, j) => j === i ? { ...x, approval_required: e.target.checked } : x))}
                        className="h-4 w-4 accent-amber-500" />
                      {b.approval_required ? "On" : "Off"}
                    </label>
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min={1} disabled={!edit} value={b.max_on_break ?? ""} placeholder="no limit"
                      aria-label={`Break limit at ${b.branch_code}`}
                      onChange={(e) => setBranches((p) => p.map((x, j) => j === i ? { ...x, max_on_break: e.target.value === "" ? null : Number(e.target.value) } : x))}
                      className={`${INPUT_CLASS} w-28`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className={`${GLASS_CARD} p-4`}>
        <h3 className={`${T_SECTION} flex items-center gap-2`}><Settings2 className="h-4 w-4" />Who confirms returns</h3>
        <p className="mt-0.5 text-[11px] text-zinc-500">
          Primary first, then Secondary. Anyone rostered as PIC / MGR on shift can also confirm. Nobody confirms their own
          return — the other approver does. An approver must be clocked in.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-wide text-zinc-500">
              <th className="px-2 py-1.5">Branch</th><th className="px-2 py-1.5">Day</th><th className="px-2 py-1.5">From</th>
              <th className="px-2 py-1.5">To</th><th className="px-2 py-1.5">Primary</th><th className="px-2 py-1.5">Secondary</th><th />
            </tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-white/5">
                  <td className="px-2 py-1.5">
                    <select disabled={!edit} value={r.branch_code} aria-label="Branch" className={`${INPUT_CLASS} w-24`}
                      onChange={(e) => setRows((p) => p.map((x, j) => j === i ? { ...x, branch_code: e.target.value } : x))}>
                      {branchCodes.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    <select disabled={!edit} value={r.weekday == null ? "all" : String(r.weekday)} aria-label="Day" className={`${INPUT_CLASS} w-28`}
                      onChange={(e) => setRows((p) => p.map((x, j) => j === i ? { ...x, weekday: e.target.value === "all" ? null : Number(e.target.value) } : x))}>
                      <option value="all">Every day</option>
                      {WEEKDAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}
                    </select>
                  </td>
                  {(["start_hour", "end_hour"] as const).map((f) => (
                    <td key={f} className="px-2 py-1.5">
                      <input type="number" min={0} max={24} step={0.5} disabled={!edit} value={r[f]} aria-label={f === "start_hour" ? "From hour" : "To hour"}
                        onChange={(e) => setRows((p) => p.map((x, j) => j === i ? { ...x, [f]: Number(e.target.value) } : x))}
                        className={`${INPUT_CLASS} w-20`} />
                    </td>
                  ))}
                  {(["primary_staff", "secondary_staff"] as const).map((f) => (
                    <td key={f} className="px-2 py-1.5">
                      <input list="break-staff-names" disabled={!edit} value={r[f]} aria-label={f === "primary_staff" ? "Primary" : "Secondary"}
                        onChange={(e) => setRows((p) => p.map((x, j) => j === i ? { ...x, [f]: e.target.value } : x))}
                        className={`${INPUT_CLASS} w-48`} />
                    </td>
                  ))}
                  <td className="px-2 py-1.5">
                    {edit && <button type="button" onClick={() => setRows((p) => p.filter((_, j) => j !== i))}
                      className="text-xs text-zinc-500 hover:text-red-300">Remove</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {edit && (
          <button type="button" className={`${SECONDARY_BUTTON} mt-3 text-xs`}
            onClick={() => setRows((p) => [...p, { branch_code: branchCodes[0] || "", weekday: null, start_hour: 0, end_hour: 24, primary_staff: "", secondary_staff: "" }])}>
            + Add a time band
          </button>
        )}
      </div>

      <div className={`${GLASS_CARD} p-4`}>
        <h3 className={T_SECTION}>Who hears about Over Breaks</h3>
        <p className="mt-0.5 text-[11px] text-zinc-500">
          At +{data.rules.tolerance_min} min (65) and +{data.rules.serious_over_min} (90), and when a return is pressed outside the store.
          HR and the back office always; add anyone else here. Each person turns alerts on with &ldquo;Get alerts on this device&rdquo;.
        </p>
        <p className="mt-2 text-xs text-zinc-300">Now: {data.recipients.join(", ") || "nobody"}</p>
        <p className="mt-3 text-[11px] uppercase tracking-wide text-zinc-500">Also tell</p>
        <div className="mt-1.5 flex flex-wrap gap-2" data-testid="extra-recipients">
          {extra.length === 0 && <span className="text-xs text-zinc-600">Nobody added.</span>}
          {extra.map((n) => (
            <span key={n} className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-zinc-200">
              {n}
              {edit && (
                <button type="button" aria-label={`Remove ${n}`} onClick={() => setExtra((p) => p.filter((x) => x !== n))}
                  className="text-zinc-500 hover:text-red-300">×</button>
              )}
            </span>
          ))}
        </div>
        {edit && (
          <div className="mt-2 flex flex-wrap gap-2">
            <input value={adding} onChange={(e) => setAdding(e.target.value)} list="break-staff-names"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addRecipient(); } }}
              placeholder="Type a name, e.g. Yusuke Uejima" aria-label="Add a person to tell"
              className={`${INPUT_CLASS} min-w-0 flex-1`} />
            <button type="button" onClick={addRecipient} className={`${SECONDARY_BUTTON} text-xs`}>Add</button>
          </div>
        )}
        {edit && <p className="mt-1.5 text-[11px] text-zinc-500">Then press Save settings.</p>}
      </div>

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
      {msg && <div role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm text-emerald-300">✓ {msg}</div>}
      {edit && (
        <button type="button" onClick={() => void save()} disabled={saving} className={`${PRIMARY_BUTTON} flex items-center gap-2`}>
          <Save className="h-4 w-4" />{saving ? "Saving…" : "Save settings"}
        </button>
      )}
    </div>
  );
}
