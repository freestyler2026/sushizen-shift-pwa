"use client";

/**
 * What the person in charge lands on after scanning a return QR with the
 * phone's camera. It confirms the return as soon as it opens: the scan is the
 * decision, and a second tap would only add the delay the QR exists to remove.
 *
 * Not signed in: the login page brings them back here (?next=).
 *
 * A start QR (?s=, 2026-12-09) is different: the break already runs from the
 * press, so nothing is lost by a second tap. The person in charge sees when
 * Break In was pressed and either confirms it or, when the person was already
 * on break, says how long before -- the start moves back by that much.
 */
import { Suspense, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, XCircle, Loader2, BellRing } from "lucide-react";
import { getAuth, getAuthHeaders } from "@/lib/auth";
import { subscribeBreakPush } from "@/lib/break-push";
import { GLASS_CARD } from "@/lib/ui-tokens";

interface Approved {
  ok: true;
  staff_name: string;
  branch_code: string;
  break_in_at: string;
  break_out_at: string;
  minutes: number;
  basis: "request" | "approval";
  approved_by: string;
  grace_min: number;
}

/**
 * Where the phone is. Confirming is in person, so the server refuses a phone
 * outside the store (Yusuke Uejima, 2026-12-11: a QR sent by chat could be
 * confirmed from anywhere). No location -- GPS off or refused -- goes through
 * and the record says so, so nobody is left stuck on break.
 */
function whereAmI(timeoutMs = 8000): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    const geo = typeof navigator !== "undefined" ? navigator.geolocation : undefined;
    if (!geo) { resolve(null); return; }
    let settled = false;
    const finish = (v: { lat: number; lng: number } | null) => { if (!settled) { settled = true; resolve(v); } };
    const timer = setTimeout(() => finish(null), timeoutMs + 500);
    geo.getCurrentPosition(
      (p) => { clearTimeout(timer); finish({ lat: p.coords.latitude, lng: p.coords.longitude }); },
      () => { clearTimeout(timer); finish(null); },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 },
    );
  });
}

const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

interface StartPreview {
  staff_name: string; branch_code: string; pressed_at: string; minutes_ago: number;
  earliest_earlier_min: number; can_confirm: boolean; why_not: string | null;
}
interface StartDone {
  staff_name: string; pressed_at: string; break_in_at: string; earlier_min: number; confirmed_by: string;
}

function AlertsButton() {
  const [alerts, setAlerts] = useState("");
  return (
    <>
      <button
        type="button"
        onClick={() => void subscribeBreakPush().then((r) => setAlerts(
          r === "on" ? "Break alerts are on for this phone." :
          r === "denied" ? "Notifications are blocked for this site in the phone settings." :
          r === "unsupported" ? "This browser cannot receive alerts. Add the OS to the home screen first." :
          "Could not turn alerts on. Try again."))}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 py-3 text-sm text-zinc-200 hover:bg-white/10"
      >
        <BellRing className="h-4 w-4" />Get break alerts on this phone
      </button>
      {alerts && <p role="status" className="text-center text-xs text-zinc-400">{alerts}</p>}
    </>
  );
}

const EARLIER_CHOICES = [5, 10, 15, 20, 30, 45, 60];

function StartInner({ token }: { token: string }) {
  const router = useRouter();
  const [pv, setPv] = useState<StartPreview | null>(null);
  const [done, setDone] = useState<StartDone | null>(null);
  const [error, setError] = useState("");
  const [earlier, setEarlier] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const a = getAuth();
    if (!a) { router.replace(`/login?next=${encodeURIComponent(`/break-approve?s=${token}`)}`); return; }
    if (!token) { setError("This QR has no code in it."); return; }
    void (async () => {
      try {
        const res = await fetch(`/api/attendance/break-start/preview?t=${encodeURIComponent(token)}`, {
          credentials: "same-origin", headers: getAuthHeaders(a), cache: "no-store",
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error((j as { detail?: string }).detail || `Could not read the QR (${res.status}).`);
        setPv(j as StartPreview);
      } catch (e) { setError(e instanceof Error ? e.message : "Could not read the QR."); }
    })();
  }, [router, token]);

  async function confirm() {
    const a = getAuth();
    if (!a) return;
    setBusy(true); setError("");
    try {
      const here = await whereAmI();
      const res = await fetch("/api/attendance/break-start/approve", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
        body: JSON.stringify({ token, earlier_min: earlier, ...(here ?? {}) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((j as { detail?: string }).detail || `Could not confirm (${res.status}).`);
      setDone(j as StartDone);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not confirm."); }
    finally { setBusy(false); }
  }

  const pressed = pv ? new Date(pv.pressed_at).getTime() : 0;
  const choices = pv ? EARLIER_CHOICES.filter((m) => m <= pv.earliest_earlier_min) : [];

  return (
    <div className="mx-auto max-w-md space-y-4 p-4 pt-8">
      <div className={`${GLASS_CARD} p-6 text-center`}>
        {!pv && !error && (
          <div className="flex flex-col items-center gap-3 py-6 text-zinc-300">
            <Loader2 className="h-8 w-8 animate-spin" /><p>Reading the QR…</p>
          </div>
        )}
        {done && (
          <div className="space-y-3">
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" />
            <p className="text-lg font-semibold text-white">{done.staff_name}&rsquo;s break start is confirmed</p>
            <p className="text-sm text-zinc-300">Break counted from <span className="font-semibold">{hm(done.break_in_at)}</span></p>
            {done.earlier_min > 0 && (
              <p className="text-xs text-amber-300">Moved back {done.earlier_min} min from the press at {hm(done.pressed_at)}. This is recorded.</p>
            )}
          </div>
        )}
        {pv && !done && (
          <div className="space-y-4 text-left">
            <div className="text-center">
              <p className="text-xs uppercase tracking-wide text-zinc-500">Break start · {pv.branch_code}</p>
              <p className="mt-1 text-lg font-semibold text-white">{pv.staff_name}</p>
              <p className="mt-1 text-sm text-zinc-300">
                Pressed Break In at <span className="font-semibold text-white">{hm(pv.pressed_at)}</span>
                <span className="text-zinc-500"> ({pv.minutes_ago} min ago)</span>
              </p>
            </div>
            {!pv.can_confirm ? (
              <p className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{pv.why_not}</p>
            ) : (
              <>
                <p className="text-sm text-zinc-200">When did they really go on break?</p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setEarlier(0)}
                    className={`col-span-2 rounded-xl border px-3 py-2.5 text-sm ${earlier === 0 ? "border-emerald-400 bg-emerald-500/15 text-emerald-100" : "border-white/10 bg-white/5 text-zinc-300"}`}>
                    Just now — at {hm(pv.pressed_at)}
                  </button>
                  {choices.map((m) => (
                    <button key={m} type="button" onClick={() => setEarlier(m)}
                      className={`rounded-xl border px-3 py-2 text-xs ${earlier === m ? "border-amber-400 bg-amber-500/15 text-amber-100" : "border-white/10 bg-white/5 text-zinc-300"}`}>
                      {m} min earlier · {hm(new Date(pressed - m * 60000).toISOString())}
                    </button>
                  ))}
                </div>
                {choices.length === 0 && (
                  <p className="text-[11px] text-zinc-500">It cannot go earlier: they clocked in or ended a break just before.</p>
                )}
                <button type="button" disabled={busy} onClick={() => void confirm()}
                  className="w-full rounded-xl bg-emerald-600 py-3.5 text-base font-bold text-white hover:bg-emerald-500 disabled:opacity-40">
                  {busy ? "Confirming…" : earlier ? `Confirm — break from ${hm(new Date(pressed - earlier * 60000).toISOString())}` : "Confirm the start"}
                </button>
              </>
            )}
          </div>
        )}
        {error && !done && (
          <div className="mt-3 space-y-3">
            {!pv && <XCircle className="mx-auto h-14 w-14 text-red-400" />}
            <p className="text-sm text-red-300">{error}</p>
          </div>
        )}
      </div>
      <AlertsButton />
    </div>
  );
}

function ApproveInner() {
  const sp = useSearchParams();
  const startToken = sp.get("s");
  if (startToken !== null) return <StartInner token={startToken} />;
  return <ReturnInner token={sp.get("t") || ""} />;
}

function ReturnInner({ token }: { token: string }) {
  const router = useRouter();
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [result, setResult] = useState<Approved | null>(null);
  const [error, setError] = useState("");
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return;
    const a = getAuth();
    if (!a) {
      router.replace(`/login?next=${encodeURIComponent(`/break-approve?t=${token}`)}`);
      return;
    }
    if (!token) { setState("error"); setError("This QR has no code in it."); return; }
    sent.current = true;
    void (async () => {
      try {
        const here = await whereAmI();
        const res = await fetch("/api/attendance/break-return/approve", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
          body: JSON.stringify({ token, ...(here ?? {}) }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error((j as { detail?: string }).detail || `Could not confirm (${res.status}).`);
        setResult(j as Approved);
        setState("done");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not confirm.");
        setState("error");
      }
    })();
  }, [router, token]);

  return (
    <div className="mx-auto max-w-md space-y-4 p-4 pt-8">
      <div className={`${GLASS_CARD} p-6 text-center`}>
        {state === "working" && (
          <div className="flex flex-col items-center gap-3 py-6 text-zinc-300">
            <Loader2 className="h-8 w-8 animate-spin" />
            <p>Confirming the return…</p>
            <p className="text-xs text-zinc-500">Checking you are at the store — allow location if asked.</p>
          </div>
        )}
        {state === "done" && result && (
          <div className="space-y-3">
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" />
            <p className="text-lg font-semibold text-white">{result.staff_name} is back</p>
            <p className="text-sm text-zinc-300">
              Break {hm(result.break_in_at)} – {hm(result.break_out_at)} · <span className="font-semibold">{result.minutes} min</span>
            </p>
            <p className={`text-xs ${result.basis === "request" ? "text-zinc-400" : "text-amber-300"}`}>
              {result.basis === "request"
                ? `Confirmed within ${result.grace_min} min of the request, so the break ends when they asked.`
                : `Confirmed more than ${result.grace_min} min after the request, so the break ends now.`}
            </p>
          </div>
        )}
        {state === "error" && (
          <div className="space-y-3">
            <XCircle className="mx-auto h-14 w-14 text-red-400" />
            <p className="text-base font-semibold text-white">Not confirmed</p>
            <p className="text-sm text-red-300">{error}</p>
          </div>
        )}
      </div>
      <AlertsButton />
    </div>
  );
}

export default function BreakApprovePage() {
  return (
    <Suspense fallback={null}>
      <ApproveInner />
    </Suspense>
  );
}
