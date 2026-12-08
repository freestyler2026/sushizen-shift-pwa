"use client";

/**
 * What the person in charge lands on after scanning a return QR with the
 * phone's camera. It confirms the return as soon as it opens: the scan is the
 * decision, and a second tap would only add the delay the QR exists to remove.
 *
 * Not signed in: the login page brings them back here (?next=).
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

const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function ApproveInner() {
  const sp = useSearchParams();
  const router = useRouter();
  const token = sp.get("t") || "";
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [result, setResult] = useState<Approved | null>(null);
  const [error, setError] = useState("");
  const [alerts, setAlerts] = useState("");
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
        const res = await fetch("/api/attendance/break-return/approve", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
          body: JSON.stringify({ token }),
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
