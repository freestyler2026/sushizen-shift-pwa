"use client";

/**
 * Hiring requests: HQ and Manila Management ask for a hire, HQ approves, HR
 * recruits (owner, 2026-12-11).
 *
 * Before this, only HR and the back office could raise a requisition, the
 * "requested by" box was typed by hand, and a requisition was only open or
 * closed -- nobody could tell a request HR had not seen from one it was working
 * on. Here the requester is taken from the login, a request from management
 * waits for HQ (replacements too), HQ's own go straight to HR, and everyone who
 * may see it sees how far it has got. Counts only: candidates' names and
 * details stay on HR's board.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, Plus, Users, XCircle } from "lucide-react";
import ModalScrim from "@/components/ModalScrim";
import StaffNamePicker from "@/components/StaffNamePicker";
import { getAuth, getAuthHeaders } from "@/lib/auth";
import {
  GLASS_CARD, INPUT_CLASS, PRIMARY_BUTTON, SECONDARY_BUTTON, SELECT_CLASS, TEXTAREA_CLASS,
  T_CAPTION, T_LABEL, T_SECTION,
} from "@/lib/ui-tokens";

export type HiringRequest = {
  id: string; branch: string; position: string; reason: string; reason_label: string;
  resigned_staff_name: string | null; openings: number; priority: string;
  target_start_date: string | null; days_to_target: number | null;
  status: "pending_approval" | "open" | "closed" | "rejected" | "cancelled" | string;
  status_label: string; requested_by: string | null; requested_by_role: string | null;
  via_request: boolean; approved_by: string | null; approved_at: string | null;
  approval_note: string | null; notes: string | null; created_at: string;
  candidates: number; interviewed: number; at_offer: number; hired: number; remaining: number;
  close_reason?: string | null; close_note?: string | null; closed_by?: string | null;
};
type ListResponse = {
  can_request: boolean; can_approve: boolean; me: string; branches: string[];
  /** HR Manager / HQ close an open request: filled, or no longer needed (2026-12-14). */
  can_close?: boolean;
  reasons: Record<string, string>; requests: HiringRequest[];
};

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const a = getAuth();
  const res = await fetch(path, {
    ...init, credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", ...(a ? getAuthHeaders(a) : {}), ...(init?.headers || {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j as { detail?: string }).detail || `Request failed (${res.status})`);
  return j as T;
}

const day = (iso: string | null) => (iso ? String(iso).slice(0, 10) : "—");

export default function HiringRequests({ onPending }: { onPending?: (n: number) => void }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState("");
  const [rejecting, setRejecting] = useState<HiringRequest | null>(null);
  const [closing, setClosing] = useState<HiringRequest | null>(null);
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await call<ListResponse>("/api/admin/hr/hiring-requests?city=manila");
      setData(d); setError("");
      onPending?.(d.requests.filter((r) => r.status === "pending_approval").length);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load."); }
  }, [onPending]);
  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => {
    const rs = data?.requests || [];
    return {
      pending: rs.filter((r) => r.status === "pending_approval"),
      open: rs.filter((r) => r.status === "open"),
      done: rs.filter((r) => !["pending_approval", "open"].includes(r.status)),
    };
  }, [data]);

  async function act(r: HiringRequest, what: "approve" | "withdraw") {
    setBusy(r.id); setMsg(""); setError("");
    try {
      await call(`/api/admin/hr/hiring-requests/${r.id}/${what}`, { method: "POST", body: "{}" });
      setMsg(what === "approve" ? `Approved — ${r.position} at ${r.branch} is now with HR.` : "Withdrawn.");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(""); }
  }

  if (!data) {
    return error
      ? <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>
      : <div className={`${GLASS_CARD} py-10 text-center text-zinc-500`}>Loading…</div>;
  }

  return (
    <div className="space-y-5" data-testid="hiring-requests">
      <div className={`${GLASS_CARD} flex flex-wrap items-center justify-between gap-3 p-4`}>
        <div className="min-w-0">
          <h2 className={T_SECTION}>Hiring requests</h2>
          <p className={`${T_CAPTION} mt-0.5`}>
            HQ and Manila Management ask here. A request from management waits for HQ approval; an HQ request goes
            straight to HR. HR recruits against it, and the progress shows below.
          </p>
        </div>
        {data.can_request ? (
          <button type="button" className={`${PRIMARY_BUTTON} flex items-center gap-1.5`} onClick={() => setShowForm(true)}>
            <Plus className="h-4 w-4" />Request a hire
          </button>
        ) : (
          <p className="text-xs text-zinc-500">Requests are raised by HQ or Manila Management.</p>
        )}
      </div>

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</div>}
      {msg && <div role="status" className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-sm text-emerald-300">✓ {msg}</div>}

      <Section title="Waiting for HQ approval" icon={<Clock className="h-4 w-4 text-amber-300" />} count={groups.pending.length}
        empty="Nothing waiting for HQ.">
        {groups.pending.map((r) => (
          <RequestRow key={r.id} r={r}>
            {data.can_approve && (
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy === r.id} onClick={() => void act(r, "approve")}
                  className={`${PRIMARY_BUTTON} text-xs`}>Approve — send to HR</button>
                <button type="button" disabled={busy === r.id} onClick={() => setRejecting(r)}
                  className={`${SECONDARY_BUTTON} text-xs`}>Decline…</button>
              </div>
            )}
            {!data.can_approve && (r.requested_by || "").toLowerCase() === data.me.toLowerCase() && (
              <button type="button" disabled={busy === r.id} onClick={() => void act(r, "withdraw")}
                className="mt-3 text-xs text-zinc-500 hover:text-red-300">Withdraw this request</button>
            )}
          </RequestRow>
        ))}
      </Section>

      <Section title="HR is recruiting" icon={<Users className="h-4 w-4 text-sky-300" />} count={groups.open.length}
        empty="No open hiring requests.">
        {groups.open.map((r) => (
          <RequestRow key={r.id} r={r}>
            {/* Seven of nine open since June-August with nothing happening and no
                way to close them (yuejim, 2026-12-14). */}
            {data.can_close && (
              <button type="button" onClick={() => setClosing(r)} data-testid={`close-req-${r.id}`}
                className={`${SECONDARY_BUTTON} mt-3 text-xs`}>Close this request…</button>
            )}
          </RequestRow>
        ))}
      </Section>

      {groups.done.length > 0 && (
        <div>
          <button type="button" className="text-xs text-zinc-400 hover:text-zinc-200" onClick={() => setShowDone((v) => !v)}>
            {showDone ? "Hide" : "Show"} finished in the last 60 days ({groups.done.length})
          </button>
          {showDone && (
            <div className="mt-3 space-y-2">
              {groups.done.map((r) => <RequestRow key={r.id} r={r} />)}
            </div>
          )}
        </div>
      )}

      {showForm && (
        <RequestForm branches={data.branches} reasons={data.reasons} isHq={data.can_approve}
          onClose={() => setShowForm(false)}
          onSaved={(status) => {
            setShowForm(false);
            setMsg(status === "open" ? "Sent to HR." : "Sent — waiting for HQ approval.");
            void load();
          }} />
      )}
      {closing && (
        <CloseForm r={closing} onClose={() => setClosing(null)}
          onDone={(label) => { setClosing(null); setMsg(`Closed — ${label}. Candidates already in the pipeline stay on the board.`); void load(); }} />
      )}
      {rejecting && (
        <DeclineForm r={rejecting} onClose={() => setRejecting(null)}
          onDone={() => { setRejecting(null); setMsg("Declined. The requester sees your reason."); void load(); }} />
      )}
    </div>
  );
}

function Section({ title, icon, count, empty, children }: {
  title: string; icon: React.ReactNode; count: number; empty: string; children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className={`${T_SECTION} mb-2 flex items-center gap-2`}>{icon}{title}
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] tabular-nums text-zinc-300">{count}</span>
      </h3>
      {count === 0 ? <p className="text-xs text-zinc-600">{empty}</p> : <div className="space-y-2">{children}</div>}
    </div>
  );
}

function RequestRow({ r, children }: { r: HiringRequest; children?: React.ReactNode }) {
  const late = r.status === "open" && r.days_to_target !== null && r.days_to_target < 0;
  const tone = r.status === "rejected" ? "border-red-500/25" : r.status === "pending_approval" ? "border-amber-400/30"
    : late ? "border-red-500/30" : "border-white/10";
  return (
    <div className={`${GLASS_CARD} ${tone} p-4`} data-testid={`hire-req-${r.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-white">
            {r.position} <span className="font-normal text-zinc-400">× {r.openings}</span>
            {r.priority === "urgent" && <span className="ml-2 rounded-full bg-red-500/20 px-2 py-0.5 text-[11px] text-red-200">Urgent</span>}
          </p>
          <p className="mt-0.5 text-xs text-zinc-400">
            {r.branch} · {r.reason_label}{r.resigned_staff_name ? ` — ${r.resigned_staff_name}` : ""}
            {" · "}needed by <span className={late ? "font-semibold text-red-300" : ""}>{day(r.target_start_date)}</span>
            {late && " (past)"}
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
          r.status === "open" ? "bg-sky-500/15 text-sky-200" : r.status === "pending_approval" ? "bg-amber-500/15 text-amber-200"
          : r.status === "closed" ? "bg-emerald-500/15 text-emerald-200" : "bg-white/10 text-zinc-300"}`}>
          {r.status_label}
        </span>
      </div>
      {r.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">{r.notes}</p>}
      {(r.status === "open" || r.status === "closed") && (
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400 tabular-nums">
          <span>{r.candidates} candidate{r.candidates === 1 ? "" : "s"}</span>
          <span>{r.interviewed} interviewed</span>
          <span>{r.at_offer} at offer</span>
          <span className="text-emerald-300">{r.hired} of {r.openings} hired</span>
        </p>
      )}
      <p className="mt-2 text-[11px] text-zinc-500">
        Asked by {r.requested_by || "—"} on {day(r.created_at)}
        {r.approved_by && r.status !== "pending_approval" && (
          <> · {r.status === "rejected" ? "declined" : "approved"} by {r.approved_by} on {day(r.approved_at)}</>
        )}
        {!r.via_request && " · raised by HR"}
      </p>
      {r.status === "rejected" && r.approval_note && (
        <p className="mt-1 flex items-start gap-1 text-xs text-red-300"><XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{r.approval_note}</p>
      )}
      {r.status === "closed" && r.close_reason && (
        <p className="mt-1 text-xs text-zinc-400">
          Closed by {r.closed_by || "—"}{r.close_note ? `: ${r.close_note}` : ""}
        </p>
      )}
      {r.status === "open" && r.approval_note && (
        <p className="mt-1 flex items-start gap-1 text-xs text-emerald-300"><CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />{r.approval_note}</p>
      )}
      {children}
    </div>
  );
}

function RequestForm({ branches, reasons, isHq, onClose, onSaved }: {
  branches: string[]; reasons: Record<string, string>; isHq: boolean;
  onClose: () => void; onSaved: (status: string) => void;
}) {
  const [f, setF] = useState({
    branch: "", position: "", reason: "replacement", resigned_staff_name: "", openings: "1",
    target_start_date: "", priority: "normal", notes: "",
  });
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));

  async function save() {
    setSaving(true); setErr("");
    try {
      const j = await call<{ status: string }>("/api/admin/hr/hiring-requests", {
        method: "POST", body: JSON.stringify({ ...f, city: "manila", openings: Number(f.openings || 1) }),
      });
      onSaved(j.status);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not send."); }
    finally { setSaving(false); }
  }

  return (
    <ModalScrim className="bg-black/60">
      <div className={`${GLASS_CARD} mx-auto my-4 w-full max-w-lg space-y-4 p-6`} role="dialog" aria-label="Request a hire">
        <div>
          <p className={T_SECTION}>Request a hire</p>
          <p className={`${T_CAPTION} mt-1`}>
            {isHq ? "From HQ, this goes straight to HR." : "This waits for HQ approval, then goes to HR."}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className={T_LABEL}>Branch *</span>
            <select className={`${SELECT_CLASS} mt-1 w-full`} value={f.branch} aria-label="Branch"
              onChange={(e) => set("branch", e.target.value)}>
              <option value="">Select…</option>
              {branches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={T_LABEL}>How many *</span>
            <input type="number" min={1} max={20} className={`${INPUT_CLASS} mt-1`} value={f.openings} aria-label="How many"
              onChange={(e) => set("openings", e.target.value)} />
          </label>
          <label className="col-span-2 block">
            <span className={T_LABEL}>Position *</span>
            <input className={`${INPUT_CLASS} mt-1`} value={f.position} placeholder="e.g. Kitchen staff, Service crew, Payroll officer"
              aria-label="Position" onChange={(e) => set("position", e.target.value)} />
          </label>
          <label className="col-span-2 block">
            <span className={T_LABEL}>Why *</span>
            <select className={`${SELECT_CLASS} mt-1 w-full`} value={f.reason} aria-label="Why"
              onChange={(e) => set("reason", e.target.value)}>
              {Object.entries(reasons).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {f.reason === "replacement" && (
            <div className="col-span-2">
              <span className={T_LABEL}>Who left (or is leaving) *</span>
              <StaffNamePicker city="manila" includeSeparated employeesOnly value={f.resigned_staff_name}
                onChange={(v) => set("resigned_staff_name", v)} aria-label="Who left" className={`${SELECT_CLASS} mt-1 w-full`} />
            </div>
          )}
          <label className="block">
            <span className={T_LABEL}>Needed by *</span>
            <input type="date" className={`${INPUT_CLASS} mt-1`} value={f.target_start_date} aria-label="Needed by"
              onChange={(e) => set("target_start_date", e.target.value)} />
          </label>
          <label className="block">
            <span className={T_LABEL}>Priority</span>
            <select className={`${SELECT_CLASS} mt-1 w-full`} value={f.priority} aria-label="Priority"
              onChange={(e) => set("priority", e.target.value)}>
              <option value="normal">Normal</option>
              <option value="urgent">Urgent</option>
            </select>
          </label>
          <label className="col-span-2 block">
            <span className={T_LABEL}>{f.reason === "new_hire" ? "Why the extra headcount is needed *" : "Anything HR should know"}</span>
            <textarea rows={3} className={`${TEXTAREA_CLASS} mt-1`} value={f.notes} aria-label="Notes"
              placeholder={f.reason === "new_hire" ? "e.g. weekend sales up 20%, two stations short at lunch" : "Shift, skills, language…"}
              onChange={(e) => set("notes", e.target.value)} />
          </label>
        </div>
        {err && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={PRIMARY_BUTTON} onClick={() => void save()} disabled={saving}>
            {saving ? "Sending…" : isHq ? "Send to HR" : "Send for HQ approval"}
          </button>
        </div>
      </div>
    </ModalScrim>
  );
}

function DeclineForm({ r, onClose, onDone }: { r: HiringRequest; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true); setErr("");
    try {
      await call(`/api/admin/hr/hiring-requests/${r.id}/reject`, { method: "POST", body: JSON.stringify({ note }) });
      onDone();
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); }
    finally { setSaving(false); }
  }
  return (
    <ModalScrim className="bg-black/60">
      <div className={`${GLASS_CARD} mx-auto my-4 w-full max-w-md space-y-3 p-6`} role="dialog" aria-label="Decline request">
        <p className={T_SECTION}>Decline: {r.position} × {r.openings} ({r.branch})</p>
        <label className="block">
          <span className={T_LABEL}>Why (the requester sees this) *</span>
          <textarea rows={3} className={`${TEXTAREA_CLASS} mt-1`} value={note} aria-label="Reason"
            onChange={(e) => setNote(e.target.value)} />
        </label>
        {err && <p className="text-sm text-red-300">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={PRIMARY_BUTTON} onClick={() => void save()} disabled={saving || !note.trim()}>Decline</button>
        </div>
      </div>
    </ModalScrim>
  );
}

function CloseForm({ r, onClose, onDone }: { r: HiringRequest; onClose: () => void; onDone: (label: string) => void }) {
  const [reason, setReason] = useState<"filled" | "not_needed">(r.hired >= r.openings ? "filled" : "not_needed");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true); setErr("");
    try {
      await call(`/api/admin/hr/hiring-requests/${r.id}/close`, { method: "POST", body: JSON.stringify({ reason, note }) });
      onDone(reason === "filled" ? "filled" : "no longer needed");
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not save."); }
    finally { setSaving(false); }
  }
  return (
    <ModalScrim className="bg-black/60">
      <div className={`${GLASS_CARD} mx-auto my-4 w-full max-w-md space-y-3 p-6`} role="dialog" aria-label="Close request">
        <p className={T_SECTION}>Close: {r.position} × {r.openings} ({r.branch})</p>
        <p className={T_CAPTION}>
          Asked by {r.requested_by || "—"} on {day(r.created_at)} · {r.hired} of {r.openings} hired · {r.candidates} candidate
          {r.candidates === 1 ? "" : "s"}. Closing stops recruiting for it; anyone already in the pipeline stays on the board.
        </p>
        <div className="space-y-1.5 text-sm text-zinc-200">
          <label className="flex items-center gap-2">
            <input type="radio" name="close-reason" checked={reason === "filled"} onChange={() => setReason("filled")} />
            Filled
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="close-reason" checked={reason === "not_needed"} onChange={() => setReason("not_needed")} />
            No longer needed
          </label>
        </div>
        <label className="block">
          <span className={T_LABEL}>{reason === "not_needed" ? "Why (the requester sees this) *" : "Note (optional)"}</span>
          <textarea rows={3} className={`${TEXTAREA_CLASS} mt-1`} value={note} aria-label="Close note"
            onChange={(e) => setNote(e.target.value)} />
        </label>
        {err && <p className="text-sm text-red-300">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={SECONDARY_BUTTON} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className={PRIMARY_BUTTON} onClick={() => void save()}
            disabled={saving || (reason === "not_needed" && !note.trim())}>Close request</button>
        </div>
      </div>
    </ModalScrim>
  );
}
