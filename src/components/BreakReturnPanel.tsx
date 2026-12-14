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
 *
 * Yusuke Uejima, 2026-12-09: the start has the same gap -- somebody can sit
 * down and press Break In twenty minutes later. Where the branch confirms
 * starts too, the break runs from the press and this panel first shows a start
 * QR; the person in charge scans it and, if needed, moves the start back.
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
  start_qr?: boolean;
  start_pressed_at?: string | null;
  start_token?: string | null;
  start_token_expires_at?: string | null;
  start_confirmed_by?: string | null;
  start_confirmed_at?: string | null;
  start_earlier_min?: number | null;
  /** The server's clock when it answered. */
  server_now?: string | null;
}

/** Never ask for a new code more often than this, whatever the clocks say. */
const MIN_RENEW_MS = 30_000;

const hm = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

export default function BreakReturnPanel({
  breakId, requestedAt, busy, onRequest, onClosed, onStartConfirmed, children,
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
  /** The start was confirmed (and maybe moved back): reload the day's times. */
  onStartConfirmed?: (by: string | null | undefined, earlierMin: number) => void;
  children: React.ReactNode;
}) {
  const [st, setSt] = useState<ReturnStatus | null>(null);
  const [qr, setQr] = useState<string>("");
  const [startQr, setStartQr] = useState<string>("");
  const [now, setNow] = useState(() => Date.now());
  const closedRef = useRef(false);
  const startWaitingRef = useRef(false);
  // Server clock minus this phone's clock. Expiry times come from the server;
  // a phone set two minutes fast saw every fresh code as about to run out and
  // replaced it every second, so no scan could land (yuejim, 2026-12-14: Daisy).
  const offsetRef = useRef(0);
  const lastStartRenewRef = useRef(0);
  const lastReturnRenewRef = useRef(0);
  const accept = useCallback((j: ReturnStatus) => {
    if (j.server_now) {
      const t = new Date(j.server_now).getTime();
      if (!Number.isNaN(t)) offsetRef.current = t - Date.now();
    }
    setSt(j);
  }, []);

  const load = useCallback(async () => {
    const a = getAuth();
    if (!a) return;
    try {
      const res = await fetch("/api/attendance/break-return/status", {
        credentials: "same-origin", headers: getAuthHeaders(a), cache: "no-store",
      });
      if (!res.ok) return;
      const j = (await res.json()) as ReturnStatus;
      accept(j);
      const waiting = !!j.on_break && !!j.start_qr && !j.start_confirmed_at;
      if (startWaitingRef.current && !waiting && j.start_confirmed_at && j.break_id === breakId) {
        onStartConfirmed?.(j.start_confirmed_by, j.start_earlier_min || 0);
      }
      startWaitingRef.current = waiting;
      if (!j.on_break && j.break_out_at && !closedRef.current && j.break_id === breakId) {
        closedRef.current = true;
        onClosed(j.approved_by);
      }
    } catch { /* the next poll tries again */ }
  }, [breakId, onClosed, onStartConfirmed, accept]);

  useEffect(() => { closedRef.current = false; void load(); }, [load, requestedAt]);

  const pending = !!st?.on_break && !!st?.return_requested_at;
  const startPending = !!st?.on_break && !!st?.start_qr && !st?.start_confirmed_at;

  // While a request or a start waits: poll for the confirmation, tick the
  // clock, and renew the QR before it runs out. The times never move.
  useEffect(() => {
    if (!pending && !startPending) return;
    const poll = setInterval(() => void load(), 4000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [pending, startPending, load]);

  useEffect(() => {
    if (!startPending || !st?.start_token_expires_at) return;
    const left = new Date(st.start_token_expires_at).getTime() - (now + offsetRef.current);
    if (left > 20_000) return;
    if (Date.now() - lastStartRenewRef.current < MIN_RENEW_MS) return;
    const a = getAuth();
    if (!a) return;
    lastStartRenewRef.current = Date.now();
    void fetch("/api/attendance/break-start/token", {
      method: "POST", credentials: "same-origin", headers: getAuthHeaders(a),
    }).then(async (r) => { if (r.ok) accept((await r.json()) as ReturnStatus); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startPending, now]);

  useEffect(() => {
    if (!startPending || !st?.start_token) { setStartQr(""); return; }
    const url = `${window.location.origin}/break-approve?s=${encodeURIComponent(st.start_token)}`;
    void QRCode.toDataURL(url, { margin: 1, width: 280, errorCorrectionLevel: "M" })
      .then(setStartQr).catch(() => setStartQr(""));
  }, [startPending, st?.start_token]);

  useEffect(() => {
    if (!pending || !st?.token_expires_at) return;
    const left = new Date(st.token_expires_at).getTime() - (now + offsetRef.current);
    if (left > 20_000) return;
    if (Date.now() - lastReturnRenewRef.current < MIN_RENEW_MS) return;
    const a = getAuth();
    if (!a) return;
    lastReturnRenewRef.current = Date.now();
    void fetch("/api/attendance/break-return/token", {
      method: "POST", credentials: "same-origin", headers: getAuthHeaders(a),
    }).then(async (r) => { if (r.ok) accept((await r.json()) as ReturnStatus); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, now]);

  useEffect(() => {
    if (!pending || !st?.token) { setQr(""); return; }
    const url = `${window.location.origin}/break-approve?t=${encodeURIComponent(st.token)}`;
    void QRCode.toDataURL(url, { margin: 1, width: 280, errorCorrectionLevel: "M" })
      .then(setQr).catch(() => setQr(""));
  }, [pending, st?.token]);

  if (!st) return <>{children}</>;

  const approvers = (st.approvers || []).filter((a) => a.staff_name !== getAuth()?.staffName);
  const grace = st.grace_min ?? 10;
  const srvNow = now + offsetRef.current;
  const waitedMin = st.return_requested_at
    ? Math.floor((srvNow - new Date(st.return_requested_at).getTime()) / 60000) : 0;
  const startWaitMin = st.start_pressed_at
    ? Math.floor((srvNow - new Date(st.start_pressed_at).getTime()) / 60000) : 0;

  const whoCan = approvers.length > 0 ? (
    <p className="text-[11px] text-zinc-400">Can confirm now: {approvers.map((a) => a.staff_name).join(", ")}</p>
  ) : (
    <p className="text-[11px] text-amber-300">No approver is set for this time. Ask your manager.</p>
  );

  const start = startPending ? (
    <div data-testid="break-start-qr" className="space-y-3 rounded-2xl border border-sky-400/40 bg-sky-500/10 p-4 text-center">
      <p className="text-sm font-semibold text-sky-100">Show this to your PIC to confirm your break start</p>
      {startQr ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={startQr} alt="Break start QR code" className="mx-auto h-56 w-56 rounded-xl bg-white p-2" />
      ) : (
        <div className="mx-auto flex h-56 w-56 items-center justify-center rounded-xl bg-white/10 text-xs text-zinc-400">Making the code…</div>
      )}
      <p className="text-xs text-zinc-300">
        Break In pressed at <span className="font-semibold text-white">{hm(st.start_pressed_at)}</span>
        {startWaitMin >= 5 ? <> — not confirmed for {startWaitMin} min. Your PIC and manager can see this.</> : <>.</>}
      </p>
      {whoCan}
    </div>
  ) : st.start_qr && st.start_confirmed_by ? (
    <p className="text-center text-[11px] text-zinc-400">
      Break start confirmed by {st.start_confirmed_by}
      {st.start_earlier_min ? ` — moved back ${st.start_earlier_min} min to when you went on break.` : "."}
    </p>
  ) : null;

  const withStart = (node: React.ReactNode) => (start ? <div className="space-y-3">{start}{node}</div> : <>{node}</>);

  if (!st.approval_required) return withStart(children);

  if (!pending) {
    return withStart(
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

  return withStart(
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
    </div>,
  );
}
