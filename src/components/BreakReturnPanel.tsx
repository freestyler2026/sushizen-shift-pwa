"use client";

/**
 * The end of a break, at a branch where the return is confirmed in person.
 *
 * Yusuke Uejima, 2026-12-08: staff pressed Break Out while still on break --
 * the break area is beside the kitchen and the GPS cannot tell the two apart.
 * The owner chose a QR: the person on break asks to return, their phone shows
 * a code, and the person in charge scans it. Confirmed within 10 minutes the
 * break ends at the request; later, at the confirmation.
 *
 * At a branch that has not switched this on, the old Break Out button is shown
 * (`children`).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { getAuth, getAuthHeaders } from "@/lib/auth";

interface ReturnStatus {
  on_break: boolean;
  approval_required: boolean;
  break_id?: string;
  return_requested_at?: string | null;
  token?: string | null;
  token_expires_at?: string | null;
  approved_by?: string | null;
  break_out_at?: string | null;
  end_basis?: string | null;
  grace_min?: number;
  approvers?: { staff_name: string; as: string }[];
}

const hm = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

export default function BreakReturnPanel({
  breakId, requestedAt, busy, onRequest, onClosed, children,
}: {
  /** The open break, so a new break starts from a clean state. */
  breakId: string;
  /** From the attendance payload: set once the person has asked to return. */
  requestedAt?: string | null;
  busy: boolean;
  /** Runs the passkey-backed "break_return_request" punch. */
  onRequest: () => void;
  /** The break was confirmed: reload the day. */
  onClosed: (by: string | null | undefined) => void;
  children: React.ReactNode;
}) {
  const [st, setSt] = useState<ReturnStatus | null>(null);
  const [qr, setQr] = useState<string>("");
  const [now, setNow] = useState(() => Date.now());
  const closedRef = useRef(false);

  const load = useCallback(async () => {
    const a = getAuth();
    if (!a) return;
    try {
      const res = await fetch("/api/attendance/break-return/status", {
        credentials: "same-origin", headers: getAuthHeaders(a), cache: "no-store",
      });
      if (!res.ok) return;
      const j = (await res.json()) as ReturnStatus;
      setSt(j);
      if (!j.on_break && j.break_out_at && !closedRef.current && j.break_id === breakId) {
        closedRef.current = true;
        onClosed(j.approved_by);
      }
    } catch { /* the next poll tries again */ }
  }, [breakId, onClosed]);

  useEffect(() => { closedRef.current = false; void load(); }, [load, requestedAt]);

  const pending = !!st?.on_break && !!st?.return_requested_at;

  // While a request waits: poll for the confirmation, tick the clock, and
  // renew the QR before it runs out. The request time never moves.
  useEffect(() => {
    if (!pending) return;
    const poll = setInterval(() => void load(), 4000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [pending, load]);

  useEffect(() => {
    if (!pending || !st?.token_expires_at) return;
    const left = new Date(st.token_expires_at).getTime() - now;
    if (left > 20_000) return;
    const a = getAuth();
    if (!a) return;
    void fetch("/api/attendance/break-return/token", {
      method: "POST", credentials: "same-origin", headers: getAuthHeaders(a),
    }).then(async (r) => { if (r.ok) setSt((await r.json()) as ReturnStatus); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, now]);

  useEffect(() => {
    if (!pending || !st?.token) { setQr(""); return; }
    const url = `${window.location.origin}/break-approve?t=${encodeURIComponent(st.token)}`;
    void QRCode.toDataURL(url, { margin: 1, width: 280, errorCorrectionLevel: "M" })
      .then(setQr).catch(() => setQr(""));
  }, [pending, st?.token]);

  if (!st) return <>{children}</>;
  if (!st.approval_required) return <>{children}</>;

  const approvers = (st.approvers || []).filter((a) => a.staff_name !== getAuth()?.staffName);
  const grace = st.grace_min ?? 10;
  const waitedMin = st.return_requested_at
    ? Math.floor((now - new Date(st.return_requested_at).getTime()) / 60000) : 0;

  if (!pending) {
    return (
      <div className="space-y-1.5">
        <button
          onClick={onRequest}
          disabled={busy}
          className="w-full rounded-xl bg-amber-600 py-3.5 text-base font-bold text-white disabled:opacity-30 hover:bg-amber-500 transition-colors"
        >
          {busy ? "Authenticating..." : "Request Return — show QR to your PIC"}
        </button>
        <p className="text-center text-[11px] text-zinc-400">
          Your return is confirmed by the person in charge, in person. Where you press this is recorded.
        </p>
      </div>
    );
  }

  return (
    <div data-testid="break-return-qr" className="space-y-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-center">
      <p className="text-sm font-semibold text-amber-200">Show this to your PIC to scan</p>
      {qr ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={qr} alt="Return QR code" className="mx-auto h-56 w-56 rounded-xl bg-white p-2" />
      ) : (
        <div className="mx-auto flex h-56 w-56 items-center justify-center rounded-xl bg-white/10 text-xs text-zinc-400">Making the code…</div>
      )}
      <p className="text-xs text-zinc-300">
        Requested at <span className="font-semibold text-white">{hm(st.return_requested_at)}</span>
        {waitedMin < grace
          ? <> — confirmed within {grace - waitedMin} min, your break ends at {hm(st.return_requested_at)}.</>
          : <> — over {grace} min: your break now ends when it is confirmed.</>}
      </p>
      {approvers.length > 0 ? (
        <p className="text-[11px] text-zinc-400">
          Can confirm now: {approvers.map((a) => a.staff_name).join(", ")}
        </p>
      ) : (
        <p className="text-[11px] text-amber-300">
          No approver is set for this time. Ask your manager — HR can close it if nobody can.
        </p>
      )}
    </div>
  );
}
