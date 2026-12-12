// src/app/attendance/page.tsx
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Fingerprint,
  CheckCircle2,
  QrCode,
  Camera,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  MapPinOff,
  Navigation,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Plus,
  Square,
  MessageSquare,
  Coffee,
} from "lucide-react";
import { prepareDataUrl } from "@/lib/image-compress";
import { getAuth, getAuthHeaders, canAccessAttendancePage } from "@/lib/auth";
import { ACTION_NOUN, isNetworkFailure } from "@/lib/attendanceErrors";
import { GLASS_CARD } from "@/lib/ui-tokens";
import BreakReturnPanel from "@/components/BreakReturnPanel";

// ─── Types ───────────────────────────────────────────────────────────────────

interface AttendanceSession {
  id: string;
  city: string;
  branch_code: string;
  staff_name: string;
  work_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  check_in_gps_ok: boolean | null;
  check_out_gps_ok: boolean | null;
  check_in_distance_m: number | null;
  check_out_distance_m: number | null;
}

interface AttendanceVisit {
  id: string;
  session_id: string;
  branch_code: string;
  visit_start: string;
  visit_end: string | null;
  gps_ok: boolean | null;
  distance_m: number | null;
}

interface AttendanceBreak {
  id: string;
  session_id: string;
  break_in_at: string;
  break_out_at: string | null;
  duration_min: number | null;
  reminder_sent: boolean;
  /** Set once the person asked to return at a branch that confirms by QR. */
  return_requested_at?: string | null;
  approved_by?: string | null;
  end_basis?: string | null;
}

interface TodayData {
  today: string;
  passkey_count: number;
  gps_exempt?: boolean;
  multi_branch?: boolean;
  session: AttendanceSession | null;
  visits: AttendanceVisit[];
  breaks: AttendanceBreak[];
  open_session_yesterday: AttendanceSession | null;
  scheduled_shift: { start_hour: number; end_hour: number; role: string; branch_code: string; is_split?: boolean } | null;
  lateness_min: number | null;
  /** Whether being late can cost this person the meal allowance. Manila only —
      there is none in Dubai, and a Dubai monthly salary carries no late
      deduction either. */
  late_costs_meal_allowance?: boolean;
  shift_elapsed_min: number | null;
  geofence_m?: number | null;
  break_allowance?: { allowance_min: number; is_split: boolean; from_roster: boolean };
  in_store?: {
    required: boolean;
    confirmed_at: string | null;
    method: string;
    has_photo: boolean;
  };
}

// ─── WebAuthn helpers (native API) ───────────────────────────────────────────

function b64uDecode(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function b64uEncode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

function credentialToJSON(cred: PublicKeyCredential): Record<string, unknown> {
  const resp = cred.response;
  if (resp instanceof AuthenticatorAssertionResponse) {
    return {
      id: cred.id,
      rawId: b64uEncode(cred.rawId),
      type: cred.type,
      response: {
        authenticatorData: b64uEncode(resp.authenticatorData),
        clientDataJSON: b64uEncode(resp.clientDataJSON),
        signature: b64uEncode(resp.signature),
        userHandle: resp.userHandle ? b64uEncode(resp.userHandle) : null,
      },
      clientExtensionResults: cred.getClientExtensionResults(),
    };
  }
  if (resp instanceof AuthenticatorAttestationResponse) {
    return {
      id: cred.id,
      rawId: b64uEncode(cred.rawId),
      type: cred.type,
      response: {
        attestationObject: b64uEncode(resp.attestationObject),
        clientDataJSON: b64uEncode(resp.clientDataJSON),
        transports: "getTransports" in resp && typeof resp.getTransports === "function"
          ? (resp as AuthenticatorAttestationResponse & { getTransports(): string[] }).getTransports()
          : [],
      },
      clientExtensionResults: cred.getClientExtensionResults(),
    };
  }
  return { id: cred.id, rawId: b64uEncode(cred.rawId), type: cred.type };
}

async function webauthnRegister(
  options: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const pubKey = options as PublicKeyCredentialCreationOptionsJSON;
  const createOptions: CredentialCreationOptions = {
    publicKey: {
      rp: pubKey.rp as PublicKeyCredentialRpEntity,
      user: {
        id: b64uDecode(pubKey.user.id as string).buffer as ArrayBuffer,
        name: pubKey.user.name as string,
        displayName: pubKey.user.displayName as string,
      },
      challenge: b64uDecode(pubKey.challenge as string).buffer as ArrayBuffer,
      pubKeyCredParams: pubKey.pubKeyCredParams as PublicKeyCredentialParameters[],
      timeout: (pubKey.timeout as number | undefined) ?? 60000,
      attestation: (pubKey.attestation as AttestationConveyancePreference | undefined) ?? "none",
      authenticatorSelection: pubKey.authenticatorSelection as AuthenticatorSelectionCriteria | undefined,
      excludeCredentials: ((pubKey.excludeCredentials ?? []) as Array<{ id: string; type: string; transports?: string[] }>).map((c) => ({
        id: b64uDecode(c.id).buffer as ArrayBuffer,
        type: c.type as PublicKeyCredentialType,
        transports: (c.transports ?? []) as AuthenticatorTransport[],
      })),
    },
    signal,
  };
  const cred = await navigator.credentials.create(createOptions);
  if (!cred) throw new Error("Registration cancelled");
  return credentialToJSON(cred as PublicKeyCredential);
}

/** How long the whole clock-in/out attempt may take before it is abandoned.
    `PublicKeyCredentialRequestOptions.timeout` is a hint the platform is free
    to ignore, and on Android it routinely does: navigator.credentials.get()
    neither resolves nor rejects, the one `busy` flag that labels every button
    stays true, and the screen reads "Authenticating..." until the app is
    killed. Reported from PAR on 2026-09-11 after 9h22m on shift. */
const ACTION_TIMEOUT_MS = 45000;

async function webauthnAuthenticate(
  options: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const pubKey = options as PublicKeyCredentialRequestOptionsJSON;
  const getOptions: CredentialRequestOptions = {
    publicKey: {
      challenge: b64uDecode(pubKey.challenge as string).buffer as ArrayBuffer,
      rpId: pubKey.rpId as string | undefined,
      timeout: (pubKey.timeout as number | undefined) ?? 60000,
      userVerification: (pubKey.userVerification as UserVerificationRequirement | undefined) ?? "required",
      allowCredentials: ((pubKey.allowCredentials ?? []) as Array<{ id: string; type: string; transports?: string[] }>).map((c) => ({
        id: b64uDecode(c.id).buffer as ArrayBuffer,
        type: c.type as PublicKeyCredentialType,
        transports: (c.transports ?? []) as AuthenticatorTransport[],
      })),
    },
    // The only thing that actually stops a hung platform sheet.
    signal,
  };
  const cred = await navigator.credentials.get(getOptions);
  if (!cred) throw new Error("Authentication cancelled");
  return credentialToJSON(cred as PublicKeyCredential);
}

type PublicKeyCredentialCreationOptionsJSON = {
  rp: { name: string; id?: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: PublicKeyCredentialParameters[];
  timeout?: number;
  attestation?: string;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  excludeCredentials?: Array<{ id: string; type: string; transports?: string[] }>;
};
type PublicKeyCredentialRequestOptionsJSON = {
  challenge: string;
  rpId?: string;
  timeout?: number;
  userVerification?: string;
  allowCredentials?: Array<{ id: string; type: string; transports?: string[] }>;
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

// City → IANA timezone (no DST in either location)
function cityTz(city?: string | null): string {
  return (city ?? "manila").toLowerCase() === "dubai" ? "Asia/Dubai" : "Asia/Manila";
}

// Format ISO → local time string. tz defaults to Asia/Manila but accepts city-derived tz.
function fmtTime(iso: string | null, tz = "Asia/Manila"): string {
  if (!iso) return "--:--";
  try {
    return new Date(iso).toLocaleTimeString("en-PH", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: tz,
    });
  } catch {
    return "--:--";
  }
}

function minutesBetween(a: string, b: string): number {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);
}

function fmtDuration(minutes: number): string {
  if (minutes <= 0) return "0m";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function GpsIndicator({ ok, distM }: { ok: boolean | null; distM: number | null }) {
  if (ok === null) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-zinc-700/50 px-2 py-0.5 text-[10px] text-zinc-400">
        <MapPinOff size={10} /> No GPS
      </span>
    );
  }
  if (ok) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-900/40 px-2 py-0.5 text-[10px] text-emerald-400">
        <MapPin size={10} /> {distM != null ? `${distM}m` : "In Range"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-900/40 px-2 py-0.5 text-[10px] text-amber-400">
      <Navigation size={10} /> {distM != null ? `${distM}m (Out of Range)` : "Out of Range"}
    </span>
  );
}

// ─── Constants ────────────────────────────────────────────────────────────────

// GPS positions are considered fresh for 5 minutes after acquisition.
// Defined outside the component so it is never re-created on every render.
const GPS_TTL_MS = 5 * 60 * 1000;

// ─── Main Component ───────────────────────────────────────────────────────────

export default function AttendancePage() {
  const router = useRouter();
  const [auth, setAuth] = useState<ReturnType<typeof getAuth> | null>(null);
  const [data, setData] = useState<TodayData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [mealAllowanceBanner, setMealAllowanceBanner] = useState<{ amount: number; isBonus?: boolean } | null>(null);
  // Policies this person has not acknowledged yet. Published documents used to
  // live only behind a menu item nobody opened: four reached their deadline
  // with 1 of 62 acknowledged, and a fifth was at 0 with two days left. The
  // reading itself is cheap — one person cleared four in ninety seconds — so
  // what was missing was arriving at the page at all. This is the screen
  // everybody opens twice a day.
  const [pendingPolicies, setPendingPolicies] = useState<{
    id: number; title: string; acknowledgement_deadline: string | null;
  }[]>([]);

  const [probationStatus, setProbationStatus] = useState<{
    is_probation: boolean;
    graduated?: boolean;
    current_cycle?: { absent_count: number; late_count: number; total_late_minutes: number; cycle_end_date?: string; termination_flagged?: boolean };
    rolling_30d?: { absent_count: number; late_count: number; total_late_minutes: number };
  } | null>(null);
  const [gpsPos, setGpsPos] = useState<GeolocationPosition | null>(null);
  const [gpsAcquiredAt, setGpsAcquiredAt] = useState<number | null>(null); // ms epoch
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null); // metres
  const [gpsError, setGpsError] = useState("");
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);
  const [gpsGuideTab, setGpsGuideTab] = useState<"ios" | "android">("ios");

  // Refs for GPS state — let doAction read the current GPS without a stale closure.
  // Without refs, doAction (which is memoised) would capture the initial null values.
  const gpsPosRef = useRef<GeolocationPosition | null>(null);
  const gpsAcquiredAtRef = useRef<number | null>(null);

  // GPS TTL: position valid for 5 minutes (GPS_TTL_MS is defined outside the component)
  const gpsValid = gpsPos !== null && gpsAcquiredAt !== null && Date.now() - gpsAcquiredAt < GPS_TTL_MS;
  const [visitBranch, setVisitBranch] = useState("");
  const [visitPickerOpen, setVisitPickerOpen] = useState(false);
  const [branchList, setBranchList] = useState<string[]>([]);
  // Triggers elapsed-time re-render every minute while on shift
  const [, setElapsedTick] = useState(0);
  // Regularization / correction request form
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionField, setCorrectionField] = useState<"check_in" | "check_out" | "both">("check_out");
  const [correctionCheckIn, setCorrectionCheckIn] = useState("");
  const [correctionCheckOut, setCorrectionCheckOut] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [correctionDone, setCorrectionDone] = useState(false);
  /** What this person has already asked for. The screen used to POST these and
   *  never read them back, so a day waiting on approval looked identical to a
   *  day nobody had reported: the banner asked again on every open, and the
   *  same request went in again. Sita Gurmachhan sent four for 14 Sep and
   *  three for 15 Sep before anyone worked out why. */
  const [myCorrections, setMyCorrections] = useState<{
    work_date: string; requested_check_in: string | null;
    requested_check_out: string | null; status: string;
    reviewed_by: string | null; created_at: string;
  }[]>([]);
  // Missed clock-out correction (for open session from previous day)
  const [unclosedCorrOpen, setUnclosedCorrOpen] = useState(false);
  const [unclosedCorrCheckOut, setUnclosedCorrCheckOut] = useState("");
  const [unclosedCorrReason, setUnclosedCorrReason] = useState("");
  const [unclosedCorrBusy, setUnclosedCorrBusy] = useState(false);
  const [unclosedCorrDone, setUnclosedCorrDone] = useState(false);
  const [lateBannerDismissed, setLateBannerDismissed] = useState(false);
  const [showClockOutConfirm, setShowClockOutConfirm] = useState(false);
  const [showOtPrompt, setShowOtPrompt] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [photoOpen, setPhotoOpen] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);
  const [proofTime, setProofTime] = useState("");
  const [proofReason, setProofReason] = useState("");
  const [proofBusy, setProofBusy] = useState(false);
  const [proofDone, setProofDone] = useState(false);
  const [proofError, setProofError] = useState("");
  const [otPromptMinutes, setOtPromptMinutes] = useState(0);
  const pendingOtPromptRef = useRef<number | null>(null);
  /** 連続で失敗した回数。成功で0に戻す。
   *
   *  Android は「この端末に該当する鍵が無い」を `NotAllowedError` で返す。
   *  `NotImplementedError` を見ている分岐には入らないので、該当鍵が無い人にも
   *  「もう一度押してください」と案内していた。**押しても通らない。**
   *  Alex Delgado はこれを30日で124回繰り返し、その間PARが毎日StoreHubから
   *  手入力していた。2回続けて失敗したら、押し直しではなく登録に誘導する。 */
  const consecutiveFailRef = useRef(0);
  const [wfhToday, setWfhToday] = useState(false);
  const [wfhBusy, setWfhBusy] = useState(false);
  const wfhTodayRef = useRef(false);
  const gpsExemptRef = useRef(false);
  const multiBranchRef = useRef(false);
  const [breaks, setBreaks] = useState<AttendanceBreak[]>([]);
  const [breakElapsedSec, setBreakElapsedSec] = useState(0);
  const breakTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const breakReminderRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ─── Auth guard ───────────────────────────────────────────────────────────
  useEffect(() => {
    const a = getAuth();
    if (!a) { setLoading(false); router.replace("/login?next=%2Fattendance"); return; }
    if (!canAccessAttendancePage(a)) { setLoading(false); router.replace("/request"); return; }
    setAuth(a);
  }, [router]);

  // ─── Load today's status ──────────────────────────────────────────────────
  // silent=true: swallows errors (used after a successful action so the action
  // success message is not overwritten by a transient network hiccup)
  const fetchToday = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
    const a = getAuth();
    if (!a) return;
    try {
      const res = await fetch(`/api/attendance/today`, {
        credentials: "same-origin",
        headers: getAuthHeaders(a),
        cache: "no-store",
      });
      if (!res.ok) {
        if (res.status === 401) { router.replace("/login?next=%2Fattendance"); return; }
        const text = await res.text();
        let msg = text;
        try { const j = JSON.parse(text) as { detail?: string; message?: string }; msg = j.detail || j.message || text; } catch { /* non-JSON */ }
        throw new Error(msg);
      }
      const d = await res.json() as TodayData;
      setData(d);
      setBreaks(d.breaks ?? []);
    } catch (e) {
      if (!silent) setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [router]);

  const fetchMyCorrections = useCallback(async () => {
    const a = getAuth();
    if (!a) return;
    try {
      const res = await fetch("/api/attendance/corrections", {
        credentials: "same-origin", headers: getAuthHeaders(a), cache: "no-store",
      });
      if (!res.ok) return;
      const j = await res.json() as { rows?: typeof myCorrections };
      setMyCorrections(j.rows ?? []);
    } catch { /* the page still works without it; it just cannot say "already sent" */ }
  }, []);

  /** The request already waiting for this date, if there is one. Only pending
   *  counts -- an approved one has already changed the times, and a rejected
   *  one means send another. */
  const pendingCorrectionFor = useCallback((workDate: string) =>
    myCorrections.find((c) => c.work_date === workDate && c.status === "pending"),
    [myCorrections]);

  const fetchWfhStatus = useCallback(async () => {
    const a = getAuth();
    if (!a) return;
    try {
      const res = await fetch(`/api/attendance/wfh_status`, {
        credentials: "same-origin",
        headers: getAuthHeaders(a),
        cache: "no-store",
      });
      if (res.ok) {
        const j = await res.json() as { wfh_today?: boolean };
        const v = !!j.wfh_today;
        setWfhToday(v);
        wfhTodayRef.current = v;
      }
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    if (auth) {
      void fetchToday();
      void fetchWfhStatus();
      void fetchMyCorrections();
    }
  }, [auth, fetchToday, fetchWfhStatus, fetchMyCorrections]);

  // ─── GPS acquisition ──────────────────────────────────────────────────────
  // maximumAge: 0  → always request a fresh fix; never accept a cached browser position.
  // enableHighAccuracy: true → request best available fix (uses GPS chip on mobile).
  // timeout: 15000 → allow up to 15 s for a high-accuracy indoor fix.
  const acquireGps = useCallback((): Promise<GeolocationPosition | null> => {
    return new Promise((resolve) => {
      if (typeof navigator === "undefined" || !navigator.geolocation) {
        setGpsError("GPS is not available on this device.");
        resolve(null);
        return;
      }
      setGpsLoading(true);
      setGpsError("");
      setGpsPermissionDenied(false);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsPos(pos);
          setGpsAcquiredAt(Date.now());
          setGpsAccuracy(pos.coords.accuracy);
          setGpsPermissionDenied(false);
          setGpsLoading(false);
          resolve(pos);
        },
        (err) => {
          if (err.code === 1) {
            // GeolocationPositionError.PERMISSION_DENIED
            setGpsPermissionDenied(true);
            setGpsError("Location access is blocked. Please enable it in your device settings (see guide below).");
          } else if (err.code === 2) {
            // GeolocationPositionError.POSITION_UNAVAILABLE
            setGpsError("Your location could not be determined. Move to an area with better GPS signal and try again.");
          } else if (err.code === 3) {
            // GeolocationPositionError.TIMEOUT
            setGpsError("Location request timed out. Move outside or near a window, then try again.");
          } else {
            setGpsError(`Location error: ${err.message}`);
          }
          setGpsLoading(false);
          resolve(null);
        },
        { timeout: 15000, enableHighAccuracy: true, maximumAge: 0 },
      );
    });
  }, []);

  // ─── Branch list for visit picker ────────────────────────────────────────
  useEffect(() => {
    if (!auth) return;
    const city = (auth.city || "manila").toLowerCase();
    fetch(`/api/admin/attendance/branch-gps?city=${encodeURIComponent(city)}`, {
      credentials: "same-origin",
      headers: getAuthHeaders(auth),
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((j) => setBranchList((j.branches || []).map((b: { branch_code: string }) => b.branch_code)))
      .catch(() => {});
  }, [auth]);

  // ─── Policies still waiting for this person's acknowledgement ────────────
  useEffect(() => {
    if (!auth?.staffName) return;
    const city = (auth.city || "all").toLowerCase();
    fetch(`/api/store/policy-docs?staff_name=${encodeURIComponent(auth.staffName)}&city=${encodeURIComponent(city)}`, {
      credentials: "same-origin",
      headers: getAuthHeaders(auth),
      cache: "no-store",
    })
      .then((r) => (r.ok ? r.json() : { documents: [] }))
      .then((j: { documents?: { id: number; title: string; acknowledged?: boolean;
                                requires_acknowledgement?: boolean;
                                acknowledgement_deadline?: string | null }[] }) => {
        setPendingPolicies(
          (j.documents ?? [])
            .filter((d) => d.requires_acknowledgement && !d.acknowledged)
            .map((d) => ({ id: d.id, title: d.title,
                           acknowledgement_deadline: d.acknowledgement_deadline ?? null })),
        );
      })
      // Silent: a policy reminder must never be the reason somebody cannot
      // see the clock button.
      .catch(() => {});
  }, [auth]);

  // ─── Auto-dismiss success/error messages after 5 s ───────────────────────
  useEffect(() => {
    if (!success) return;
    const t = setTimeout(() => setSuccess(""), 5000);
    return () => clearTimeout(t);
  }, [success]);

  useEffect(() => {
    if (!error) return;
    // Eight seconds is not long enough to read a sentence telling you what to
    // do next on a phone you are holding in a kitchen.
    const t = setTimeout(() => setError(""), 20000);
    return () => clearTimeout(t);
  }, [error]);

  // ─── Keep GPS refs in sync with state ────────────────────────────────────
  // doAction is memoised and would otherwise capture stale null values via closure.
  useEffect(() => { gpsPosRef.current = gpsPos; }, [gpsPos]);
  useEffect(() => { gpsAcquiredAtRef.current = gpsAcquiredAt; }, [gpsAcquiredAt]);
  useEffect(() => { wfhTodayRef.current = wfhToday; }, [wfhToday]);
  useEffect(() => { gpsExemptRef.current = data?.gps_exempt === true; }, [data]);
  useEffect(() => { multiBranchRef.current = data?.multi_branch === true; }, [data]);

  // ─── GPS TTL checker — re-renders every 30 s to clear stale gpsPos ──────
  useEffect(() => {
    if (!gpsAcquiredAt) return;
    const id = setInterval(() => {
      // Force re-render; gpsValid is recomputed on each render
      setElapsedTick((n) => n + 1);
    }, 30_000);
    return () => clearInterval(id);
  }, [gpsAcquiredAt]);

  // ─── Live elapsed-time refresh while on shift ─────────────────────────────
  // Re-renders every 60 s so the Elapsed counter isn't frozen between actions.
  useEffect(() => {
    const checkedIn = !!data?.session?.check_in_at;
    const checkedOut = !!data?.session?.check_out_at;
    if (!checkedIn || checkedOut) return;
    const id = setInterval(() => setElapsedTick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, [data?.session?.check_in_at, data?.session?.check_out_at]);

  // ─── WebAuthn action ──────────────────────────────────────────────────────
  const doAction = useCallback(
    async (action: string, extra: Record<string, unknown> = {}) => {
      const a = getAuth();
      if (!a) return;
      setBusy(true); setError(""); setSuccess("");
      // Everything below has to be able to end. Before this, three of the
      // awaits could hang forever -- the passkey sheet and both fetches -- and
      // the button had no way back.
      const ctrl = new AbortController();
      const killer = setTimeout(() => ctrl.abort(), ACTION_TIMEOUT_MS);
      let timedOut = false;
      ctrl.signal.addEventListener("abort", () => { timedOut = true; });
      try {
        // Use the cached GPS fix if it is still within the 5-minute TTL.
        // Only call acquireGps() when the cached position has expired or was never obtained.
        // This eliminates the 0–15 s re-acquisition wait every time the user taps Clock In/Out.
        const cachedPos = gpsPosRef.current;
        const cachedAt = gpsAcquiredAtRef.current;
        const cacheStillValid =
          cachedPos !== null && cachedAt !== null && Date.now() - cachedAt < GPS_TTL_MS;
        const pos = cacheStillValid ? cachedPos : await acquireGps();
        const lat = pos?.coords.latitude ?? null;
        const lng = pos?.coords.longitude ?? null;
        // How wrong the phone thinks this reading might be. Without it the
        // server compares a fix with a 2 km margin against a 150 m fence as
        // though it were exact, and refuses someone standing in the kitchen.
        const accuracy = pos?.coords.accuracy ?? null;

        // GPS is required for clock-in and clock-out (unless WFH mode or GPS-exempt)
        if ((action === "checkin" || action === "checkout") && !pos && !wfhTodayRef.current && !gpsExemptRef.current) {
          throw new Error("GPS location is required. Please tap 'Get My Location' and ensure location access is allowed in your device settings.");
        }

        const optRes = await fetch(`/api/attendance/action/options`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
          body: JSON.stringify({ action, ...extra }),
          signal: ctrl.signal,
        });
        if (!optRes.ok) {
          const e = await optRes.json().catch(() => ({ detail: "Error" }));
          throw new Error(e.detail || "Failed to get options");
        }
        const { state_token, options } = await optRes.json();
        const credential = await webauthnAuthenticate(options as Record<string, unknown>, ctrl.signal);

        const verRes = await fetch(`/api/attendance/action/verify`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
          body: JSON.stringify({ state_token, credential, action, lat, lng, accuracy, ...extra }),
          signal: ctrl.signal,
        });
        if (!verRes.ok) {
          const e = await verRes.json().catch(() => ({ detail: "Error" }));
          throw new Error(e.detail || "Authentication failed");
        }
        const verJson = await verRes.json().catch(() => ({}));
        const labels: Record<string, string> = {
          checkin: "Clocked in ✓",
          checkout: "Clocked out ✓",
          visit_start: "Visit started ✓",
          visit_end: "Visit ended ✓",
          break_in: "Break started ✓",
          break_out: "Break ended ✓",
          break_return_request: "Return requested — show the QR to your PIC ✓",
        };
        consecutiveFailRef.current = 0;
        setSuccess(labels[action] ?? "Done ✓");
        if (action === "break_in") {
          // A warning, never a refusal (owner, 2026-12-08): say how many were
          // already on break here when the branch has a cap.
          const cw = (verJson as { concurrency_warning?: { already_on_break: number; cap: number } | null })?.concurrency_warning;
          const startQr = !!(verJson as { start_needs_qr?: boolean })?.start_needs_qr;
          const parts = ["Break started ✓"];
          if (startQr) parts.push("show the QR to your PIC to confirm the start");
          if (cw) parts.push(`${cw.already_on_break} already on break here (limit ${cw.cap}). Your manager can see this.`);
          if (parts.length > 1) setSuccess(parts.join(" — "));
        }
        if (action === "checkout") {
          setVisitPickerOpen(false);
          // Show Probation bonus banner (2,000 PHP)
          if (verJson?.probation_bonus_awarded === true) {
            setMealAllowanceBanner({ amount: 2000, isBonus: true });
            setTimeout(() => setMealAllowanceBanner(null), 10000);
          } else if (verJson?.meal_allowance_awarded === true) {
            // Show regular Meal Allowance banner
            setMealAllowanceBanner({ amount: Number(verJson.meal_allowance_amount || 50) });
            setTimeout(() => setMealAllowanceBanner(null), 8000);
          }
          // Update probation status
          if (verJson?.probation && verJson.probation.is_probation) {
            setProbationStatus(verJson.probation);
          }
          // Show OT prompt if overtime was detected before checkout
          if (pendingOtPromptRef.current !== null) {
            setOtPromptMinutes(pendingOtPromptRef.current);
            pendingOtPromptRef.current = null;
            setTimeout(() => setShowOtPrompt(true), 800);
          }
        }
        if (action === "break_in") {
          const newBreak = (verJson as { break?: { break_in_at?: string } })?.break;
          if (newBreak?.break_in_at) {
            scheduleBreakReminder(newBreak.break_in_at);
          }
          // Request notification permission and subscribe to push
          if (typeof Notification !== "undefined" && Notification.permission === "default") {
            await Notification.requestPermission().catch(() => {});
          }
          void subscribeBreakPush();
        }
        if (action === "break_out") {
          if (breakReminderRef.current) { clearTimeout(breakReminderRef.current); breakReminderRef.current = null; }
        }
        await fetchToday({ silent: true });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        // DOMException has .name ("NotAllowedError", "AbortError"); check both name and message
        const eName = e instanceof DOMException ? e.name : "";
        const isUserCancelled =
          eName === "NotAllowedError" || eName === "AbortError" ||
          msg.includes("AbortError") || msg.includes("User cancelled") || msg.includes("NotAllowedError");
        // "Not implemented" / "NotImplementedError" means the passkey credential is not found on
        // this device (e.g. registered on a different phone, or device was reset).
        // Shown on some Android Chrome versions when allowCredentials has no local match.
        const isPasskeyMissing =
          eName === "NotImplementedError" || eName === "NotSupportedError" ||
          msg.toLowerCase().includes("not implemented") || msg.toLowerCase().includes("not supported");
        consecutiveFailRef.current += 1;
        // Tell the server the attempt ended with nothing written. Fire and
        // forget: the person is standing there and must not wait on a report
        // about their own failure, and a failure to record must never become
        // a second failure they can see.
        void fetch("/api/attendance/action/gave-up", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
          body: JSON.stringify({
            action,
            outcome: timedOut ? "timed_out"
              : isPasskeyMissing ? "passkey_missing"
              : isUserCancelled ? "cancelled" : "error",
            detail: msg.slice(0, 200),
          }),
        }).catch(() => { /* nothing to do about it here */ });

        if (timedOut) {
          // Distinct from a cancel: nothing was recorded, and saying so is the
          // difference between trying again and standing there.
          setError(
            "The passkey check did not finish. Nothing was recorded — tap the button again. " +
            "If it stops a second time, tap \"Register this device\" below, then try once more.",
          );
        } else if (isUserCancelled) {
          // A cancel used to say nothing at all. The reasoning was that
          // somebody who backs out on purpose does not need telling -- but the
          // browser reports NotAllowedError for a sheet that timed out, a
          // phone that was put down mid-prompt, and a fingerprint that failed
          // a few times, none of which the person reads as "I cancelled".
          // The screen simply went back to normal and they walked away
          // believing they had clocked in. Peter Villafuerte lost a whole
          // morning that way on 17 Sep, and found out at 16:21.
          //
          // So say the one thing that matters: nothing was written. It goes in
          // the red banner on purpose -- standing in the office not clocked in
          // is a problem the person has to act on, and the quiet version of
          // this message is what cost him the morning.
          // 2回目からは押し直しを勧めない。同じ理由で失敗しているなら、
          // 原因は押し方ではなく「この端末に鍵が無い」である可能性が高い。
          const again = consecutiveFailRef.current >= 2;
          setError(
            again
              ? (action === "checkin"
                  ? "Not clocked in, and the passkey check has now failed "
                    + consecutiveFailRef.current
                    + " times in a row. This phone may not hold your passkey. "
                    + "Tap \"Register this device\" below, then tap Clock In again."
                  : "Nothing was recorded, and the passkey check has now failed "
                    + consecutiveFailRef.current
                    + " times in a row. Tap \"Register this device\" below, then try again.")
              : (action === "checkin"
                  ? "Not clocked in. The passkey check did not complete, so nothing was recorded. Tap Clock In again."
                  : "Nothing was recorded — the passkey check did not complete. Tap the button again.")
          );
        } else if (!isPasskeyMissing && isNetworkFailure(e, msg)) {
          // The browser's own words ("Failed to fetch", "Load failed", "NetworkError ...") say
          // nothing about the punch. Peter Villafuerte pressed Break Out at 13:39 on 3 Nov 2026,
          // the request never left the phone, and he read the red "Failed to fetch" as done:
          // his break ran to 18:30 on the record. Say that nothing was recorded.
          setError(
            ACTION_NOUN[action]
              ? `No connection — your ${ACTION_NOUN[action]} was NOT recorded. Check your internet (Wi-Fi or data) and tap the button again.`
              : "No connection — nothing was recorded. Check your internet (Wi-Fi or data) and tap the button again.",
          );
        } else {
          setError(
            isPasskeyMissing
              ? "Passkey not found on this device. Please tap \"Register this device\" below to set up your passkey, then try again."
              : msg
          );
        }
      } finally {
        clearTimeout(killer);
        setBusy(false);
      }
    },
    [acquireGps, fetchToday],
  );

  // ─── Device registration ──────────────────────────────────────────────────
  const doRegister = useCallback(async () => {
    const a = getAuth();
    if (!a) return;
    setBusy(true); setError(""); setSuccess(""); setGpsError("");
    // Registration hangs the same way clocking in does, and it is the screen's
    // own suggested remedy — so a stuck remedy leaves no move at all.
    const ctrl = new AbortController();
    const killer = setTimeout(() => ctrl.abort(), ACTION_TIMEOUT_MS);
    let timedOut = false;
    ctrl.signal.addEventListener("abort", () => { timedOut = true; });
    try {
      const optRes = await fetch(`/api/auth/webauthn/register/options`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
        body: JSON.stringify({ friendly_name: "My Device", replace: true }),
        signal: ctrl.signal,
      });
      if (!optRes.ok) {
        const e = await optRes.json().catch(() => ({ detail: "Error" }));
        throw new Error(e.detail || "Failed to get options");
      }
      const { state_token, options } = await optRes.json();
      const credential = await webauthnRegister(options as Record<string, unknown>, ctrl.signal);

      const verRes = await fetch(`/api/auth/webauthn/register/verify`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
        body: JSON.stringify({ state_token, credential, friendly_name: "My Device" }),
        signal: ctrl.signal,
      });
      if (!verRes.ok) {
        const e = await verRes.json().catch(() => ({ detail: "Error" }));
        throw new Error(e.detail || "Registration failed");
      }
      setSuccess("Device registered! You can now clock in.");
      await fetchToday({ silent: true });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      const eName = e instanceof DOMException ? e.name : "";
      const isUserCancelled =
        eName === "NotAllowedError" || eName === "AbortError" ||
        msg.includes("AbortError") || msg.includes("NotAllowedError");
      const isPasskeyMissing =
        eName === "NotImplementedError" || eName === "NotSupportedError" ||
        msg.toLowerCase().includes("not implemented") || msg.toLowerCase().includes("not supported");
      if (timedOut) {
        setError(
          "Registering this device did not finish. Nothing was changed — tap it again. " +
          "If it stops a second time, tell your manager so the record can be corrected for today.",
        );
      } else if (!isUserCancelled) {
        setError(
          isPasskeyMissing
            ? "This device or browser does not support passkeys. Please update Chrome to the latest version, ensure Google Play Services is up to date, and make sure a screen lock (PIN or fingerprint) is set up."
            : msg
        );
      }
    } finally {
      clearTimeout(killer);
      setBusy(false);
    }
  }, [fetchToday]);

  // ─── Derived state ────────────────────────────────────────────────────────

  const session = data?.session ?? null;
  const visits = data?.visits ?? [];
  const passkeyCount = data?.passkey_count ?? 0;
  const gpsExempt = data?.gps_exempt === true;
  const multiBranch = data?.multi_branch === true;
  // Fallback uses city-aware local date so Manila/Dubai midnight never shows yesterday
  const tz = cityTz(auth?.city);
  const today = data?.today ?? new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  // The break the roster actually published: on a split day, the gap to the
  // second segment. This used to assume two hours for every split day, which
  // is right for 227 of them and wrong for the three where the roster leaves
  // 60 or 150 — those staff were shown a countdown that was not theirs.
  const breakLimitSec = (data?.break_allowance?.allowance_min
    ?? (data?.scheduled_shift?.is_split ? 120 : 60)) * 60;
  const breakWarnSec = breakLimitSec - 10 * 60; // warn 10 min before limit
  const isCheckedIn = !!session?.check_in_at;
  const isCheckedOut = !!session?.check_out_at;
  const activeBreak = breaks.find((b) => b.break_in_at && !b.break_out_at) ?? null;
  const isOnBreak = !!activeBreak;
  // Stable, or the return panel would reload its status on every render.
  const onRequestReturn = useCallback(() => { void doAction("break_return_request"); }, [doAction]);
  const onReturnConfirmed = useCallback((by: string | null | undefined) => {
    setSuccess(`Return confirmed${by ? ` by ${by}` : ""} ✓`);
    if (breakReminderRef.current) { clearTimeout(breakReminderRef.current); breakReminderRef.current = null; }
    void fetchToday({ silent: true });
  }, [fetchToday]);

  const onStartConfirmed = useCallback((by: string | null | undefined, earlierMin: number) => {
    setSuccess(earlierMin > 0
      ? `Break start confirmed${by ? ` by ${by}` : ""} — moved back ${earlierMin} min ✓`
      : `Break start confirmed${by ? ` by ${by}` : ""} ✓`);
    void fetchToday({ silent: true });
  }, [fetchToday]);

  // Re-schedule break reminder on page load if a break is already active
  useEffect(() => {
    if (activeBreak?.break_in_at) {
      scheduleBreakReminder(activeBreak.break_in_at);
    }
    return () => {
      if (breakReminderRef.current) { clearTimeout(breakReminderRef.current); breakReminderRef.current = null; }
    };
  }, [activeBreak?.break_in_at]);
  const openVisits = visits.filter((v) => !v.visit_end);
  const closedVisits = visits.filter((v) => v.visit_end);
  // Branches already being visited (open visit) are excluded from picker to avoid duplicates
  const availableBranches = branchList.filter(
    (b) => !openVisits.some((v) => v.branch_code.toUpperCase() === b.toUpperCase()),
  );
  // Math.max(0, ...) guards against client/server clock skew producing negative elapsed time
  const workedMinutes = isCheckedIn
    ? Math.max(0, minutesBetween(session!.check_in_at!, isCheckedOut ? session!.check_out_at! : new Date().toISOString()))
    : 0;
  const wauSupported = typeof window !== "undefined" && !!window.PublicKeyCredential;

  /**
   * The photo route, for when the code will not scan.
   *
   * Not a daily task — it is the second step only when the first one fails.
   * Compressed in the browser first: a phone photo is larger than the platform
   * will accept, and without this every upload fails regardless of signal.
   */
  const sendInStorePhoto = async (file: File) => {
    setPhotoBusy(true); setPhotoError("");
    try {
      const a = getAuth();
      if (!a) { setPhotoError("Please log in again, then take the photo."); return; }
      const dataUrl = await prepareDataUrl(file);
      const pos = gpsPos?.coords;
      const res = await fetch("/api/store/attendance/confirm-in-store", {
        method: "POST",
        headers: getAuthHeaders(a),
        body: JSON.stringify({
          city: a?.city, method: "photo", photo: dataUrl,
          lat: pos?.latitude ?? null, lng: pos?.longitude ?? null,
        }),
      });
      const raw = await res.text();
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(raw); } catch { /* 413 arrives as text/plain */ }
      if (res.status === 413) {
        setPhotoError("That photo is too large even after shrinking. Take one more, further back.");
        return;
      }
      if (!res.ok) {
        setPhotoError(String(body.detail || "Could not send. Try once more."));
        return;
      }
      setPhotoOpen(false);
      await fetchToday({ silent: true });
    } catch {
      setPhotoError("Could not send the photo. Check your signal and try again.");
    } finally {
      setPhotoBusy(false);
    }
  };

  /**
   * When the fence refuses a clock-in.
   *
   * The refusal used to have a way round it — declaring a work-from-home day,
   * which switched the distance check off for that person for that day. That is
   * closed to store staff now, so the refusal has to lead somewhere or it is a
   * red box and nothing else. Someone at their own counter with a poor fix
   * still has to be able to say what time they started.
   *
   * The photo is the store clock, in shot. It goes to the same review queue
   * managers already use, and it can be filed for a day with no session at all.
   */
  const sendClockProof = async (file: File) => {
    setProofBusy(true); setProofError("");
    try {
      const a = getAuth();
      if (!a) { setProofError("Please log in again."); return; }
      if (!proofTime) { setProofError("Enter the time on the store clock first."); return; }
      const dataUrl = await prepareDataUrl(file);
      const res = await fetch("/api/attendance/corrections", {
        method: "POST",
        headers: getAuthHeaders(a),
        body: JSON.stringify({
          work_date: today,
          requested_check_in: proofTime,
          reason: proofReason || "Could not clock in — GPS reported me outside the branch",
          photo: dataUrl,
        }),
      });
      const raw = await res.text();
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(raw); } catch { /* 413 arrives as text/plain */ }
      if (res.status === 413) {
        setProofError("That photo is too large even after shrinking. Take one more, further back.");
        return;
      }
      if (!res.ok) { setProofError(String(body.detail || "Could not send. Try once more.")); return; }
      setProofDone(true);
    } catch {
      setProofError("Could not send. Check your signal and try again.");
    } finally {
      setProofBusy(false);
    }
  };

  // ─── Break elapsed timer ──────────────────────────────────────────────────
  useEffect(() => {
    if (activeBreak) {
      const update = () => {
        const elapsed = Math.floor((Date.now() - new Date(activeBreak.break_in_at).getTime()) / 1000);
        setBreakElapsedSec(Math.max(0, elapsed));
      };
      update();
      breakTimerRef.current = setInterval(update, 1000);
    } else {
      if (breakTimerRef.current) { clearInterval(breakTimerRef.current); breakTimerRef.current = null; }
      setBreakElapsedSec(0);
    }
    return () => { if (breakTimerRef.current) { clearInterval(breakTimerRef.current); breakTimerRef.current = null; } };
  }, [activeBreak]);

  // ─── Break push subscription ──────────────────────────────────────────────
  async function subscribeBreakPush() {
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
      const reg = await navigator.serviceWorker.register("/sw-push.js");
      await navigator.serviceWorker.ready;
      const a = getAuth();
      if (!a) return;
      const keyRes = await fetch(`/api/attendance/vapid-public-key`, {
        credentials: "same-origin",
        headers: getAuthHeaders(a),
      });
      if (!keyRes.ok) return;
      const { public_key: vapidKey } = await keyRes.json() as { public_key: string };
      if (!vapidKey) return;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: vapidKey,
      });
      const subJson = sub.toJSON();
      await fetch(`/api/attendance/break-push-subscribe`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
        body: JSON.stringify({
          endpoint: subJson.endpoint,
          p256dh: subJson.keys?.p256dh ?? "",
          auth: subJson.keys?.auth ?? "",
        }),
      });
    } catch { /* best-effort */ }
  }

  // Client-side 50-min fallback reminder via SW message (works if tab is open)
  function scheduleBreakReminder(breakInAt: string) {
    if (breakReminderRef.current) { clearTimeout(breakReminderRef.current); breakReminderRef.current = null; }
    const elapsed = Date.now() - new Date(breakInAt).getTime();
    const remaining = breakWarnSec * 1000 - elapsed;
    if (remaining <= 0) return;
    breakReminderRef.current = setTimeout(async () => {
      try {
        if ("serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.getRegistration("/sw-push.js");
          if (reg?.active) {
            reg.active.postMessage({ type: "SHOW_BREAK_REMINDER" });
            return;
          }
        }
      } catch { /* fall through */ }
      // Fallback: browser Notification API
      if (Notification.permission === "granted") {
        new Notification("Break reminder", { body: "10 minutes left on your break — time to head back!" });
      }
    }, remaining);
  }

  // WFH declaration ─────────────────────────────────────────────────────
  async function declareWfh() {
    const a = getAuth();
    if (!a) return;
    setWfhBusy(true); setError("");
    try {
      const res = await fetch(`/api/attendance/wfh_declare`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
      });
      if (res.ok) {
        setWfhToday(true);
        wfhTodayRef.current = true;
        setSuccess("WFH mode activated — GPS not required today ✓");
      } else {
        const j = await res.json().catch(() => ({ detail: "Failed" })) as { detail?: string };
        setError(j.detail || "Failed to declare WFH");
      }
    } catch {
      setError("Failed to declare WFH — please try again");
    } finally {
      setWfhBusy(false);
    }
  }

  // ─── Correction submit ────────────────────────────────────────────────────
  async function submitCorrection() {
    if (!auth || !data) return;
    if (!correctionReason.trim()) return;
    setCorrectionBusy(true);
    try {
      const body: Record<string, string> = {
        work_date: data.today,
        reason: correctionReason.trim(),
      };
      if (session?.id) body.session_id = session.id;
      if ((correctionField === "check_in" || correctionField === "both") && correctionCheckIn)
        body.requested_check_in = correctionCheckIn;
      if ((correctionField === "check_out" || correctionField === "both") && correctionCheckOut)
        body.requested_check_out = correctionCheckOut;

      const r = await fetch(`/api/attendance/corrections`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const j = await r.json() as { detail?: string };
        setError(j.detail || "Failed to submit correction");
        return;
      }
      setCorrectionDone(true); void fetchMyCorrections();
      setCorrectionOpen(false);
      setCorrectionReason("");
    } catch {
      setError("Failed to submit correction — please try again");
    } finally {
      setCorrectionBusy(false);
    }
  }

  // ─── Missed clock-out correction submit ───────────────────────────────────
  async function submitUnclosedCorrection() {
    const unclosed = data?.open_session_yesterday;
    if (!auth || !unclosed) return;
    if (!unclosedCorrCheckOut || !unclosedCorrReason.trim()) return;
    setUnclosedCorrBusy(true);
    try {
      const body: Record<string, string> = {
        work_date: unclosed.work_date,
        session_id: unclosed.id,
        requested_check_out: unclosedCorrCheckOut,
        reason: unclosedCorrReason.trim(),
      };
      const r = await fetch(`/api/attendance/corrections`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        const j = await r.json() as { detail?: string };
        setError(j.detail || "Failed to submit correction");
        return;
      }
      setUnclosedCorrDone(true); void fetchMyCorrections();
      setUnclosedCorrOpen(false);
      setUnclosedCorrReason("");
    } catch {
      setError("Failed to submit correction — please try again");
    } finally {
      setUnclosedCorrBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-violet-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md px-4 py-6 space-y-4">
      {/* Header */}
      <div className="flex items-center gap-2">
        <Fingerprint size={22} className="text-violet-400" />
        <div>
          <h1 className="text-lg font-semibold text-white">Attendance</h1>
          {auth?.staffName && (
            <p className="text-xs text-zinc-400">{auth.staffName}</p>
          )}
        </div>
        <span className="ml-auto text-xs text-zinc-500">{today}</span>
      </div>

      {/* Alerts */}
      {error && (
        <div className="space-y-2">
          <div className="flex items-start gap-2 rounded-xl bg-red-900/30 border border-red-700/40 px-3 py-2.5 text-sm text-red-300">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        </div>
      )}
      {/* Somewhere to go, or it is just a red box.
       *
       *  This used to appear only when the fence turned somebody away -- when
       *  GPS worked and the server said "too far". Somebody whose phone will
       *  not give a position at all got the settings guide and nothing else,
       *  so if the guide did not help there was no way to start a shift.
       *  Sita Gurmachhan spent three days in that state and filed a correction
       *  every evening instead (2026-09-14 to 16).
       *
       *  Nothing here clocks anybody in: it sends a photo of the store clock
       *  for a manager to approve, so opening it up does not open the fence. */}
      {!isCheckedIn && (/too far/i.test(error) || gpsPermissionDenied
                        || (!!gpsError && !gpsLoading)) && (
        <div className="space-y-2">
          {!(/too far/i.test(error)) && !proofDone && (
            <p className="px-1 text-xs text-zinc-400">
              Cannot get your location? You can still start your shift — send a
              photo of the store clock and your manager will record the time.
            </p>
          )}
          {(
            proofDone ? (
              <div className="rounded-xl border border-emerald-600/40 bg-emerald-900/25 px-3 py-2.5 text-sm text-emerald-200">
                Sent. Your manager will see the photo and record your time in.
                You can close this screen.
              </div>
            ) : (
              <div className="rounded-xl border border-amber-600/40 bg-amber-900/20 p-3">
                {!proofOpen ? (
                  <button
                    type="button"
                    onClick={() => { setProofOpen(true); setProofError(""); }}
                    className="text-sm font-semibold text-amber-200 underline underline-offset-2 hover:text-amber-100"
                  >
                    I am at the branch — send my time with a photo
                  </button>
                ) : (
                  <div className="space-y-2">
                    <div className="text-xs text-amber-100/85">
                      Take one photo of the store clock showing the time now, then type that time.
                      Your manager records it from there.
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="time"
                        value={proofTime}
                        onChange={e => setProofTime(e.target.value)}
                        className="rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white"
                        aria-label="Time on the store clock"
                      />
                      <input
                        type="text"
                        value={proofReason}
                        onChange={e => setProofReason(e.target.value)}
                        placeholder="What happened (optional)"
                        className="flex-1 rounded-lg border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white placeholder:text-white/30"
                      />
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/25">
                      <Camera size={14} />
                      {proofBusy ? "Sending…" : "Take photo and send"}
                      <input
                        type="file" accept="image/*" capture="environment" className="hidden"
                        disabled={proofBusy}
                        onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void sendClockProof(f); }}
                      />
                    </label>
                    {proofError && <div className="text-xs text-red-300">{proofError}</div>}
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}
      {success && (
        <div className="flex items-start gap-2 rounded-xl bg-emerald-900/30 border border-emerald-700/40 px-3 py-2.5 text-sm text-emerald-300">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
          <span>{success}</span>
        </div>
      )}
      {/* ── Missed clock-out banner ──────────────────────────────────────────── */}
      {data?.open_session_yesterday && !unclosedCorrDone
        && pendingCorrectionFor(data.open_session_yesterday.work_date) && (() => {
        // Already asked, still waiting. Saying so is the whole fix: the banner
        // used to keep asking, and people answered it again every time.
        const c = pendingCorrectionFor(data.open_session_yesterday!.work_date)!;
        const sentOn = new Intl.DateTimeFormat("en-US",
          { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
            timeZone: cityTz(auth?.city) }).format(new Date(c.created_at));
        return (
          <div className="rounded-2xl border border-violet-500/40 bg-violet-950/30 px-4 py-4">
            <div className="flex items-start gap-2">
              <CheckCircle2 size={16} className="text-violet-300 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-violet-200">
                  Your request has been sent
                </p>
                <p className="text-xs text-violet-200/80 mt-0.5">
                  You asked for {c.work_date} to be closed
                  {c.requested_check_out ? ` at ${c.requested_check_out}` : ""}, sent {sentOn}.
                  It is waiting for a manager to approve it.
                  <span className="block mt-1 text-violet-200/60">
                    Nothing more to do — sending it again does not make it faster.
                  </span>
                </p>
              </div>
            </div>
          </div>
        );
      })()}
      {data?.open_session_yesterday && !unclosedCorrDone
        && !pendingCorrectionFor(data.open_session_yesterday.work_date) && (() => {
        const s = data.open_session_yesterday!;
        const dateLabel = s.work_date;
        const clockInLabel = s.check_in_at
          ? new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: cityTz(auth?.city) }).format(new Date(s.check_in_at))
          : "—";
        return (
          <div className="rounded-2xl border border-orange-500/50 bg-orange-950/30 px-4 py-4 space-y-3">
            <div className="flex items-start gap-2">
              <AlertCircle size={16} className="text-orange-400 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-orange-300">Missed Clock-Out Detected</p>
                <p className="text-xs text-orange-300/70 mt-0.5">
                  Your shift on <span className="font-medium text-orange-200">{dateLabel}</span> was
                  never closed (clocked in at {clockInLabel}, no clock-out recorded).
                </p>
              </div>
            </div>

            {unclosedCorrOpen ? (
              <div className="space-y-2.5 pt-1">
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">What time did you finish work on {dateLabel}?</label>
                  <input
                    type="time"
                    value={unclosedCorrCheckOut}
                    onChange={e => setUnclosedCorrCheckOut(e.target.value)}
                    className="w-full rounded-lg bg-zinc-800 border border-zinc-600 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Reason / details</label>
                  <textarea
                    value={unclosedCorrReason}
                    onChange={e => setUnclosedCorrReason(e.target.value)}
                    rows={2}
                    placeholder="e.g. System error prevented clock-out, finished at 10pm"
                    className="w-full rounded-lg bg-zinc-800 border border-zinc-600 px-3 py-2 text-sm text-white resize-none placeholder:text-zinc-500"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => void submitUnclosedCorrection()}
                    disabled={unclosedCorrBusy || !unclosedCorrCheckOut || !unclosedCorrReason.trim()}
                    className="flex-1 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:opacity-40 px-3 py-2 text-sm font-medium text-white"
                  >
                    {unclosedCorrBusy ? "Submitting…" : "Submit Correction Request"}
                  </button>
                  <button
                    onClick={() => setUnclosedCorrOpen(false)}
                    className="rounded-lg border border-zinc-600 px-3 py-2 text-sm text-zinc-400 hover:text-white"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setUnclosedCorrOpen(true)}
                className="w-full rounded-lg border border-orange-500/60 bg-orange-900/30 hover:bg-orange-900/50 px-3 py-2 text-sm font-medium text-orange-300"
              >
                Submit Missed Clock-Out Request
              </button>
            )}
          </div>
        );
      })()}

      {unclosedCorrDone && (
        <div className="flex items-start gap-2 rounded-xl bg-emerald-900/30 border border-emerald-700/40 px-3 py-2.5 text-sm text-emerald-300">
          <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
          <span>Missed clock-out correction submitted — your manager will review it shortly.</span>
        </div>
      )}

      {/* ── Late / not-clocked-in banner ─────────────────────────────────────── */}
      {data?.scheduled_shift && !lateBannerDismissed && (() => {
        const shift = data.scheduled_shift!;
        const startH = shift.start_hour;
        const base = startH >= 24 ? startH - 24 : startH;
        const mins = Math.round((startH % 1) * 60);
        const period = base >= 12 ? "PM" : "AM";
        const disp = Math.floor(base) % 12 || 12;
        const startLabel = `${disp}:${String(mins).padStart(2, "0")} ${period}`;
        const GRACE = 5;
        const late = data.lateness_min ?? 0;
        const elapsed = data.shift_elapsed_min ?? 0;

        if (data.session?.check_in_at && late > GRACE) {
          return (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-950/25 px-4 py-3 flex items-start gap-2.5">
              <Clock size={15} className="text-amber-400 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-amber-300">
                  You clocked in {late} min late
                </p>
                <p className="text-xs text-amber-300/60 mt-0.5">
                  {/* The meal allowance is a Manila benefit. This sentence went
                      to everyone, so a Dubai staff member on a monthly salary —
                      which carries no late deduction either — was told a loss
                      that cannot happen to them. That is the sentence most
                      likely to make somebody stay late to make it up. The
                      server says whether it applies; the UI does not guess. */}
                  Shift started at {startLabel}.
                  {data.late_costs_meal_allowance && " Meal allowance may not apply today."}
                </p>
              </div>
              <button
                onClick={() => setLateBannerDismissed(true)}
                className="text-amber-500/50 hover:text-amber-400 text-xl leading-none -mt-0.5 shrink-0"
              >
                ×
              </button>
            </div>
          );
        }

        if (!data.session?.check_in_at && elapsed > GRACE) {
          return (
            <div className="rounded-2xl border border-orange-500/40 bg-orange-950/20 px-4 py-3 flex items-start gap-2.5">
              <Clock size={15} className="text-orange-400 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-orange-300">
                  Shift started {elapsed} min ago
                </p>
                <p className="text-xs text-orange-300/60 mt-0.5">
                  Your shift started at {startLabel}. Please clock in now.
                </p>
              </div>
              <button
                onClick={() => setLateBannerDismissed(true)}
                className="text-orange-500/50 hover:text-orange-400 text-xl leading-none -mt-0.5 shrink-0"
              >
                ×
              </button>
            </div>
          );
        }

        return null;
      })()}

      {/* Meal Allowance / Probation bonus banner */}
      {mealAllowanceBanner && (
        <div className={`rounded-2xl border-2 px-5 py-4 text-center shadow-lg ${
          mealAllowanceBanner.isBonus
            ? "border-violet-400/60 bg-violet-950/40 animate-none"
            : "border-yellow-400/60 bg-yellow-950/40"
        }`}>
          <div className="text-2xl mb-1">{mealAllowanceBanner.isBonus ? "🏆" : "🎉"}</div>
          {mealAllowanceBanner.isBonus ? (
            <>
              <div className="text-lg font-bold text-violet-300">
                Perfect Attendance Achieved!
              </div>
              <div className="text-2xl font-bold text-white mt-1">
                +PHP {mealAllowanceBanner.amount.toLocaleString()}
              </div>
              <div className="mt-1 text-xs text-violet-300/70">
                Probation cycle complete — you have earned the special bonus! You now qualify for daily Meal Allowance.
              </div>
            </>
          ) : (
            <>
              <div className="text-lg font-bold text-yellow-300">
                +PHP {mealAllowanceBanner.amount.toFixed(2)} Meal Allowance!
              </div>
              <div className="mt-1 text-xs text-yellow-300/70">
                Perfect attendance today — great work! Your allowance has been recorded.
              </div>
            </>
          )}
        </div>
      )}

      {/* Probation status warning (new employees) */}
      {probationStatus?.is_probation && !probationStatus.graduated && (
        <div className={`rounded-2xl border px-4 py-4 ${
          probationStatus.current_cycle?.termination_flagged
            ? "border-red-500/60 bg-red-950/30"
            : "border-amber-500/40 bg-amber-950/25"
        }`}>
          <div className="flex items-center gap-2 mb-2">
            <span className="text-base font-bold text-amber-300">
              {probationStatus.current_cycle?.termination_flagged ? "⛔ Employment at Risk" : "⚠ Probation Period"}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-black/20 px-2 py-2">
              <div className={`text-xl font-bold ${(probationStatus.current_cycle?.absent_count ?? 0) >= 2 ? "text-red-400" : "text-white"}`}>
                {probationStatus.current_cycle?.absent_count ?? 0}
              </div>
              <div className="text-[10px] text-zinc-500 mt-0.5">Absences</div>
            </div>
            <div className="rounded-xl bg-black/20 px-2 py-2">
              <div className="text-xl font-bold text-white">
                {probationStatus.current_cycle?.late_count ?? 0}
              </div>
              <div className="text-[10px] text-zinc-500 mt-0.5">Late/Early</div>
            </div>
            <div className="rounded-xl bg-black/20 px-2 py-2">
              <div className="text-xl font-bold text-white">
                {Math.round((probationStatus.current_cycle?.total_late_minutes ?? 0) / 60 * 10) / 10}h
              </div>
              <div className="text-[10px] text-zinc-500 mt-0.5">Late Hours</div>
            </div>
          </div>
          {probationStatus.current_cycle?.cycle_end_date && (
            <div className="mt-2 text-xs text-zinc-500 text-center">
              Current cycle ends: {String(probationStatus.current_cycle.cycle_end_date).slice(0, 10)}
            </div>
          )}
          {probationStatus.current_cycle?.termination_flagged && (
            <div className="mt-2 text-xs text-red-400 text-center font-semibold">
              Please contact your manager immediately.
            </div>
          )}
        </div>
      )}

      {/* ── Policies waiting to be read ──────────────────────────────────────
          Placed above the clock card on purpose. It does not block clocking in
          — somebody who cannot start their shift because of a document is a
          worse outcome than an unread document — but it sits between them and
          the button they came to press, which a menu item never did. */}
      {pendingPolicies.length > 0 && (() => {
        const days = (d: string | null) =>
          d === null ? null
            : Math.ceil((new Date(d + "T00:00:00").getTime() - Date.now()) / 86400000);
        const worst = pendingPolicies
          .map((p) => days(p.acknowledgement_deadline))
          .filter((n): n is number => n !== null)
          .sort((a, b) => a - b)[0] ?? null;
        const overdue = worst !== null && worst < 0;
        const soon = worst !== null && worst >= 0 && worst <= 3;
        const when =
          worst === null ? "No deadline set"
            : overdue ? `${-worst} day${worst === -1 ? "" : "s"} overdue`
            : worst === 0 ? "Due today"
            : `Due in ${worst} day${worst === 1 ? "" : "s"}`;
        return (
          <button
            onClick={() => router.push("/store/policy-docs")}
            className={`w-full rounded-2xl border px-4 py-4 text-left transition-colors ${
              overdue ? "border-red-500/60 bg-red-950/30 hover:bg-red-950/45"
                : soon ? "border-amber-500/50 bg-amber-950/25 hover:bg-amber-950/40"
                : "border-sky-500/40 bg-sky-950/25 hover:bg-sky-950/40"
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <span className={`text-base font-bold ${
                overdue ? "text-red-300" : soon ? "text-amber-300" : "text-sky-300"
              }`}>
                {pendingPolicies.length === 1
                  ? "1 policy to read"
                  : `${pendingPolicies.length} policies to read`}
              </span>
              <span className={`text-xs font-semibold shrink-0 ${
                overdue ? "text-red-300" : soon ? "text-amber-300" : "text-zinc-400"
              }`}>{when}</span>
            </div>
            <ul className="mt-2 space-y-0.5">
              {pendingPolicies.slice(0, 2).map((p) => (
                <li key={p.id} className="text-xs text-zinc-300 truncate">• {p.title}</li>
              ))}
              {pendingPolicies.length > 2 && (
                <li className="text-xs text-zinc-500">
                  and {pendingPolicies.length - 2} more
                </li>
              )}
            </ul>
            <div className="mt-2 text-xs text-zinc-400">
              Tap to read and confirm — under a minute each. Clocking in is not affected.
            </div>
          </button>
        );
      })()}

      {/* WebAuthn not supported */}
      {!wauSupported && (
        <div className={`${GLASS_CARD} rounded-2xl p-4 space-y-2`}>
          <p className="text-sm font-semibold text-amber-300">Passkeys not supported on this browser</p>
          <p className="text-xs text-zinc-300">Please use Chrome or Safari on a device that supports biometric authentication (Face ID or fingerprint).</p>
        </div>
      )}

      {/* Device registration */}
      {wauSupported && passkeyCount === 0 && (
        <div className={`${GLASS_CARD} rounded-2xl p-5 space-y-3`}>
          <div className="flex items-center gap-2">
            <Fingerprint size={18} className="text-violet-400" />
            <p className="text-sm font-medium text-white">Register Your Device</p>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Use this device&apos;s face or fingerprint recognition to clock in and out. Register once to get started.
          </p>
          <button
            onClick={doRegister}
            disabled={busy}
            className="w-full rounded-xl bg-violet-600 py-3 text-sm font-semibold text-white disabled:opacity-50 hover:bg-violet-500 transition-colors"
          >
            {busy ? "Registering..." : "Register This Device"}
          </button>
        </div>
      )}

      {/* Status card */}
      {wauSupported && passkeyCount > 0 && (
        <div className={`${GLASS_CARD} rounded-2xl p-5 space-y-4`}>
          {/* Status badge */}
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-500 uppercase tracking-wide">Today&apos;s Status</span>
            {isCheckedOut ? (
              <span className="rounded-full bg-zinc-700/60 px-2.5 py-0.5 text-[11px] font-medium text-zinc-300">Clocked Out</span>
            ) : isCheckedIn && isOnBreak ? (
              <span className="rounded-full bg-amber-900/50 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">On Break</span>
            ) : isCheckedIn ? (
              <span className="rounded-full bg-emerald-900/50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-400">On Shift</span>
            ) : (
              <span className="rounded-full bg-zinc-700/60 px-2.5 py-0.5 text-[11px] font-medium text-zinc-400">Not Clocked In</span>
            )}
          </div>

          {/* Times */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-zinc-900/50 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] text-zinc-500"><LogIn size={10} /> Clock In</div>
              <div className="text-xl font-bold text-white tabular-nums">{fmtTime(session?.check_in_at ?? null, tz)}</div>
              {session?.check_in_at && <GpsIndicator ok={session.check_in_gps_ok} distM={session.check_in_distance_m} />}
            </div>
            <div className="rounded-xl bg-zinc-900/50 p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] text-zinc-500"><LogOut size={10} /> Clock Out</div>
              <div className="text-xl font-bold text-white tabular-nums">{fmtTime(session?.check_out_at ?? null, tz)}</div>
              {session?.check_out_at && <GpsIndicator ok={session.check_out_gps_ok} distM={session.check_out_distance_m} />}
            </div>
          </div>

          {/* Breaks — the times of each Break In / Break Out today, and while
              on break the minutes so far (Yuejim, 2026-12-12: staff could not
              see when their break started without scrolling past the
              location step). */}
          {breaks.length > 0 && (
            <div className="rounded-xl bg-zinc-900/50 p-3 space-y-1.5" data-testid="break-times">
              <div className="grid grid-cols-[1fr_1fr_auto] gap-x-3 text-[10px] text-zinc-500">
                <span className="flex items-center gap-1.5"><Coffee size={10} /> Break In</span>
                <span>Break Out</span>
                <span className="text-right">Minutes</span>
              </div>
              {breaks.map((b) => {
                const open = !b.break_out_at;
                const doneMin = b.duration_min ?? (b.break_out_at ? minutesBetween(b.break_in_at, b.break_out_at) : 0);
                return (
                  <div key={b.id} className="grid grid-cols-[1fr_1fr_auto] items-baseline gap-x-3 tabular-nums">
                    <span className="text-sm font-semibold text-white">{fmtTime(b.break_in_at, tz)}</span>
                    {open ? (
                      <span className="text-sm font-semibold text-amber-300">On break</span>
                    ) : (
                      <span className="text-sm font-semibold text-white">{fmtTime(b.break_out_at, tz)}</span>
                    )}
                    {open ? (
                      <span className="text-right text-sm font-bold text-amber-300">
                        {Math.floor(breakElapsedSec / 60)}m {String(breakElapsedSec % 60).padStart(2, "0")}s
                      </span>
                    ) : (
                      <span className="text-right text-sm text-zinc-300">{doneMin}m</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Duration */}
          {isCheckedIn && (
            <div className="flex items-center justify-between rounded-xl bg-zinc-900/50 px-3 py-2">
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <Clock size={12} /> {isCheckedOut ? "Duration" : "Elapsed"}
              </div>
              <span className="text-sm font-semibold text-white tabular-nums">{fmtDuration(workedMinutes)}</span>
            </div>
          )}

          {/* WFH badge — shown when WFH mode is active */}
          {wfhToday && !isCheckedOut && (
            <div className="flex items-center gap-2 rounded-xl bg-sky-900/40 border border-sky-700/40 px-3 py-2">
              <span className="text-lg">🏠</span>
              <div>
                <p className="text-xs font-semibold text-sky-300">Working From Home Today</p>
                <p className="text-[10px] text-sky-400/70">GPS not required — you can clock in/out from anywhere</p>
              </div>
            </div>
          )}

          {/* GPS required — prominent call-to-action shown BEFORE the clock button */}
          {!isCheckedOut && !gpsValid && !wfhToday && !gpsExempt && (
            <div className="rounded-2xl border-2 border-violet-500 bg-violet-950/60 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Navigation size={18} className="text-violet-300 shrink-0" />
                <p className="text-sm font-bold text-violet-200">
                  {gpsPos ? "Location expired — refresh required" : "Step 1: Get Your Location"}
                </p>
              </div>
              <p className="text-xs text-violet-300/80 leading-relaxed">
                {gpsPos
                  ? "Your GPS fix expired (5 min). Tap below to get a fresh position before clocking in/out."
                  : `You must be within ${data?.geofence_m ?? 75}m of your branch. Tap the button below first — Clock In will become available once your location is confirmed.`}
              </p>
              <button
                onClick={() => { void acquireGps(); }}
                disabled={gpsLoading}
                className="w-full rounded-xl bg-violet-600 py-4 text-base font-bold text-white disabled:opacity-50 hover:bg-violet-500 active:bg-violet-700 transition-colors flex items-center justify-center gap-2 shadow-lg shadow-violet-900/40"
              >
                <Navigation size={18} />
                {gpsLoading ? "Detecting Location..." : "Get My Location"}
              </button>
              {gpsLoading && (
                <p className="text-center text-xs text-violet-400 animate-pulse">Please wait — detecting your position...</p>
              )}
              {gpsError && !gpsLoading && (
                <p className="rounded-lg bg-amber-900/30 border border-amber-700/40 px-3 py-2 text-xs text-amber-300">
                  ⚠️ {gpsError}
                </p>
              )}

              {/* Device settings guide — shown when location permission is denied */}
              {gpsPermissionDenied && (
                <div className="rounded-xl bg-zinc-900/80 border border-zinc-700/50 p-3 space-y-3">
                  <p className="text-xs font-semibold text-zinc-200">
                    📱 How to Enable Location Access
                  </p>
                  {/* Device tab selector */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setGpsGuideTab("ios")}
                      className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                        gpsGuideTab === "ios"
                          ? "bg-violet-600 text-white"
                          : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
                      }`}
                    >
                      🍎 iPhone
                    </button>
                    <button
                      onClick={() => setGpsGuideTab("android")}
                      className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                        gpsGuideTab === "android"
                          ? "bg-violet-600 text-white"
                          : "bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
                      }`}
                    >
                      🤖 Android
                    </button>
                  </div>

                  {/* iPhone steps */}
                  {gpsGuideTab === "ios" && (
                    <ol className="space-y-2.5">
                      {[
                        { n: 1, text: "Open the iPhone Settings app (⚙️)." },
                        { n: 2, text: 'Tap "Privacy & Security".' },
                        { n: 3, text: 'Tap "Location Services" and make sure it is turned ON.' },
                        { n: 4, text: "Scroll down and find your browser (Safari or Chrome) in the list." },
                        { n: 5, text: 'Set it to "While Using the App" or "Always".' },
                        { n: 6, text: 'Return here and tap "Get My Location" again.' },
                      ].map(({ n, text }) => (
                        <li key={n} className="flex items-start gap-2.5">
                          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-700/60 text-[10px] font-bold text-violet-200">
                            {n}
                          </span>
                          <span className="text-xs text-zinc-300 leading-relaxed">{text}</span>
                        </li>
                      ))}
                    </ol>
                  )}

                  {/* Android steps */}
                  {gpsGuideTab === "android" && (
                    <div className="space-y-3">
                      <p className="text-[11px] font-semibold text-amber-300">▸ First — check your phone&apos;s Location switch:</p>
                      <ol className="space-y-2.5">
                        {[
                          { n: 1, text: 'Pull down from the top of your screen to open Quick Settings.' },
                          { n: 2, text: 'Find the "Location" tile (looks like a map pin 📍) and make sure it is ON (highlighted/blue).' },
                          { n: 3, text: 'If it was OFF, turn it ON, then return here and tap "Get My Location" again.' },
                        ].map(({ n, text }) => (
                          <li key={n} className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-700/60 text-[10px] font-bold text-amber-200">
                              {n}
                            </span>
                            <span className="text-xs text-zinc-300 leading-relaxed">{text}</span>
                          </li>
                        ))}
                      </ol>
                      <p className="text-[11px] font-semibold text-violet-300 pt-1">▸ If Location is ON but still blocked — Chrome browser:</p>
                      <ol className="space-y-2.5">
                        {[
                          { n: 1, text: 'Open the Chrome app and tap the three-dot menu (⋮) at the top right.' },
                          { n: 2, text: 'Tap "Settings" → "Privacy and security" → "Site settings".' },
                          { n: 3, text: 'Tap "Location" and find sushizen-shift-pwa.vercel.app in the blocked list.' },
                          { n: 4, text: 'Tap on it and change to "Allow". When Chrome asks, choose "While using Chrome" (not "Only this time").' },
                          { n: 5, text: 'Return here and tap "Get My Location" again.' },
                        ].map(({ n, text }) => (
                          <li key={n} className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-700/60 text-[10px] font-bold text-violet-200">
                              {n}
                            </span>
                            <span className="text-xs text-zinc-300 leading-relaxed">{text}</span>
                          </li>
                        ))}
                      </ol>
                      <p className="text-[11px] font-semibold text-violet-300 pt-1">▸ If you opened the app from a home screen icon:</p>
                      <ol className="space-y-2.5">
                        {[
                          { n: 1, text: 'Go to Android Settings → Apps → Workforce OS → Permissions.' },
                          { n: 2, text: 'If "Location" appears, tap it and select "Allow only while using the app".' },
                          { n: 3, text: 'If Location is not listed, follow the Chrome steps above instead.' },
                          { n: 4, text: 'Return here and tap "Get My Location" again.' },
                        ].map(({ n, text }) => (
                          <li key={n} className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-700/60 text-[10px] font-bold text-violet-200">
                              {n}
                            </span>
                            <span className="text-xs text-zinc-300 leading-relaxed">{text}</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}

                  <p className="text-[10px] text-zinc-500 leading-relaxed">
                    If the steps above don&apos;t match your device, search for &quot;enable location permission&quot; in your phone&apos;s settings or ask your manager for help.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* GPS acquired confirmation */}
          {gpsValid && !isCheckedOut && !wfhToday && (
            <div className="space-y-0.5">
              <p className="text-xs text-emerald-400">
                📍 Location acquired — ready to clock in/out
              </p>
              {gpsAccuracy !== null && gpsAccuracy > 100 && (
                <p className="text-xs text-amber-400">
                  ⚠️ GPS accuracy is low ({Math.round(gpsAccuracy)}m margin). Move outside or near a window and tap &quot;Get My Location&quot; again for a better fix.
                </p>
              )}
            </div>
          )}

          {/* Main actions */}
          {!isCheckedIn && !isCheckedOut && (
            <div className="space-y-2">
              {/* WFH declaration button — shown only when GPS not available and not yet WFH */}
              {!wfhToday && !multiBranch && (
                <button
                  onClick={() => void declareWfh()}
                  disabled={wfhBusy}
                  className="w-full rounded-xl border border-sky-600/50 bg-sky-900/30 py-2.5 text-sm font-medium text-sky-300 disabled:opacity-50 hover:bg-sky-900/50 transition-colors flex items-center justify-center gap-2"
                >
                  🏠 {wfhBusy ? "Activating..." : "Today is WFH (Work From Home)"}
                </button>
              )}
              {/* Multi-branch: show branch picker instead of plain Clock In */}
              {multiBranch ? (
                <div className="rounded-2xl border border-violet-500/50 bg-violet-950/40 p-4 space-y-3">
                  <p className="text-xs font-semibold text-violet-300">Select your first branch to start work:</p>
                  {branchList.length === 0 ? (
                    <p className="text-xs text-zinc-500">No branches configured. Ask admin to set up GPS branches.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {branchList.map((b) => (
                        <button
                          key={b}
                          onClick={() => setVisitBranch(b)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                            visitBranch === b ? "bg-violet-600 text-white" : "bg-zinc-700/60 text-zinc-300 hover:bg-zinc-600/60"
                          }`}
                        >
                          {b}
                        </button>
                      ))}
                    </div>
                  )}
                  {visitBranch && (
                    <button
                      onClick={async () => {
                        const branch = visitBranch;
                        setVisitBranch("");
                        await doAction("visit_start", { branch_code: branch });
                      }}
                      disabled={busy}
                      className="w-full rounded-xl bg-violet-600 py-4 text-base font-bold text-white disabled:opacity-30 hover:bg-violet-500 transition-colors flex items-center justify-center gap-2"
                    >
                      <LogIn size={18} />
                      {busy ? "Authenticating..." : `Clock In at ${visitBranch}`}
                    </button>
                  )}
                </div>
              ) : (
                <button
                  onClick={() => void doAction("checkin")}
                  disabled={busy || (!gpsValid && !wfhToday && !gpsExempt)}
                  className="w-full rounded-xl bg-violet-600 py-4 text-base font-bold text-white disabled:opacity-30 hover:bg-violet-500 transition-colors flex items-center justify-center gap-2"
                >
                  <LogIn size={18} />
                  {busy ? "Authenticating..." : "Clock In"}
                </button>
              )}
            </div>
          )}
          {isCheckedIn && !isCheckedOut && (
            <div className="space-y-2">
              {/* In-store confirmation. Clocking in from the car park is the
                  whole reason this exists, so it sits above everything else
                  until it is done — and it says what to do, not what is wrong. */}
              {data?.in_store?.required && !data.in_store.confirmed_at && (
                <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-4">
                  <div className="flex items-start gap-2">
                    <QrCode size={20} className="mt-0.5 flex-shrink-0 text-amber-300" />
                    <div className="flex-1">
                      <div className="text-sm font-bold text-amber-100">
                        One more step — scan the poster
                      </div>
                      <div className="mt-1 text-xs text-amber-200/80">
                        Open your phone camera and point it at the code on the wall.
                        You do not need to open anything else.
                      </div>
                      {!photoOpen ? (
                        <button
                          type="button"
                          onClick={() => { setPhotoOpen(true); setPhotoError(""); }}
                          className="mt-3 text-xs text-amber-200 underline underline-offset-2 hover:text-amber-100"
                        >
                          The code will not scan — take a photo instead
                        </button>
                      ) : (
                        <div className="mt-3">
                          <div className="text-xs text-amber-200/80">
                            Take one photo of your station, with the shop behind you.
                            A manager will see it.
                          </div>
                          <label className="mt-2 inline-flex cursor-pointer items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-100 hover:bg-amber-500/25">
                            <Camera size={14} />
                            {photoBusy ? "Sending…" : "Take photo"}
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              className="hidden"
                              disabled={photoBusy}
                              onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void sendInStorePhoto(f); }}
                            />
                          </label>
                          {photoError && (
                            <div className="mt-2 text-xs text-red-300">{photoError}</div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
              {data?.in_store?.required && data.in_store.confirmed_at && (
                <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/[0.07] px-3 py-2 text-xs text-emerald-200/90 flex items-center gap-2">
                  <CheckCircle2 size={14} className="flex-shrink-0" />
                  In-store confirmed at {fmtTime(data.in_store.confirmed_at, tz)}
                  {data.in_store.method === "photo" && " (photo)"}
                </div>
              )}

              {/* Break status banner */}
              {isOnBreak && (
                <div className="rounded-xl bg-amber-950/50 border border-amber-500/40 px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-amber-300">On Break</span>
                    {breakElapsedSec > 0 && (
                      <span className={`text-xs text-zinc-500 tabular-nums`}>
                        elapsed {Math.floor(breakElapsedSec / 60)}:{String(breakElapsedSec % 60).padStart(2, "0")}
                      </span>
                    )}
                  </div>
                  {/* Countdown: time remaining */}
                  {breakElapsedSec < breakLimitSec ? (
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-zinc-400">Time remaining</span>
                      <span className={`text-xl font-bold tabular-nums ${breakLimitSec - breakElapsedSec <= 10 * 60 ? "text-red-400" : breakLimitSec - breakElapsedSec <= 20 * 60 ? "text-amber-300" : "text-green-400"}`}>
                        {Math.floor((breakLimitSec - breakElapsedSec) / 60)}:{String((breakLimitSec - breakElapsedSec) % 60).padStart(2, "0")}
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <AlertCircle size={13} className="text-red-400 shrink-0" />
                      <p className="text-xs font-semibold text-red-400">Break overrun — please return to work</p>
                    </div>
                  )}
                  {breakElapsedSec >= breakWarnSec && breakElapsedSec < breakLimitSec && (
                    <p className="text-[11px] text-amber-300">⚠ 10 minutes left — time to head back!</p>
                  )}
                </div>
              )}

              {/* Break In / Break Out button. At a branch that confirms the
                  return in person, the panel replaces Break Out with a QR. */}
              {isOnBreak && activeBreak ? (
                <BreakReturnPanel
                  breakId={activeBreak.id}
                  requestedAt={activeBreak.return_requested_at}
                  busy={busy}
                  onRequest={onRequestReturn}
                  onClosed={onReturnConfirmed}
                  onStartConfirmed={onStartConfirmed}
                >
                  <button
                    onClick={() => void doAction("break_out")}
                    disabled={busy}
                    className="w-full rounded-xl bg-amber-600 py-3.5 text-base font-bold text-white disabled:opacity-30 hover:bg-amber-500 transition-colors flex items-center justify-center gap-2"
                  >
                    <Square size={16} fill="currentColor" />
                    {busy ? "Authenticating..." : "Break Out (Return to Work)"}
                  </button>
                </BreakReturnPanel>
              ) : (
                <div className="space-y-1.5">
                  <button
                    onClick={() => void doAction("break_in")}
                    disabled={busy}
                    className="w-full rounded-xl bg-sky-700/80 py-4 text-base font-bold text-white disabled:opacity-30 hover:bg-sky-700 transition-colors flex items-center justify-center gap-2"
                  >
                    <Clock size={18} />
                    {busy ? "Authenticating..." : "Break In"}
                  </button>
                  <p className="text-center text-[11px] text-zinc-500">— or, if done for the day —</p>
                  <button
                    onClick={() => setShowClockOutConfirm(true)}
                    disabled={busy || (!gpsValid && !wfhToday && !gpsExempt)}
                    className="w-full rounded-xl bg-rose-700 py-4 text-base font-bold text-white disabled:opacity-30 hover:bg-rose-600 transition-colors flex items-center justify-center gap-2"
                  >
                    <LogOut size={18} />
                    {busy ? "Authenticating..." : multiBranch ? "End Work Day" : "Clock Out"}
                  </button>
                </div>
              )}

              {/* Clock Out — show warning when on break; multi-branch staff see "End Work Day" */}
              {isOnBreak && (
                <div className="rounded-xl bg-rose-950/50 border border-rose-500/30 px-4 py-3 text-center space-y-1">
                  <div className="flex items-center justify-center gap-1.5">
                    <AlertCircle size={14} className="text-rose-400 shrink-0" />
                    <p className="text-sm font-semibold text-rose-300">You are on break. Please end your break first.</p>
                  </div>
                  <p className="text-[11px] text-zinc-500">End your break before clocking out.</p>
                </div>
              )}
            </div>
          )}
          {isCheckedOut && (
            <div className="space-y-2">
              <div className="rounded-xl bg-zinc-800/50 px-3 py-3 text-center text-sm text-zinc-400">
                You&apos;ve clocked out for today. Great work!
              </div>

              {/* Correction / regularization request */}
              {correctionDone ? (
                <div className="rounded-xl bg-violet-900/30 border border-violet-500/20 px-3 py-3 text-center text-xs text-violet-300">
                  <CheckCircle2 size={14} className="inline mr-1 mb-0.5" />
                  Correction request submitted — your admin will review it.
                </div>
              ) : (
                <div>
                  <button
                    onClick={() => setCorrectionOpen(o => !o)}
                    className="flex w-full items-center justify-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 transition-colors pt-1"
                  >
                    <MessageSquare size={12} />
                    {correctionOpen ? "Cancel correction request" : "Something wrong? Request a correction"}
                    {correctionOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                  </button>
                  {correctionOpen && (
                    <div className="mt-2 rounded-xl bg-zinc-900/60 border border-zinc-700/40 p-3 space-y-3">
                      <p className="text-xs font-medium text-zinc-300">What needs correcting?</p>
                      <div className="flex gap-2">
                        {(["check_in", "check_out", "both"] as const).map(f => (
                          <button
                            key={f}
                            onClick={() => setCorrectionField(f)}
                            className={`flex-1 rounded-lg py-1.5 text-xs transition-colors border ${
                              correctionField === f
                                ? "bg-violet-500/20 border-violet-500/40 text-violet-300"
                                : "border-zinc-700/40 text-zinc-500 hover:text-zinc-300"
                            }`}
                          >
                            {f === "check_in" ? "Clock In" : f === "check_out" ? "Clock Out" : "Both"}
                          </button>
                        ))}
                      </div>
                      {(correctionField === "check_in" || correctionField === "both") && (
                        <div>
                          <label className="text-xs text-zinc-500 mb-1 block">Correct clock-in time</label>
                          <input
                            type="time"
                            value={correctionCheckIn}
                            onChange={e => setCorrectionCheckIn(e.target.value)}
                            className="w-full rounded-lg border border-zinc-700/40 bg-zinc-800 px-3 py-1.5 text-sm text-white focus:border-violet-500/50 focus:outline-none"
                          />
                        </div>
                      )}
                      {(correctionField === "check_out" || correctionField === "both") && (
                        <div>
                          <label className="text-xs text-zinc-500 mb-1 block">Correct clock-out time</label>
                          <input
                            type="time"
                            value={correctionCheckOut}
                            onChange={e => setCorrectionCheckOut(e.target.value)}
                            className="w-full rounded-lg border border-zinc-700/40 bg-zinc-800 px-3 py-1.5 text-sm text-white focus:border-violet-500/50 focus:outline-none"
                          />
                        </div>
                      )}
                      <div>
                        <label className="text-xs text-zinc-500 mb-1 block">Reason (required)</label>
                        <textarea
                          value={correctionReason}
                          onChange={e => setCorrectionReason(e.target.value)}
                          rows={2}
                          placeholder="e.g. Forgot to clock out, was still working until 6pm"
                          className="w-full resize-none rounded-lg border border-zinc-700/40 bg-zinc-800 px-3 py-1.5 text-sm text-white placeholder-zinc-600 focus:border-violet-500/50 focus:outline-none"
                        />
                      </div>
                      <button
                        onClick={() => { void submitCorrection(); }}
                        disabled={
                          correctionBusy ||
                          !correctionReason.trim() ||
                          ((correctionField === "check_in" || correctionField === "both") && !correctionCheckIn) ||
                          ((correctionField === "check_out" || correctionField === "both") && !correctionCheckOut)
                        }
                        className="w-full rounded-xl bg-violet-700 py-2.5 text-sm font-semibold text-white disabled:opacity-30 hover:bg-violet-600 transition-colors"
                      >
                        {correctionBusy ? "Submitting..." : "Submit Request"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Register this device — shown when passkeys exist but this device may not be enrolled */}
          <div className="border-t border-zinc-700/40 pt-3">
            <button
              onClick={doRegister}
              disabled={busy}
              className="flex w-full items-center justify-center gap-1.5 text-xs text-zinc-500 hover:text-zinc-300 disabled:opacity-40 transition-colors"
            >
              <Fingerprint size={12} />
              Register this device (add / replace passkey)
            </button>
          </div>
        </div>
      )}

      {/* Visits — multi-branch staff get a prominent Clock In/Out per-branch UI */}
      {wauSupported && passkeyCount > 0 && isCheckedIn && multiBranch && (
        <div className={`${GLASS_CARD} rounded-2xl p-5 space-y-3`}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-white">Branch Clock In/Out</span>
            {isCheckedOut && <span className="text-xs text-zinc-500">Work day ended</span>}
          </div>

          {/* Currently clocked in at a branch */}
          {openVisits.map((v) => (
            <div key={v.id} className="rounded-2xl bg-emerald-900/30 border-2 border-emerald-600/50 px-4 py-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] text-emerald-400 font-medium uppercase tracking-wide">Currently at</p>
                  <p className="text-xl font-bold text-emerald-300">{v.branch_code}</p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-zinc-500">Clocked in</p>
                  <p className="text-sm text-zinc-300">{fmtTime(v.visit_start, tz)}</p>
                </div>
              </div>
              {!isCheckedOut && (
                <button
                  onClick={() => { void doAction("visit_end", { visit_id: v.id }); }}
                  disabled={busy}
                  className="w-full rounded-xl bg-rose-700/80 py-3 text-sm font-bold text-white disabled:opacity-30 hover:bg-rose-700 transition-colors flex items-center justify-center gap-2"
                >
                  <LogOut size={16} />
                  {busy ? "Authenticating..." : `Clock Out from ${v.branch_code}`}
                </button>
              )}
            </div>
          ))}

          {/* In transit — no open visit; show Clock In at next branch */}
          {!isCheckedOut && openVisits.length === 0 && (
            <div className="rounded-xl bg-zinc-900/60 border border-zinc-700/40 p-3 space-y-2">
              <p className="text-xs font-semibold text-violet-300">Clock In at next branch:</p>
              {availableBranches.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  {branchList.length === 0
                    ? "No branches configured. Ask admin to set up GPS branches."
                    : "Select a branch below."}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {availableBranches.map((b) => (
                    <button
                      key={b}
                      onClick={() => setVisitBranch(b)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        visitBranch === b ? "bg-violet-600 text-white" : "bg-zinc-700/60 text-zinc-300 hover:bg-zinc-600/60"
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              )}
              {visitBranch && (
                <button
                  onClick={async () => {
                    const branch = visitBranch;
                    setVisitBranch("");
                    setVisitPickerOpen(false);
                    await doAction("visit_start", { branch_code: branch });
                  }}
                  disabled={busy}
                  className="w-full rounded-xl bg-violet-600 py-3 text-sm font-bold text-white disabled:opacity-50 hover:bg-violet-500 flex items-center justify-center gap-2"
                >
                  <LogIn size={16} />
                  {busy ? "Authenticating..." : `Clock In at ${visitBranch}`}
                </button>
              )}
            </div>
          )}

          {/* Completed branch stops */}
          {closedVisits.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] text-zinc-500 font-medium uppercase tracking-wide">Completed</p>
              {closedVisits.map((v) => (
                <div key={v.id} className="rounded-xl bg-zinc-800/40 px-3 py-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-zinc-300">{v.branch_code}</span>
                    <span className="text-xs text-zinc-500">{fmtTime(v.visit_start, tz)} → {fmtTime(v.visit_end, tz)}</span>
                  </div>
                  {v.visit_start && v.visit_end && (
                    <p className="text-xs text-zinc-500">{fmtDuration(minutesBetween(v.visit_start, v.visit_end))}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Visits — standard staff (non-multi-branch), shown when checked in */}
      {wauSupported && passkeyCount > 0 && isCheckedIn && !multiBranch && (
        <div className={`${GLASS_CARD} rounded-2xl p-5 space-y-3`}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-white">Branch Visits</span>
            {!isCheckedOut && (
              <button
                onClick={() => {
                  setVisitPickerOpen((o) => {
                    if (o) setVisitBranch(""); // clear selection when closing
                    return !o;
                  });
                }}
                className="flex items-center gap-1 rounded-lg bg-violet-700/30 px-2.5 py-1 text-xs text-violet-300 hover:bg-violet-700/50"
              >
                <Plus size={12} /> Start Visit
                {visitPickerOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
            )}
          </div>

          {!isCheckedOut && visitPickerOpen && (
            <div className="rounded-xl bg-zinc-900/60 p-3 space-y-2">
              <p className="text-xs text-zinc-400">Select a branch to visit</p>
              {availableBranches.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  {branchList.length === 0
                    ? "No branches configured. Set up GPS in Admin first."
                    : "All configured branches already have an open visit."}
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {availableBranches.map((b) => (
                    <button
                      key={b}
                      onClick={() => setVisitBranch(b)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        visitBranch === b ? "bg-violet-600 text-white" : "bg-zinc-700/60 text-zinc-300 hover:bg-zinc-600/60"
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              )}
              {visitBranch && (
                <button
                  onClick={async () => {
                    const branch = visitBranch;
                    setVisitBranch("");
                    setVisitPickerOpen(false);
                    await doAction("visit_start", { branch_code: branch });
                  }}
                  disabled={busy}
                  className="w-full rounded-xl bg-violet-600 py-2.5 text-sm font-semibold text-white disabled:opacity-50 hover:bg-violet-500"
                >
                  {busy ? "Starting..." : `Start visit to ${visitBranch}`}
                </button>
              )}
            </div>
          )}

          {openVisits.map((v) => (
            <div key={v.id} className="rounded-xl bg-emerald-900/20 border border-emerald-800/30 px-3 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-emerald-300">{v.branch_code}</span>
                <span className="rounded-full bg-emerald-800/40 px-2 py-0.5 text-[10px] text-emerald-400">Visiting</span>
              </div>
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Started {fmtTime(v.visit_start, tz)}</span>
                <GpsIndicator ok={v.gps_ok} distM={v.distance_m} />
              </div>
              {!isCheckedOut && (
                <button
                  onClick={() => { void doAction("visit_end", { visit_id: v.id }); }}
                  disabled={busy}
                  className="flex items-center gap-1 rounded-lg bg-rose-800/40 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-800/60 disabled:opacity-50"
                >
                  <Square size={10} /> End Visit
                </button>
              )}
            </div>
          ))}

          {closedVisits.map((v) => (
            <div key={v.id} className="rounded-xl bg-zinc-800/40 px-3 py-2.5 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-zinc-300">{v.branch_code}</span>
                <span className="text-xs text-zinc-500">{fmtTime(v.visit_start, tz)} → {fmtTime(v.visit_end, tz)}</span>
              </div>
              {v.visit_start && v.visit_end && (
                <p className="text-xs text-zinc-500">{fmtDuration(minutesBetween(v.visit_start, v.visit_end))}</p>
              )}
            </div>
          ))}

          {visits.length === 0 && !visitPickerOpen && (
            <p className="text-xs text-zinc-500">No visits recorded</p>
          )}
        </div>
      )}

      {/* ── OT Request Prompt ─────────────────────────────────────────────────── */}
      {showOtPrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
          onClick={() => setShowOtPrompt(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-zinc-900 border border-zinc-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <Clock size={18} className="text-amber-400" />
              <h3 className="text-base font-semibold text-white">Overtime Detected</h3>
            </div>
            <div className="rounded-xl bg-amber-900/20 border border-amber-500/30 px-4 py-3">
              <p className="text-sm text-amber-200">
                You worked{" "}
                <span className="font-bold text-white">
                  {Math.floor(otPromptMinutes / 60) > 0
                    ? `${Math.floor(otPromptMinutes / 60)}h ${otPromptMinutes % 60}m`
                    : `${otPromptMinutes}m`}
                </span>{" "}
                beyond your scheduled shift. Would you like to submit an OT request?
              </p>
            </div>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setShowOtPrompt(false)}
                className="flex-1 rounded-xl border border-zinc-600 py-3 text-sm font-medium text-zinc-300 hover:bg-zinc-800 transition-colors"
              >
                Not Now
              </button>
              <button
                onClick={() => { setShowOtPrompt(false); router.push("/store/overtime-request"); }}
                className="flex-1 rounded-xl bg-amber-600 py-3 text-sm font-bold text-white hover:bg-amber-500 transition-colors"
              >
                Submit OT Request
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Clock Out confirmation modal ──────────────────────────────────────── */}
      {showClockOutConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
          onClick={() => setShowClockOutConfirm(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-zinc-900 border border-zinc-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <LogOut size={18} className="text-rose-400" />
              <h3 className="text-base font-semibold text-white">
                {multiBranch ? "Confirm End Work Day" : "Confirm Clock Out"}
              </h3>
            </div>

            {/* Mispress safety: offer Break In as an escape hatch */}
            <div className="flex items-center gap-3 rounded-xl bg-sky-900/40 border border-sky-500/30 px-3.5 py-3">
              <Clock size={16} className="text-sky-400 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-sky-300">Just taking a break?</p>
                <p className="text-[11px] text-zinc-400">Tap <strong className="text-white">Break In</strong> if you&apos;re returning later.</p>
              </div>
              <button
                onClick={() => {
                  setShowClockOutConfirm(false);
                  void doAction("break_in");
                }}
                className="shrink-0 rounded-lg bg-sky-700 px-3 py-2 text-xs font-bold text-white hover:bg-sky-600 transition-colors"
              >
                Break In
              </button>
            </div>

            {isCheckedIn && workedMinutes < 5 && (
              <div className="flex items-start gap-2 rounded-xl bg-amber-900/30 border border-amber-500/30 px-3 py-2.5">
                <AlertCircle size={15} className="text-amber-400 mt-0.5 shrink-0" />
                <p className="text-xs text-amber-300">
                  You&apos;ve only been clocked in for{" "}
                  <span className="font-semibold">
                    {workedMinutes === 0 ? "less than 1 minute" : `${workedMinutes} minute${workedMinutes > 1 ? "s" : ""}`}
                  </span>. Did you mean to clock in instead?
                </p>
              </div>
            )}

            <div className="rounded-xl bg-zinc-800/60 px-4 py-3 space-y-1.5">
              <div className="flex justify-between text-xs text-zinc-400">
                <span>Clock In</span>
                <span className="text-white font-medium">{session?.check_in_at ? fmtTime(session.check_in_at, tz) : "—"}</span>
              </div>
              <div className="flex justify-between text-xs text-zinc-400">
                <span>Clock Out</span>
                <span className="text-white font-medium">Now</span>
              </div>
              <div className="border-t border-zinc-700 pt-1.5 flex justify-between text-xs text-zinc-400">
                <span>Duration</span>
                <span className={`font-semibold ${isCheckedIn && workedMinutes < 5 ? "text-amber-400" : "text-white"}`}>
                  {workedMinutes === 0 ? "< 1m" : fmtDuration(workedMinutes)}
                </span>
              </div>
            </div>

            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setShowClockOutConfirm(false)}
                className="flex-1 rounded-xl border border-zinc-600 py-3 text-sm font-medium text-zinc-300 hover:bg-zinc-800 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setShowClockOutConfirm(false);
                  // Detect OT: measure minutes past scheduled end time
                  // Early clock-in does not inflate OT — only time after scheduled end counts
                  const shift = data?.scheduled_shift;
                  if (shift) {
                    const coDate = new Date();
                    const tzParts = new Intl.DateTimeFormat("en-US", {
                      timeZone: tz,
                      hour: "2-digit",
                      minute: "2-digit",
                      hour12: false,
                    }).formatToParts(coDate);
                    const coMin =
                      parseInt(tzParts.find(p => p.type === "hour")!.value) * 60 +
                      parseInt(tzParts.find(p => p.type === "minute")!.value);
                    const ot = Math.max(0, coMin - shift.end_hour * 60);
                    if (ot > 15) pendingOtPromptRef.current = ot;
                  }
                  void doAction("checkout");
                }}
                className="flex-1 rounded-xl bg-rose-700 py-3 text-sm font-bold text-white hover:bg-rose-600 transition-colors"
              >
                {multiBranch ? "End Work Day" : "Confirm Clock Out"}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
