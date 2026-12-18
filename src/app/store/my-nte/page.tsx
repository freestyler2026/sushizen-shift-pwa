"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { getAuth, getAuthHeaders, refreshAuthFromApi } from "@/lib/auth";
import {
  GLASS_CARD,
  STATUS_CARD,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  TEXTAREA_CLASS,
  BADGE_ERROR,
  T_PAGE_TITLE,
  T_SECTION,
  T_BODY,
  T_CAPTION,
  T_LABEL,
  KPI_CARD,
  KPI_LABEL,
  KPI_VALUE,
} from "@/lib/ui-tokens";
import { AlertCircle, CheckCircle, Clock, FileText, RefreshCw, X } from "lucide-react";
import SignaturePad from "@/components/SignaturePad";

// ─── Types ───────────────────────────────────────────────────────────────────

type NteRecord = {
  id: string;
  city: string;
  staff_name: string;
  issued_date: string;
  reason: string;
  issued_by: string;
  status: "ACTIVE" | "RESOLVED" | "WITHDRAWN";
  case_type: string;
  explanation_text: string | null;
  explanation_submitted_at: string | null;
  resolved_at: string | null;
  suspension_triggered: boolean;
  created_at: string;
  // ④ receipt and ⑤ the answer's deadline (business days), ⑥ the approved decision
  acknowledged_at?: string | null;
  ack_method?: string;
  ack_due?: string | null;
  explain_due?: string | null;
  decision?: {
    outcome: string;
    label: string;
    detail: string;
    suspension_days: number | null;
    suspension_from: string | null;
    approved_at: string | null;
    acknowledged_at: string | null;
    // ⑦⑧ what is expected, until when, and how the reviews went
    improvement: {
      until: string | null;
      targets: string;
      responsible: string;
      open: boolean;
      results: string[];
    } | null;
  } | null;
};

type Notification = {
  id: string;
  type: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
};

type NteV2Case = {
  id: string;
  nte_ref: string;
  market: string;
  store_code: string | null;
  staff_name: string;
  violation_code: string | null;
  violation_title: string | null;
  severity_class: string | null;
  offense_count: number;
  proposed_penalty: string | null;
  status: string;
  served_at: string | null;
  served_method: string | null;
  response_deadline: string | null;
  response_received_at: string | null;
  response_text: string | null;
  response_waived: boolean;
  decision_outcome: string | null;
  decision_penalty_detail: string | null;
  decided_at: string | null;
  created_at: string;
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function fmtDate(d: string | null | undefined): string {
  if (!d) return "—";
  return String(d).slice(0, 10);
}

const CASE_TYPE_LABELS: Record<string, string> = {
  NTE: "NTE — Notice to Explain",
  WARNING_LETTER: "Warning Letter",
  FINAL_WARNING: "Final Warning",
};

function CaseTypeBadge({ type }: { type: string }) {
  const label = CASE_TYPE_LABELS[type] ?? type ?? "NTE";
  const cls =
    type === "FINAL_WARNING"
      ? "inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold bg-red-500/20 text-red-300 border border-red-500/30"
      : type === "WARNING_LETTER"
      ? "inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30"
      : "inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold bg-violet-500/20 text-violet-300 border border-violet-500/30";
  return <span className={cls}>{label}</span>;
}

const SEVERITY_COLORS: Record<string, string> = {
  A: "bg-zinc-700 text-zinc-300",
  B: "bg-amber-900/60 text-amber-300",
  C: "bg-orange-900/60 text-orange-300",
  D: "bg-red-900/60 text-red-300",
};

function SeverityBadge({ cls }: { cls: string | null }) {
  if (!cls) return null;
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold ${SEVERITY_COLORS[cls] ?? "bg-zinc-700 text-zinc-300"}`}>
      Severity {cls}
    </span>
  );
}

const STATUS_CFG: Record<string, { label: string; color: string }> = {
  SERVED:               { label: "Response Required",    color: "bg-amber-500/20 text-amber-300 border-amber-500/30" },
  RESPONSE_RECEIVED:    { label: "Response Submitted",   color: "bg-blue-500/20 text-blue-300 border-blue-500/30" },
  RESPONSE_WAIVED:      { label: "Response Waived",      color: "bg-zinc-700 text-zinc-300 border-zinc-600" },
  HEARING_PENDING:      { label: "Hearing Scheduled",    color: "bg-violet-500/20 text-violet-300 border-violet-500/30" },
  HEARING_DONE:         { label: "Hearing Complete",     color: "bg-violet-500/20 text-violet-300 border-violet-500/30" },
  INVESTIGATION_DONE:   { label: "Under Review",         color: "bg-zinc-700 text-zinc-300 border-zinc-600" },
  DECIDED:              { label: "Decision Issued",      color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" },
  NOD_ISSUED:           { label: "Notice of Decision",   color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" },
  CLOSED:               { label: "Closed",               color: "bg-zinc-700 text-zinc-300 border-zinc-600" },
  DISMISSED:            { label: "Dismissed",            color: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30" },
};

function V2StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CFG[status] ?? { label: status, color: "bg-zinc-700 text-zinc-300 border-zinc-600" };
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold border ${cfg.color}`}>
      {cfg.label}
    </span>
  );
}

function isOverdue(deadline: string | null): boolean {
  if (!deadline) return false;
  return new Date(deadline) < new Date();
}

// ─── Sign for it: receipt, then the decision ──────────────────────────────────

function SignForm({
  title,
  explain,
  button,
  path,
  authHeaders,
  onDone,
}: {
  title: string;
  explain: string;
  button: string;
  path: string;
  authHeaders: () => Record<string, string>;
  onDone: () => void;
}) {
  const [sig, setSig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async () => {
    if (!sig) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ signature: sig }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { detail?: string }).detail || `HTTP ${res.status}`);
      }
      onDone();
    } catch (e: unknown) {
      setErr((e as Error)?.message || "Could not save your signature");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 space-y-2 rounded-xl border border-sky-500/20 bg-sky-500/5 p-4">
      <p className={T_LABEL}>{title}</p>
      <p className={`${T_CAPTION} text-zinc-300`}>{explain}</p>
      <SignaturePad onChange={setSig} label="Your signature" height={140} />
      {err && <p className="text-xs text-red-400">{err}</p>}
      <div className="flex justify-end">
        <button
          type="button"
          className={`${PRIMARY_BUTTON} text-sm`}
          disabled={busy || !sig}
          onClick={() => void submit()}
        >
          {busy ? "Saving…" : button}
        </button>
      </div>
    </div>
  );
}

// ─── Old-system Explanation Form ──────────────────────────────────────────────

function ExplanationForm({
  notice,
  authHeaders,
  onSubmitted,
}: {
  notice: NteRecord;
  authHeaders: () => Record<string, string>;
  onSubmitted: (updated: NteRecord) => void;
}) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");

  const handleSubmit = async () => {
    if (!text.trim()) return;
    setSubmitting(true);
    setErr("");
    try {
      const res = await fetch(`/api/store/conduct/my-notices/${notice.id}/explain`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ explanation: text.trim() }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { detail?: string }).detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      onSubmitted((data as { notice: NteRecord }).notice);
    } catch (e: unknown) {
      setErr((e as Error)?.message || "Failed to submit explanation");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-violet-500/20 bg-violet-500/5 p-4">
      <p className={T_LABEL}>Submit Your Explanation</p>
      <p className={`${T_CAPTION} text-zinc-400`}>
        Write your explanation for this notice. Once submitted it cannot be edited.
      </p>
      <textarea
        className={`${TEXTAREA_CLASS} mt-1`}
        rows={4}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Explain the circumstances of this incident…"
      />
      {err && <p className="text-xs text-red-400">{err}</p>}
      <div className="flex justify-end">
        <button
          type="button"
          className={`${PRIMARY_BUTTON} flex items-center gap-2 text-sm`}
          disabled={submitting || !text.trim()}
          onClick={() => void handleSubmit()}
        >
          {submitting ? "Submitting…" : "Submit Explanation"}
        </button>
      </div>
    </div>
  );
}

// ─── NTE v2 Response Form ─────────────────────────────────────────────────────

function V2ResponseForm({
  caseId,
  authHeaders,
  onSubmitted,
}: {
  caseId: string;
  authHeaders: () => Record<string, string>;
  onSubmitted: (newStatus: string) => void;
}) {
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");

  const handleSubmit = async () => {
    if (!text.trim()) return;
    setSubmitting(true);
    setErr("");
    try {
      const res = await fetch(`/api/store/nte-v2/my-cases/${caseId}/respond`, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ response_text: text.trim() }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error((d as { detail?: string }).detail || `HTTP ${res.status}`);
      }
      const data = await res.json() as { new_status?: string };
      onSubmitted(data.new_status ?? "RESPONSE_RECEIVED");
    } catch (e: unknown) {
      setErr((e as Error)?.message || "Failed to submit response");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mt-3 space-y-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
      <p className={T_LABEL}>Submit Your Written Response</p>
      <p className={`${T_CAPTION} text-zinc-400`}>
        Provide your explanation or rebuttal. This is your official response to the NTE.
        Once submitted it cannot be edited.
      </p>
      <textarea
        className={`${TEXTAREA_CLASS} mt-1`}
        rows={5}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Explain the circumstances, provide context, or submit your rebuttal…"
      />
      {err && <p className="text-xs text-red-400">{err}</p>}
      <div className="flex justify-end">
        <button
          type="button"
          className={`${PRIMARY_BUTTON} flex items-center gap-2 text-sm`}
          disabled={submitting || text.trim().length < 20}
          onClick={() => void handleSubmit()}
        >
          {submitting ? "Submitting…" : "Submit Response"}
        </button>
      </div>
      {text.trim().length > 0 && text.trim().length < 20 && (
        <p className="text-right text-[10px] text-zinc-500">{text.trim().length}/20 minimum characters</p>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

// ─── Improvement periods this person watches (yuejim, 2026-12-18) ─────────────
// After an NTE, one person from the store and one from HR watch whether it gets
// better: they write what they see, and at the end say how it went. HR approves.

type Watching = {
  id: string;
  staff_name: string;
  issued_date: string;
  notice: string;
  outcome: string;
  detail: string;
  status: "MONITORING" | "REVIEW_PROPOSED";
  from: string | null;
  until: string | null;
  round: number;
  responsible: string;
  hr_responsible: string;
  targets: string;
  review: { result: string; label: string; note: string; by: string } | null;
  returned_note: string;
  attendance: {
    from: string; to: string; synced_through: string | null; worked: number;
    late: { date: string; minutes: number }[]; absent: string[];
  } | null;
  notes: { id: string; note: string; created_by: string; created_at: string }[];
};

const REVIEW_CHOICES = [
  { key: "IMPROVED", label: "Improved — close the case" },
  { key: "PARTIAL", label: "Partly improved — extend the period" },
  { key: "NOT_IMPROVED", label: "Not improved — a new report for further action" },
];

function WatchingCard({ w, authHeaders, onSaved }: {
  w: Watching;
  authHeaders: () => Record<string, string>;
  onSaved: () => void;
}) {
  const [note, setNote] = useState("");
  const [result, setResult] = useState("");
  const [rNote, setRNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const post = async (path: string, body: object, msg: string) => {
    setBusy(true); setErr(""); setDone("");
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((d as { detail?: string }).detail || `HTTP ${res.status}`);
      setDone(msg);
      onSaved();
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const today = new Date().toISOString().slice(0, 10);
  const ended = !!w.until && w.until <= today;
  const a = w.attendance;
  return (
    <div className={`${GLASS_CARD} space-y-3 p-4`} data-testid="watching-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-base font-semibold text-white">{w.staff_name}</p>
          <p className={T_CAPTION}>
            {w.outcome} · notice of {w.issued_date}
            {w.round > 1 ? ` · round ${w.round}` : ""}
          </p>
        </div>
        <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${ended ? "bg-amber-500/15 text-amber-300" : "bg-sky-500/15 text-sky-300"}`}>
          {w.status === "REVIEW_PROPOSED" ? "Review waiting for HR" : ended ? `Ended ${w.until} — record how it went` : `Until ${w.until}`}
        </span>
      </div>
      <div>
        <p className={T_LABEL}>Targets</p>
        <p className="whitespace-pre-wrap text-sm text-zinc-200">{w.targets}</p>
      </div>
      <p className={T_CAPTION}>Watching: store — {w.responsible} · HR — {w.hr_responsible || "—"}</p>
      <details className="text-xs text-zinc-400">
        <summary className="cursor-pointer">The notice</summary>
        <p className="mt-1 whitespace-pre-wrap">{w.notice}</p>
        {w.detail && <p className="mt-1">Decision: {w.detail}</p>}
      </details>
      {a && (
        <div className="rounded-lg border border-white/10 bg-black/20 p-2 text-xs text-zinc-300">
          <p>
            Attendance {a.from} – {a.to}: {a.worked} day(s) worked · late {a.late.length}×
            {a.late.length ? ` (${a.late.map((l) => `${l.date} ${l.minutes}m`).join(", ")})` : ""} · unexcused absence {a.absent.length}
            {a.absent.length ? ` (${a.absent.join(", ")})` : ""}
          </p>
          {a.synced_through && <p className="mt-0.5 text-[11px] text-zinc-500">Synced through {a.synced_through}.</p>}
        </div>
      )}
      <div className="space-y-1">
        <p className={T_LABEL}>Notes during the period</p>
        {w.notes.length === 0 && <p className={T_CAPTION}>Nothing written yet.</p>}
        {w.notes.map((n) => (
          <p key={n.id} className="text-xs text-zinc-300">
            <span className="text-zinc-500">{n.created_at.slice(0, 10)} · {n.created_by}:</span> {n.note}
          </p>
        ))}
        {w.status === "MONITORING" && (
          <div className="flex gap-2">
            <input
              className={`${TEXTAREA_CLASS} min-w-0 flex-1 py-2 text-sm`}
              placeholder="What you saw — e.g. on time all week"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <button type="button" className={`${SECONDARY_BUTTON} text-sm`} disabled={busy || !note.trim()}
              onClick={async () => {
                if (await post(`/api/store/conduct/improvement/${w.id}/note`, { note }, "Note saved.")) setNote("");
              }}>
              Add note
            </button>
          </div>
        )}
      </div>
      {w.returned_note && w.status === "MONITORING" && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-2 text-xs text-amber-200">
          HR sent the review back: {w.returned_note}
        </p>
      )}
      {w.status === "MONITORING" && (
        <div className="space-y-2 rounded-lg border border-white/10 p-3">
          <p className={T_LABEL}>How did it go?{ended ? "" : " (you can record it once you are sure)"}</p>
          <div className="grid gap-2">
            {REVIEW_CHOICES.map((r) => (
              <label key={r.key} className="flex items-center gap-2 text-sm text-zinc-200">
                <input type="radio" name={`review-${w.id}`} checked={result === r.key} onChange={() => setResult(r.key)} />
                {r.label}
              </label>
            ))}
          </div>
          <textarea
            className={TEXTAREA_CLASS}
            rows={2}
            placeholder={result && result !== "IMPROVED" ? "What is still not right (required)" : "Comment (optional)"}
            value={rNote}
            onChange={(e) => setRNote(e.target.value)}
          />
          <button type="button" className={PRIMARY_BUTTON}
            disabled={busy || !result || (result !== "IMPROVED" && !rNote.trim())}
            onClick={() => void post(`/api/store/conduct/improvement/${w.id}/review`, { result, note: rNote },
              "Saved — HR approves it next.")}>
            Save review
          </button>
        </div>
      )}
      {w.review && (
        <p className="text-sm text-zinc-200">
          {w.review.label} — by {w.review.by}{w.review.note ? `: ${w.review.note}` : ""}
        </p>
      )}
      {err && <p className="rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-400">{err}</p>}
      {done && <p className="text-xs text-emerald-400">{done}</p>}
    </div>
  );
}

function WatchingSection({ authHeaders }: { authHeaders: () => Record<string, string> }) {
  const [items, setItems] = useState<Watching[]>([]);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/store/conduct/improvement", { headers: authHeaders(), cache: "no-store" });
      if (!res.ok) return;
      const d = (await res.json()) as { cases?: Watching[] };
      setItems(Array.isArray(d.cases) ? d.cases : []);
    } catch { /* the page works without it */ }
  }, [authHeaders]);
  useEffect(() => { void load(); }, [load]);
  if (items.length === 0) return null;
  return (
    <div className="space-y-3" data-testid="watching-section">
      <div>
        <p className={T_SECTION}>Improvement periods you are watching</p>
        <p className={T_CAPTION}>
          After a notice, you and HR check whether it gets better. Write what you see; when the period ends, say how it went.
        </p>
      </div>
      {items.map((w) => <WatchingCard key={w.id} w={w} authHeaders={authHeaders} onSaved={() => void load()} />)}
    </div>
  );
}

export default function MyNtePage() {
  const router = useRouter();
  const [notices, setNotices] = useState<NteRecord[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [ntev2Cases, setNtev2Cases] = useState<NteV2Case[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [accessReady, setAccessReady] = useState(false);

  const authHeaders = useCallback((): Record<string, string> => {
    const auth = getAuth();
    return getAuthHeaders(auth) as Record<string, string>;
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function init() {
      const raw = getAuth();
      // Phase 3: accessToken is "" when auth lives in httpOnly sz_access cookie.
      if (!raw?.hasSession && !raw?.accessToken) {
        router.replace("/login?next=/store/my-nte");
        return;
      }
      const resolved = (await refreshAuthFromApi(raw)) || raw;
      if (!resolved?.hasSession && !resolved?.accessToken) {
        router.replace("/login?next=/store/my-nte");
        return;
      }
      if (!cancelled) setAccessReady(true);
    }
    void init();
    return () => { cancelled = true; };
  }, [router]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [oldRes, v2Res] = await Promise.all([
        fetch("/api/store/conduct/my-notices", { headers: authHeaders(), cache: "no-store" }),
        fetch("/api/store/nte-v2/my-cases", { headers: authHeaders(), cache: "no-store" }),
      ]);

      if (!oldRes.ok) {
        const d = await oldRes.json().catch(() => ({}));
        throw new Error((d as { detail?: string }).detail || `HTTP ${oldRes.status}`);
      }
      const oldData = await oldRes.json() as { notices?: NteRecord[]; notifications?: Notification[]; unread_count?: number };
      setNotices(Array.isArray(oldData.notices) ? oldData.notices : []);
      setNotifications(Array.isArray(oldData.notifications) ? oldData.notifications : []);
      if ((oldData.unread_count ?? 0) > 0) {
        fetch("/api/store/conduct/notifications/read", {
          method: "POST",
          headers: authHeaders(),
        }).catch(() => {});
      }

      if (v2Res.ok) {
        const v2Data = await v2Res.json() as { cases?: NteV2Case[] };
        setNtev2Cases(Array.isArray(v2Data.cases) ? v2Data.cases : []);
      } else {
        setNtev2Cases([]);
      }
    } catch (e: unknown) {
      setError((e as Error)?.message || "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    if (accessReady) void loadData();
  }, [accessReady, loadData]);

  const handleExplanationSubmitted = (updated: NteRecord) => {
    setNotices((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
  };

  const handleV2ResponseSubmitted = (caseId: string, newStatus: string) => {
    setNtev2Cases((prev) =>
      prev.map((c) =>
        c.id === caseId ? { ...c, status: newStatus, response_received_at: new Date().toISOString() } : c
      )
    );
  };

  const activeCount = notices.filter((n) => n.status === "ACTIVE").length;
  const pendingExplanation = notices.filter((n) => n.status === "ACTIVE" && !n.explanation_text).length;
  const v2ResponseRequired = ntev2Cases.filter((c) => c.status === "SERVED" && !c.response_text).length;

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className={T_PAGE_TITLE}>My Notices</h2>
          <p className={`${T_BODY} mt-1`}>
            View notices issued to you and submit your written explanation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className={`${SECONDARY_BUTTON} flex items-center gap-1.5 text-sm`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Improvement periods this person watches (only shown when there are any). */}
      {accessReady && <WatchingSection authHeaders={authHeaders} />}

      {/* Error */}
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} className="ml-auto shrink-0">
            <X className="h-4 w-4 opacity-60 hover:opacity-100" />
          </button>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className={KPI_CARD}>
          <p className={KPI_LABEL}>Legacy Notices</p>
          <p className={KPI_VALUE}>{loading ? "—" : notices.length}</p>
        </div>
        <div className={KPI_CARD}>
          <p className={KPI_LABEL}>Legacy Active</p>
          <p className={`${KPI_VALUE} ${activeCount > 0 ? "text-red-400" : ""}`}>
            {loading ? "—" : activeCount}
          </p>
        </div>
        <div className={KPI_CARD}>
          <p className={KPI_LABEL}>NTE Cases</p>
          <p className={KPI_VALUE}>{loading ? "—" : ntev2Cases.length}</p>
        </div>
        <div className={KPI_CARD}>
          <p className={KPI_LABEL}>Response Required</p>
          <p className={`${KPI_VALUE} ${(v2ResponseRequired + pendingExplanation) > 0 ? "text-amber-400" : ""}`}>
            {loading ? "—" : v2ResponseRequired + pendingExplanation}
          </p>
        </div>
      </div>

      {/* Unread notifications */}
      {notifications.filter((n) => !n.is_read).length > 0 && (
        <div className="space-y-2">
          <p className={T_SECTION}>New Notifications</p>
          {notifications
            .filter((n) => !n.is_read)
            .map((notif) => (
              <motion.div
                key={notif.id}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <p className="text-sm font-medium text-amber-300">{notif.title}</p>
                  <p className={`${T_CAPTION} mt-0.5`}>{notif.body}</p>
                </div>
              </motion.div>
            ))}
        </div>
      )}

      {/* ── NTE v2 Cases ── */}
      {!loading && ntev2Cases.length > 0 && (
        <div className="space-y-3">
          <p className={T_SECTION}>Formal NTE Cases</p>
          {ntev2Cases.map((c) => (
            <motion.div
              key={c.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className={`${STATUS_CARD} p-5 space-y-3`}
            >
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold text-violet-400">{c.nte_ref}</span>
                  <SeverityBadge cls={c.severity_class} />
                  <span className="text-xs text-zinc-500">{c.market}</span>
                </div>
                <V2StatusBadge status={c.status} />
              </div>

              {/* Violation */}
              {c.violation_code && (
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-violet-400">{c.violation_code}</span>
                  {c.violation_title && (
                    <span className="text-sm text-white">{c.violation_title}</span>
                  )}
                  {c.offense_count > 1 && (
                    <span className="text-xs text-zinc-500">({c.offense_count}{c.offense_count === 2 ? "nd" : c.offense_count === 3 ? "rd" : "th"} offense)</span>
                  )}
                </div>
              )}

              {/* Served info */}
              {c.served_at && (
                <p className={T_CAPTION}>
                  Served: {fmtDate(c.served_at)}
                  {c.served_method ? ` · ${c.served_method}` : ""}
                  {c.response_deadline && (
                    <>
                      {" · "}
                      <span className={isOverdue(c.response_deadline) && c.status === "SERVED" ? "text-red-400 font-medium" : ""}>
                        Response deadline: {fmtDate(c.response_deadline)}
                        {isOverdue(c.response_deadline) && c.status === "SERVED" ? " (overdue)" : ""}
                      </span>
                    </>
                  )}
                </p>
              )}

              {/* Response status */}
              {c.status === "SERVED" && !c.response_text ? (
                <>
                  {isOverdue(c.response_deadline) && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      Response deadline has passed. Please submit your response immediately.
                    </div>
                  )}
                  <V2ResponseForm
                    caseId={c.id}
                    authHeaders={authHeaders}
                    onSubmitted={(newStatus) => handleV2ResponseSubmitted(c.id, newStatus)}
                  />
                </>
              ) : c.response_text ? (
                <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-400">
                    <CheckCircle className="h-3.5 w-3.5" />
                    Response submitted{c.response_received_at ? ` on ${fmtDate(c.response_received_at)}` : ""}
                  </div>
                  <p className="text-sm text-zinc-300 leading-relaxed">{c.response_text}</p>
                </div>
              ) : null}

              {/* Decision */}
              {c.decision_outcome && (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 space-y-1">
                  <p className="text-xs font-semibold text-emerald-400">
                    Decision: {c.decision_outcome}
                    {c.decided_at ? ` (${fmtDate(c.decided_at)})` : ""}
                  </p>
                  {c.decision_penalty_detail && (
                    <p className="text-sm text-zinc-300">{c.decision_penalty_detail}</p>
                  )}
                </div>
              )}
            </motion.div>
          ))}
        </div>
      )}

      {/* ── Legacy notice list ── */}
      {loading ? (
        <p className={`${T_BODY} py-8 text-center`}>Loading…</p>
      ) : notices.length === 0 && ntev2Cases.length === 0 ? (
        <div className={`${GLASS_CARD} py-12 text-center`}>
          <FileText className="mx-auto mb-3 h-8 w-8 text-zinc-500" />
          <p className={T_BODY}>No notices on record.</p>
        </div>
      ) : notices.length > 0 ? (
        <div className="space-y-3">
          <p className={T_SECTION}>Previous Notices</p>
          {notices.map((notice) => (
            <motion.div
              key={notice.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className={`${STATUS_CARD} p-5 space-y-3`}
            >
              {/* Header row */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <CaseTypeBadge type={notice.case_type ?? "NTE"} />
                  <span className="font-mono text-xs text-zinc-400">
                    {fmtDate(notice.issued_date)}
                  </span>
                </div>
                <span
                  className={
                    notice.status === "ACTIVE"
                      ? "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold bg-red-500/20 text-red-300 border border-red-500/30"
                      : "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                  }
                >
                  {notice.status === "ACTIVE" ? "Active" : notice.status === "WITHDRAWN" ? "Withdrawn" : "Closed"}
                </span>
              </div>

              <p className="text-sm leading-relaxed text-white">{notice.reason}</p>
              <p className={T_CAPTION}>Issued by: {notice.issued_by || "—"}</p>

              {notice.suspension_triggered && (
                <span className={BADGE_ERROR}>Suspension triggered</span>
              )}

              {notice.explanation_text ? (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                    <CheckCircle className="h-3.5 w-3.5" />
                    Explanation submitted{notice.explanation_submitted_at
                      ? ` on ${fmtDate(notice.explanation_submitted_at)}`
                      : ""}
                  </div>
                  <p className="text-sm text-zinc-300 leading-relaxed">
                    {notice.explanation_text}
                  </p>
                </div>
              ) : notice.status === "ACTIVE" && !notice.acknowledged_at ? (
                <SignForm
                  title={`Acknowledge that you received this notice${notice.ack_due ? ` — by ${fmtDate(notice.ack_due)}` : ""}`}
                  explain="Signing confirms you received this notice. It does not mean you agree with it. After you sign, you have 5 working days to write your explanation."
                  button="I received this notice"
                  path={`/api/store/conduct/my-notices/${notice.id}/acknowledge`}
                  authHeaders={authHeaders}
                  onDone={() => void loadData()}
                />
              ) : notice.status === "ACTIVE" ? (
                <>
                  {notice.explain_due && (
                    <p className={`text-xs font-semibold ${isOverdue(`${notice.explain_due}T23:59:59`) ? "text-red-300" : "text-amber-300"}`}>
                      <Clock className="mr-1 inline h-3.5 w-3.5" />
                      Write your explanation by {fmtDate(notice.explain_due)}
                      {isOverdue(`${notice.explain_due}T23:59:59`) ? " — this date has passed; HR may decide without it" : ""}
                    </p>
                  )}
                  <ExplanationForm
                    notice={notice}
                    authHeaders={authHeaders}
                    onSubmitted={handleExplanationSubmitted}
                  />
                </>
              ) : null}

              {notice.decision && (
                <div className="space-y-1 rounded-xl border border-violet-500/30 bg-violet-500/10 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-violet-300">Decision</p>
                  <p className="text-sm font-semibold text-white">{notice.decision.label}</p>
                  {notice.decision.detail && (
                    <p className="whitespace-pre-wrap text-sm text-zinc-300">{notice.decision.detail}</p>
                  )}
                  {notice.decision.suspension_days ? (
                    <p className="text-sm text-zinc-300">
                      Suspended for {notice.decision.suspension_days} working day(s) from{" "}
                      {fmtDate(notice.decision.suspension_from)}.
                    </p>
                  ) : null}
                  {notice.decision.improvement && (
                    <div className="space-y-1 rounded-lg border border-sky-500/20 bg-sky-500/5 p-2">
                      <p className="text-xs font-semibold text-sky-300">
                        {notice.decision.improvement.open
                          ? `Improvement period until ${fmtDate(notice.decision.improvement.until)}`
                          : "Improvement period finished"}
                        {notice.decision.improvement.responsible
                          ? ` · reviewed by ${notice.decision.improvement.responsible}`
                          : ""}
                      </p>
                      <p className="whitespace-pre-wrap text-sm text-zinc-300">
                        What is expected: {notice.decision.improvement.targets}
                      </p>
                      {notice.decision.improvement.results.map((r, i) => (
                        <p key={i} className={T_CAPTION}>Review {i + 1}: {r}</p>
                      ))}
                    </div>
                  )}
                  {notice.decision.acknowledged_at ? (
                    <p className={T_CAPTION}>You acknowledged this decision on {fmtDate(notice.decision.acknowledged_at)}.</p>
                  ) : (
                    <SignForm
                      title="Acknowledge the decision"
                      explain="Signing confirms you have read this decision."
                      button="I have read this decision"
                      path={`/api/store/conduct/my-notices/${notice.id}/decision-ack`}
                      authHeaders={authHeaders}
                      onDone={() => void loadData()}
                    />
                  )}
                </div>
              )}

              {notice.status !== "ACTIVE" && notice.resolved_at && (
                <p className={`${T_CAPTION} border-t border-white/5 pt-2`}>
                  {notice.status === "WITHDRAWN" ? "Withdrawn" : "Closed"} on {fmtDate(notice.resolved_at)}
                </p>
              )}
            </motion.div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
