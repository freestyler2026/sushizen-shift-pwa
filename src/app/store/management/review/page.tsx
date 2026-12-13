"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getAuth, getAuthHeaders } from "@/lib/auth";
import {
  ClipboardCheck, CheckCircle2, Clock, RefreshCw, Undo2, AlertTriangle, Camera,
  Fish, CalendarX,
} from "lucide-react";
import {
  GLASS_CARD, PRIMARY_BUTTON, SMALL_BUTTON, TEXTAREA_CLASS,
  T_SECTION, T_BODY, T_CAPTION, T_LABEL,
  BADGE_SUCCESS, BADGE_WARNING, BADGE_ERROR, BADGE_INFO,
} from "@/lib/ui-tokens";

/**
 * Yesterday's Operation Review.
 *
 * Product scores of C used to arrive one alert at a time in the same inbox as
 * "the rush hour check is missing", and were sixty per cent of everything there.
 * They come here now: once a morning, per branch, with the photos open and time
 * to look at them.
 *
 * Assessment first, and two of its four answers end the item. On the old
 * channel 19 of 52 answers said "no issue" -- making somebody work through four
 * questions to record that a photo was fine is how a queue becomes something to
 * clear rather than something to read.
 */

type Opt = { key: string; label: string; ends?: boolean };

type Answer = {
  assessment: string | null;
  issue_type: string[];
  root_cause: string[];
  action_taken: string[];
  staff: string[];
  note: string;
  /** salmon_missing only. */
  outcome?: string | null;
  followed_up?: string | null;
};

type Item = {
  id: number;
  kind: "quality" | "prep_time" | "salmon_yield" | "salmon_missing";
  source_id: string;
  payload: Record<string, string | number | boolean | null | string[]>;
  answer: Answer | null;
  answered_by: string | null;
};

type Summary = {
  orders: { delivery: number; total: number | null };
  quality: {
    photos: number; graded: number; not_a_dish: number; below_c: number;
    issue_rate: number | null;
    grades: { s: number; a: number; b: number; c: number; d: number; f: number };
  };
  prep: {
    measurable: boolean; reason?: string; threshold?: number;
    measured_orders?: number; over_threshold?: number; asked_about?: number;
    over_threshold_plus10?: number; worst?: number | null; average?: number | null;
  };
  backup: { filed: boolean; reports: number; shortage_alerts: number };
  rush: { completed: number; missed: number; required: number };
  disposal: { filed: boolean };
};

type Review = {
  id: number; city: string; branch: string; review_date: string;
  status: "open" | "completed"; assigned_to: string;
  summary: Summary; manager_comment: string;
  completed_by: string | null;
  completed_at: string | null;
  /** Already on the store's clock. `completed_at` is the database's, which is
   *  UTC, and slicing it showed a Manila manager 03:44 for 11:44. */
  completed_local: string | null;
  items: Item[];
  options: {
    assessments: Opt[]; issue_types: Opt[]; root_causes: Opt[]; actions: Opt[];
    prep_causes: Opt[]; prep_actions: Opt[]; prep_threshold: number;
    salmon_issues: Opt[]; salmon_actions: Opt[]; salmon_missing_outcomes: Opt[];
    salmon_band: { min: number; max: number; par: number; missing_days: number;
                   scrap_max: number; skin_max: number };
  };
};

type ReviewRow = {
  id: number; branch: string; review_date: string; status: string;
  items: number; answered: number;
  /** Present on every row; only shown when reading somebody else's. */
  assigned_to?: string | null;
  city?: string | null;
  completed_by?: string | null;
  completed_at?: string | null;
  completed_local?: string | null;
};

type Scope = "mine" | "manila" | "dubai";

const BRANCH_LABEL: Record<string, string> = {
  TAFT: "Taft", PAR: "Parañaque", CUB: "Cubao", CK: "Commissary Kitchen",
  BB: "Business Bay", JLT: "JLT", ARJ: "Arjan", AM: "Al Mina", AB: "Al Barsha",
};

function longDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** One row of chips. Multi-select for the questions that genuinely take more
 *  than one answer -- a dish can be both badly cut and under-portioned. */
function Chips({
  label, options, value, onChange, single = false, disabled,
}: {
  label: string; options: Opt[]; value: string[];
  onChange: (v: string[]) => void; single?: boolean; disabled?: boolean;
}) {
  return (
    <div>
      <p className={`${T_LABEL} mb-1.5`}>{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.key);
          return (
            <button
              key={o.key}
              type="button"
              disabled={disabled}
              onClick={() =>
                onChange(single ? [o.key] : on ? value.filter((v) => v !== o.key) : [...value, o.key])
              }
              className={`rounded-lg border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-50 ${
                on
                  ? "border-violet-400/50 bg-violet-500/20 text-violet-100"
                  : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * What somebody else finished in your name.
 *
 * The list only ever asked for open reviews, so a completed one left this
 * screen with nothing left behind. A manager read "Nothing to review" on the
 * morning of 2026-09-16, an hour after a colleague had answered the two
 * C-grade photos on the review addressed to him, and went and handled the
 * same two through the Management Inbox instead.
 *
 * Only reviews carrying an answer somebody else gave reach here — a day that
 * had nothing on it, or one a sweep closed without answering anything, is not
 * news (lesson 39).
 */
/**
 * The photo behind a graded item.
 *
 * The bytes are no longer kept in the database (2026-09-29) — they are
 * re-fetched from Discord when the row is opened, which takes a moment and can
 * fail. Three states, not two: loading, the picture, and a reason. The screen
 * used to say "no longer stored" for every photo on the strength of a column
 * that had been emptied on purpose, which told managers the picture was gone
 * when it was one request away.
 *
 * ⚠️ **No `loading="lazy"` here.** Hiding the image until it loads and
 * deferring it until it is on screen cannot both be true: a `display: none`
 * element is never near the viewport, so the browser never starts the request,
 * and neither `onLoad` nor `onError` ever fires. The card then sits on
 * "Loading the photo…" for good. Measured on production 2026-10-10, with the
 * three states in place: `complete: false, naturalWidth: 0, currentSrc: ""` —
 * the request had not begun. The same URL fetched by hand returned 200,
 * image/jpeg, 582 KB in 1.3 s, so nothing was wrong behind it. An eager image
 * loads whether or not CSS shows it, which is what this needs.
 */
function ReviewPhoto({ itemId, grade, available }: { itemId: number; grade: string; available: boolean }) {
  const [state, setState] = useState<"loading" | "ok" | "failed">(available ? "loading" : "failed");
  if (!available || state === "failed") {
    return (
      <p className={`${T_CAPTION} mb-3`}>
        <Camera className="mr-1 inline h-3.5 w-3.5" />
        {available
          ? "The photo could not be loaded. It is still in the kitchen channel on Discord at this time."
          : "No photo was attached to this score."}
      </p>
    );
  }
  return (
    <>
      {state === "loading" && (
        <p className={`${T_CAPTION} mb-3`}>
          <Camera className="mr-1 inline h-3.5 w-3.5" />
          Loading the photo…
        </p>
      )}
      <img
        src={`/api/store/ops-review/item/${itemId}/photo`}
        alt={`Product graded ${grade}`}
        onLoad={() => setState("ok")}
        onError={() => setState("failed")}
        className={`${state === "ok" ? "mb-3" : "hidden"} max-h-80 w-full rounded-xl object-contain`}
      />
    </>
  );
}

function DoneForYou({ rows, onOpen }: { rows: ReviewRow[]; onOpen: (id: number) => void }) {
  if (!rows.length) return null;
  return (
    <div className="mt-4">
      <p className={`${T_LABEL} mb-1.5`}>Answered for you</p>
      <div className="flex flex-col gap-2">
        {rows.map((r) => (
          <button
            key={r.id}
            onClick={() => onOpen(r.id)}
            className="rounded-xl border border-white/10 bg-white/4 px-3 py-2 text-left hover:bg-white/8"
          >
            <span className="block text-sm text-zinc-200">
              {BRANCH_LABEL[r.branch] || r.branch} · {r.review_date}
            </span>
            <span className={T_CAPTION}>
              {r.completed_by || "Somebody"} answered {r.answered} of {r.items}
              {r.completed_local ? ` on ${r.completed_local}` : ""}
              {" — open to read what they recorded"}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function MorningReviewPage() {
  // Read once. getAuth() parses localStorage and hands back a fresh object
  // every call, so calling it in the render body gave loadList -- and the
  // effect that depends on it -- a new identity on every render: load, set
  // state, re-render, load again. Measured on production at 42 requests a
  // second, and the page never got past "Loading…" because setLoading(true)
  // ran again before anything could paint.
  const auth = useMemo(() => getAuth(), []);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [staff, setStaff] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  const [comment, setComment] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [draft, setDraft] = useState<Record<number, Answer>>({});
  /** HQ carries both cities and covers for managers, so "mine" is not the only
      question they have. Everyone else only ever sees their own. */
  const [scope, setScope] = useState<Scope>("mine");
  /** What the server holds, which is not always what it sent. The navigation
      badge counts the first number; this page used to render the second. */
  const [total, setTotal] = useState(0);
  /** Reviews addressed to you that somebody else answered and closed. They
   *  used to leave this screen without a trace the moment they were completed,
   *  and the empty state then said a review is only made on a day that has
   *  something in it. */
  const [doneForYou, setDoneForYou] = useState<ReviewRow[]>([]);
  const isHQ = ["HQ", "ADMIN"].includes(String(auth?.role || "").toUpperCase());

  const loadList = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const q = scope === "mine"
        ? "status=open"
        : `status=open&mine=false&city=${scope}`;
      const res = await fetch(`/api/store/ops-review?${q}`, {
        headers: getAuthHeaders(auth), cache: "no-store",
      });
      if (!res.ok) {
        // A raw status code is a dead end. Say which of the two it is.
        setErr(res.status === 403
          ? "This page is for the managers on the branch duty roster. If that should include you, ask the office to add Morning Review to your role."
          : `Could not load (HTTP ${res.status})`);
        return;
      }
      const d = await res.json();
      setRows(d.reviews || []);
      setTotal(Number(d.total ?? (d.reviews || []).length));
      setDoneForYou(scope === "mine" ? (d.done_for_you || []) : []);
      if ((d.reviews || []).length) await loadOne(d.reviews[0].id);
      else setReview(null);
    } catch {
      setErr("Could not load. Check your connection.");
    } finally {
      setLoading(false);
    }
    // loadOne is stable enough for this: it only reads auth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth, scope]);

  async function loadOne(id: number) {
    const res = await fetch(`/api/store/ops-review/${id}`, {
      headers: getAuthHeaders(auth), cache: "no-store",
    });
    if (!res.ok) { setErr(`Could not open review ${id}`); return; }
    const d: Review = await res.json();
    setReview(d);
    setComment(d.manager_comment || "");
    setDraft({});
    setOpen(d.items.find((i) => !i.answer)?.id ?? null);
  }

  useEffect(() => { void loadList(); }, [loadList]);

  useEffect(() => {
    const city = review?.city || auth?.city;
    if (!city) return;
    // The branch this review belongs to goes first in the list. An incident is
    // usually about somebody who was on that shift, and scrolling 62 names to
    // find them is how the wrong one gets picked.
    const qs = new URLSearchParams({ city });
    if (review?.branch) qs.set("branch", review.branch);
    fetch(`/api/staff/names?${qs.toString()}`, { headers: getAuthHeaders(auth) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setStaff(d?.names || []))
      .catch(() => setStaff([]));
  }, [review?.city, review?.branch, auth]);

  const blank = (): Answer => ({
    assessment: null, issue_type: [], root_cause: [], action_taken: [], staff: [], note: "",
    outcome: null, followed_up: null,
  });
  const cur = (id: number): Answer => draft[id] ?? blank();
  const patch = (id: number, p: Partial<Answer>) =>
    setDraft((d) => ({ ...d, [id]: { ...cur(id), ...p } }));

  async function save(item: Item, body: Record<string, unknown> | null) {
    setBusy(item.id);
    setErr("");
    try {
      const res = await fetch(`/api/store/ops-review/item/${item.id}`, {
        method: "POST",
        headers: { ...getAuthHeaders(auth), "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      const text = await res.text();
      if (!res.ok) {
        let msg = text;
        try { msg = JSON.parse(text)?.detail || text; } catch { /* text/plain */ }
        setErr(String(msg).slice(0, 200));
        return;
      }
      if (review) await loadOne(review.id);
    } catch {
      setErr("Could not save. Nothing was recorded — try again.");
    } finally {
      setBusy(0);
    }
  }

  async function complete(force = false) {
    if (!review) return;
    setBusy(-1);
    setErr("");
    try {
      const res = await fetch(`/api/store/ops-review/${review.id}/complete`, {
        method: "POST",
        headers: { ...getAuthHeaders(auth), "Content-Type": "application/json" },
        body: JSON.stringify({ comment, force }),
      });
      const d = await res.json();
      if (!res.ok) { setErr(d?.detail || `${d?.remaining} still unanswered`); return; }
      await loadList();
    } catch {
      setErr("Could not complete. Nothing was changed.");
    } finally {
      setBusy(0);
    }
  }

  const quality = useMemo(() => review?.items.filter((i) => i.kind === "quality") ?? [], [review]);
  const preps   = useMemo(() => review?.items.filter((i) => i.kind === "prep_time") ?? [], [review]);
  const salmon  = useMemo(() => review?.items.filter((i) => i.kind === "salmon_yield") ?? [], [review]);
  const noSalmon = useMemo(() => review?.items.filter((i) => i.kind === "salmon_missing") ?? [], [review]);
  const left    = useMemo(() => review?.items.filter((i) => !i.answer).length ?? 0, [review]);
  /** A completed review can now be opened -- that is the point of showing the
   *  ones somebody else finished -- so it has to stop offering the controls.
   *  Until now only open reviews were ever listed, so nothing guarded this and
   *  opening one would have let you overwrite the answers they recorded. */
  const readOnly = review?.status === "completed";

  // ── Render ────────────────────────────────────────────────────────────────

  if (loading) {
    return <div className="p-6"><p className={T_BODY}>Loading…</p></div>;
  }

  if (!review) {
    return (
      <div className="mx-auto max-w-2xl p-4 md:p-6">
        {isHQ && (
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <span className={T_CAPTION}>Showing</span>
            {([
              ["mine", "Mine"],
              ["manila", "All — Manila"],
              ["dubai", "All — Dubai"],
            ] as [Scope, string][]).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setScope(k)}
                className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                  scope === k
                    ? "border-violet-400/50 bg-violet-500/20 text-violet-100"
                    : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className={`${GLASS_CARD} p-6 text-center`}>
          <CheckCircle2 className="mx-auto mb-3 h-10 w-10 text-emerald-500/60" />
          <p className={T_SECTION}>Nothing to review</p>
          {/* A review is addressed to a person by name, so "your branch" was
              never what decided this — and while the branch was doing the
              deciding, four reviews addressed to the person reading this sat
              behind that sentence. */}
          <p className={`${T_BODY} mt-1`}>
            {scope !== "mine"
              ? "No open reviews in this city."
              : doneForYou.length
              /* Saying "a review is only made on a day that has something in
                 it" to somebody whose review was made, and answered by a
                 colleague an hour ago, is the screen telling them nothing
                 happened. On 2026-09-16 that sent a manager to handle the
                 same two C-grade photos a second time through the Inbox. */
              ? "Nothing is waiting on you. Your last one was answered by somebody else — it is below."
              : "Nothing is addressed to you right now. A review is only made on a day that has something in it, and it goes to whoever was on the roster for that branch."}
          </p>
          <button className={`${SMALL_BUTTON} mt-4`} onClick={() => void loadList()}>Refresh</button>
        </div>
        <DoneForYou rows={doneForYou} onOpen={(id) => void loadOne(id)} />
        {err && <p className="mt-3 text-xs text-red-400">{err}</p>}
      </div>
    );
  }

  const s = review.summary;
  const g = s.quality.grades;

  return (
    <div className="mx-auto max-w-2xl p-4 pb-24 md:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <ClipboardCheck className="h-5 w-5 text-violet-400" />
        <h1 className="text-xl font-semibold text-white">
          {BRANCH_LABEL[review.branch] || review.branch}
        </h1>
        <span className={T_CAPTION}>{longDate(review.review_date)}</span>
        <button className={`${SMALL_BUTTON} ml-auto`} onClick={() => void loadList()}>
          <RefreshCw className="h-3.5 w-3.5" />
        </button>
      </div>

      {isHQ && (
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <span className={T_CAPTION}>Showing</span>
            {([
              ["mine", "Mine"],
              ["manila", "All — Manila"],
              ["dubai", "All — Dubai"],
            ] as [Scope, string][]).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setScope(k)}
                className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                  scope === k
                    ? "border-violet-400/50 bg-violet-500/20 text-violet-100"
                    : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

      {total > rows.length && (
        <p className={`${T_CAPTION} mb-2 text-amber-300/90`}>
          Showing the {rows.length} oldest of {total}. The badge counts all {total}.
        </p>
      )}

      {rows.length > 1 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {/* Oldest first, from the server. A review left from two days ago is
              the one that needs doing. */}
          {rows.map((r) => (
            <button
              key={r.id}
              onClick={() => void loadOne(r.id)}
              className={`rounded-xl border px-3 py-2 text-left text-xs ${
                r.id === review.id
                  ? "border-violet-400/50 bg-violet-500/15"
                  : "border-white/10 bg-white/4 hover:bg-white/8"
              }`}
            >
              <span className="block text-zinc-200">
                {BRANCH_LABEL[r.branch] || r.branch} · {r.review_date}
              </span>
              <span className={T_CAPTION}>
                {r.answered} of {r.items} answered
                {/* Whose it is. Without it an HQ reading the whole city cannot
                    tell one branch's manager from another's. */}
                {scope !== "mine" && r.assigned_to
                  ? ` · ${r.assigned_to}`
                  : scope !== "mine"
                  ? " · nobody assigned"
                  : ""}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Also here, not only on the empty screen: somebody with one review of
          their own still has to be able to see that another was answered for
          them. */}
      <DoneForYou rows={doneForYou} onOpen={(id) => void loadOne(id)} />

      {err && (
        <p className="mb-3 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-400">
          {err}
        </p>
      )}

      {/* ── Summary. These are the figures as they stood when the review was
             made, not a fresh count — so this page says the same thing next
             week as it does today. ── */}
      <div className={`${GLASS_CARD} mb-4 p-4`}>
        <p className={`${T_LABEL} mb-2`}>Operation summary</p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm md:grid-cols-3">
          <div>
            <span className={T_CAPTION}>Delivery orders</span><br />
            <span className="tabular-nums text-white">{s.orders?.delivery ?? "—"}</span>
          </div>
          <div>
            <span className={T_CAPTION}>Total orders</span><br />
            {/* Blank until the sales import lands, which is one to two days
                behind. Saying so beats printing a zero. */}
            {s.orders?.total === null || s.orders?.total === undefined ? (
              <span className={T_CAPTION}>sales not imported yet</span>
            ) : (
              <span className="tabular-nums text-white">{s.orders.total}</span>
            )}
          </div>
          <div><span className={T_CAPTION}>Photos graded</span><br /><span className="tabular-nums text-white">{s.quality.graded}</span></div>
          <div><span className={T_CAPTION}>A / B</span><br /><span className="tabular-nums text-white">{g.a + g.s} / {g.b}</span></div>
          <div>
            <span className={T_CAPTION}>C / D / F</span><br />
            <span className="tabular-nums text-white">{g.c} / {g.d} / {g.f}</span>
          </div>
          <div>
            <span className={T_CAPTION}>Issue rate</span><br />
            <span className="tabular-nums text-white">
              {s.quality.issue_rate === null ? "—" : `${s.quality.issue_rate}%`}
            </span>
          </div>
          {s.quality.not_a_dish > 0 && (
            <div>
              <span className={T_CAPTION}>Not a dish</span><br />
              <span className="tabular-nums text-zinc-400">{s.quality.not_a_dish}</span>
            </div>
          )}
        </div>

        <div className="mt-3 border-t border-white/8 pt-3">
          <p className={`${T_LABEL} mb-1.5`}>Prep time</p>
          {s.prep.measurable ? (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm md:grid-cols-4">
              <div><span className={T_CAPTION}>Measured</span><br /><span className="tabular-nums text-white">{s.prep.measured_orders}</span></div>
              <div><span className={T_CAPTION}>Over {s.prep.threshold} min</span><br /><span className="tabular-nums text-white">{s.prep.over_threshold}</span></div>
              <div><span className={T_CAPTION}>Over {(s.prep.threshold ?? 30) + 10} min</span><br /><span className="tabular-nums text-white">{s.prep.over_threshold_plus10}</span></div>
              <div><span className={T_CAPTION}>Worst / avg</span><br /><span className="tabular-nums text-white">{s.prep.worst ?? "—"} / {s.prep.average ?? "—"}</span></div>
            </div>
          ) : (
            /* Not "0 orders over 30 minutes". Saying a source cannot be read is
               the difference between a quiet day and a broken measurement. */
            <p className={T_BODY}>
              <AlertTriangle className="mr-1 inline h-3.5 w-3.5 text-amber-400" />
              Not measurable here. {s.prep.reason}
            </p>
          )}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-white/8 pt-3 text-sm md:grid-cols-3">
          <div>
            <span className={T_CAPTION}>Backup report</span><br />
            <span className={s.backup.filed ? "text-emerald-300" : "text-amber-300"}>
              {s.backup.filed ? "Filed" : "Not filed"}
            </span>
            {s.backup.shortage_alerts > 0 && (
              <span className={T_CAPTION}> · {s.backup.shortage_alerts} shortage</span>
            )}
          </div>
          <div>
            <span className={T_CAPTION}>Rush hour checks</span><br />
            {/* With the denominator. 11 filed means nothing until you know
                whether the day asked for 11 or 12. */}
            <span className="tabular-nums text-white">
              {s.rush.completed} of {s.rush.required ?? s.rush.completed}
            </span>
            {s.rush.missed > 0 && <span className="text-amber-300"> · {s.rush.missed} missed</span>}
          </div>
          <div>
            <span className={T_CAPTION}>Disposal report</span><br />
            <span className={s.disposal.filed ? "text-emerald-300" : "text-amber-300"}>
              {s.disposal.filed ? "Filed" : "Not filed"}
            </span>
          </div>
        </div>
      </div>

      {/* ── Quality ── */}
      {quality.length > 0 && (
        <div className="mb-4">
          <p className={`${T_LABEL} mb-2`}>Product quality — {quality.length} to look at</p>
          <div className="flex flex-col gap-2">
            {quality.map((it) => {
              const a = it.answer;
              const d = cur(it.id);
              const isOpen = open === it.id;
              const grade = String(it.payload.grade ?? "");
              return (
                <div key={it.id} className={`${GLASS_CARD} overflow-hidden`}>
                  <button
                    className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 text-left hover:bg-white/4"
                    onClick={() => setOpen(isOpen ? null : it.id)}
                  >
                    <span className={grade === "C" ? BADGE_WARNING : BADGE_ERROR}>{grade}</span>
                    <span className={T_CAPTION}>{String(it.payload.at ?? "")}</span>
                    <span className={T_CAPTION}>{String(it.payload.posted_by ?? "")}</span>
                    {a ? (
                      <span className={BADGE_SUCCESS}>
                        {a.assessment?.replace(/_/g, " ")}
                      </span>
                    ) : (
                      <span className={`${T_CAPTION} ml-auto text-violet-300`}>Answer</span>
                    )}
                  </button>

                  {isOpen && (
                    <div className="border-t border-white/8 px-4 py-3">
                      <ReviewPhoto itemId={it.id} grade={grade} available={Boolean(it.payload.has_photo)} />
                      <p className={`${T_BODY} mb-3`}>{String(it.payload.feedback ?? "")}</p>

                      {a ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className={T_BODY}>
                            {a.assessment?.replace(/_/g, " ")}
                            {a.issue_type.length ? ` — ${a.issue_type.join(", ")}` : ""}
                            {a.staff.length ? ` · ${a.staff.join(", ")}` : ""}
                          </span>
                          <button
                            className={`${SMALL_BUTTON} flex items-center gap-1.5`}
                            disabled={busy === it.id || readOnly}
                            onClick={() => void save(it, null)}
                          >
                            <Undo2 className="h-3.5 w-3.5" /> Undo
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3">
                          {/* Two of these end the item here. */}
                          <Chips
                            label="This photo"
                            options={review.options.assessments}
                            value={d.assessment ? [d.assessment] : []}
                            single
                            disabled={busy === it.id || readOnly}
                            onChange={(v) => {
                              const k = v[0];
                              const ends = review.options.assessments.find((x) => x.key === k)?.ends;
                              patch(it.id, { assessment: k });
                              if (ends) void save(it, { assessment: k });
                            }}
                          />
                          {d.assessment && !review.options.assessments.find((x) => x.key === d.assessment)?.ends && (
                            <>
                              <Chips label="What was wrong" options={review.options.issue_types}
                                     value={d.issue_type} disabled={busy === it.id || readOnly}
                                     onChange={(v) => patch(it.id, { issue_type: v })} />
                              <Chips label="Why" options={review.options.root_causes}
                                     value={d.root_cause} disabled={busy === it.id || readOnly}
                                     onChange={(v) => patch(it.id, { root_cause: v })} />
                              <Chips label="What you did" options={review.options.actions}
                                     value={d.action_taken} disabled={busy === it.id || readOnly}
                                     onChange={(v) => patch(it.id, { action_taken: v })} />
                              {staff.length > 0 && (
                                <Chips label="Staff involved"
                                       options={staff.slice(0, 60).map((n) => ({ key: n, label: n }))}
                                       value={d.staff} disabled={busy === it.id || readOnly}
                                       onChange={(v) => patch(it.id, { staff: v })} />
                              )}
                              <textarea
                                className={TEXTAREA_CLASS} rows={2}
                                placeholder="Note (required only for Other)"
                                value={d.note}
                                onChange={(e) => patch(it.id, { note: e.target.value })}
                              />
                              <button
                                className={PRIMARY_BUTTON}
                                disabled={busy === it.id || readOnly}
                                onClick={() => void save(it, { ...d })}
                              >
                                Save
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Prep time ── */}
      {preps.length > 0 && (
        <div className="mb-4">
          <p className={`${T_LABEL} mb-2`}>
            Prep time — the {preps.length} longest
          </p>
          {/* The count stays true even though the asking is capped. Nineteen
              orders in one evening rush share one answer; typing it nineteen
              times makes nineteen copies of it, not more insight. */}
          <p className={`${T_CAPTION} mb-2`}>
            {s.prep.over_threshold} order{s.prep.over_threshold === 1 ? "" : "s"} went
            over {s.prep.threshold} minutes yesterday
            {preps.length < (s.prep.over_threshold ?? 0)
              ? `. You are asked about the ${preps.length} slowest; the rest are in the summary above.`
              : "."}
          </p>
          <div className="flex flex-col gap-2">
            {preps.map((it) => {
              const a = it.answer;
              const d = cur(it.id);
              const isOpen = open === it.id;
              const mins = Number(it.payload.prep_minutes ?? 0);
              return (
                <div key={it.id} className={`${GLASS_CARD} overflow-hidden`}>
                  <button
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-white/4"
                    onClick={() => setOpen(isOpen ? null : it.id)}
                  >
                    <Clock className="h-4 w-4 text-amber-400" />
                    <span className="font-mono text-sm tabular-nums text-white">{mins} min</span>
                    <span className={T_CAPTION}>{String(it.payload.order_no ?? "")}</span>
                    <span className={T_CAPTION}>
                      ordered {String(it.payload.ordered ?? it.payload.accepted ?? "")}
                      {" → ready "}{String(it.payload.ready ?? "")}
                    </span>
                    {a ? <span className={BADGE_INFO}>{a.root_cause.join(", ")}</span>
                       : <span className={`${T_CAPTION} ml-auto text-violet-300`}>Answer</span>}
                  </button>
                  {isOpen && (
                    <div className="border-t border-white/8 px-4 py-3">
                      {a ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className={T_BODY}>
                            {a.root_cause.join(", ")} — {a.action_taken.join(", ")}
                          </span>
                          <button className={`${SMALL_BUTTON} flex items-center gap-1.5`}
                                  disabled={busy === it.id || readOnly} onClick={() => void save(it, null)}>
                            <Undo2 className="h-3.5 w-3.5" /> Undo
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3">
                          {/* No "no issue" here: an order that took 47 minutes
                              took 47 minutes. */}
                          <Chips label="Why it took this long" options={review.options.prep_causes}
                                 value={d.root_cause} disabled={busy === it.id || readOnly}
                                 onChange={(v) => patch(it.id, { root_cause: v })} />
                          <Chips label="What you did" options={review.options.prep_actions}
                                 value={d.action_taken} disabled={busy === it.id || readOnly}
                                 onChange={(v) => patch(it.id, { action_taken: v })} />
                          <textarea className={TEXTAREA_CLASS} rows={2}
                                    placeholder="Note (required only for Other)"
                                    value={d.note}
                                    onChange={(e) => patch(it.id, { note: e.target.value })} />
                          <button className={PRIMARY_BUTTON} disabled={busy === it.id || readOnly}
                                  onClick={() => void save(it, { ...d, kind: "prep_time" })}>
                            Save
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Salmon yield ──
          The band is 65-70 around a par of 67.5, not "under 70": under 70 is
          30 of the 53 yields on file, and a screen that asks about 57% of
          everything submitted stops being read. Over the band is an alert too
          -- that is what a weighing or an input error looks like, and both are
          on the list of causes below. */}
      {salmon.length > 0 && (
        <div className="mb-4">
          <p className={`${T_SECTION} mb-1 flex items-center gap-2`}>
            <Fish className="h-4 w-4 text-rose-300" />
            Salmon yield — {salmon.length} over par
          </p>
          <p className={`${T_CAPTION} mb-2`}>
            Main portion {review.options.salmon_band.min}–{review.options.salmon_band.max}% ·
            skin up to {review.options.salmon_band.skin_max}%, as printed on the report form.
            Reports on the form before 13 Dec also: scrap up to {review.options.salmon_band.scrap_max}%.
          </p>
          <div className="flex flex-col gap-2">
            {salmon.map((it) => {
              const a = it.answer;
              const d = cur(it.id);
              const isOpen = open === it.id;
              const pct = Number(it.payload.main_pct ?? 0);
              // Which par levels this cut breached. A record can breach more
              // than one, and one that is fine on the main portion but heavy
              // on the skin must not be labelled by its main portion.
              const breaches: string[] = Array.isArray(it.payload.breaches)
                ? (it.payload.breaches as string[])
                : [String(it.payload.direction) === "low" ? "main_low" : "main_high"];
              return (
                <div key={it.id} className={`${GLASS_CARD} overflow-hidden`}>
                  <button
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-white/4"
                    onClick={() => setOpen(isOpen ? null : it.id)}
                  >
                    {breaches.includes("main_low") && (
                      <span className={BADGE_ERROR}>main {pct}% low</span>
                    )}
                    {breaches.includes("main_high") && (
                      <span className={BADGE_WARNING}>main {pct}% high</span>
                    )}
                    {breaches.includes("scrap") && (
                      <span className={BADGE_WARNING}>
                        scrap {Number(it.payload.scrap_pct ?? 0)}% over
                      </span>
                    )}
                    {breaches.includes("skin") && (
                      <span className={BADGE_WARNING}>
                        skin {Number(it.payload.skin_pct ?? 0)}% over
                      </span>
                    )}
                    <span className={T_CAPTION}>
                      main {Number(it.payload.main_g ?? 0)}g of {Number(it.payload.whole_g ?? 0)}g ({pct}%)
                      {it.payload.disposal_pct == null ? (
                        <>{" · "}scrap {Number(it.payload.scrap_pct ?? 0)}%
                          {" · "}skin {Number(it.payload.skin_pct ?? 0)}%</>
                      ) : (
                        // The form since 2026-12-13 (yuejim): no Scrap box, two new ones.
                        <>{" · "}skin {Number(it.payload.skin_pct ?? 0)}%
                          {" · "}belly / tail {Number(it.payload.belly_pct ?? 0)}%
                          {" · "}scrap / disposal {Number(it.payload.disposal_pct ?? 0)}%</>
                      )}
                    </span>
                    {/* Four branches file more than one a day, on four
                        different shifts. Without it two cards for the same
                        day differ only by their numbers. */}
                    <span className={T_CAPTION}>
                      {String(it.payload.shift ?? "")}
                      {it.payload.reported_by ? ` · ${String(it.payload.reported_by)}` : ""}
                    </span>
                    {a ? <span className={BADGE_INFO}>{a.issue_type.join(", ")}</span>
                       : <span className={`${T_CAPTION} ml-auto text-violet-300`}>Answer</span>}
                  </button>
                  {isOpen && (
                    <div className="border-t border-white/8 px-4 py-3">
                      {/* The photo is the whole of the first question. Fetched
                          per item, never carried in the list (lesson 29). */}
                      {it.payload.has_photo ? (
                        <img
                          src={`/api/store/ops-review/item/${it.id}/photo`}
                          alt="Salmon cutting"
                          className="mb-3 max-h-80 w-full rounded-lg object-contain"
                        />
                      ) : (
                        <p className={`${T_CAPTION} mb-3 flex items-center gap-1.5 text-amber-300`}>
                          <Camera className="h-3.5 w-3.5" /> No photo on this record
                        </p>
                      )}
                      {a ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className={T_BODY}>
                            {a.issue_type.join(", ")} — {a.action_taken.join(", ")}
                            {a.note ? ` — ${a.note}` : ""}
                          </span>
                          <button className={`${SMALL_BUTTON} flex items-center gap-1.5`}
                                  disabled={busy === it.id || readOnly} onClick={() => void save(it, null)}>
                            <Undo2 className="h-3.5 w-3.5" /> Undo
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3">
                          <Chips label="Issue category" options={review.options.salmon_issues}
                                 value={d.issue_type} single disabled={busy === it.id || readOnly}
                                 onChange={(v) => patch(it.id, { issue_type: v })} />
                          <Chips label="Action plan" options={review.options.salmon_actions}
                                 value={d.action_taken} single disabled={busy === it.id || readOnly}
                                 onChange={(v) => patch(it.id, { action_taken: v })} />
                          <textarea className={TEXTAREA_CLASS} rows={2}
                                    placeholder="Note (required only for Other)"
                                    value={d.note}
                                    onChange={(e) => patch(it.id, { note: e.target.value })} />
                          <button className={PRIMARY_BUTTON} disabled={busy === it.id || readOnly}
                                  onClick={() => void save(it, { ...d })}>
                            Save
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Nothing submitted for three days ──
          Asked once per gap, not once a day. "No salmon cutting" answers it and
          keeps it quiet for a fortnight: a branch that has stopped cutting
          should not be asked the same question ten times. */}
      {noSalmon.length > 0 && (
        <div className="mb-4">
          <p className={`${T_SECTION} mb-2 flex items-center gap-2`}>
            <CalendarX className="h-4 w-4 text-amber-300" />
            Salmon yield — nothing submitted
          </p>
          <div className="flex flex-col gap-2">
            {noSalmon.map((it) => {
              const a = it.answer;
              const d = cur(it.id);
              const isOpen = open === it.id;
              const missing = d.outcome === "submission_missing";
              const chased = d.followed_up === "yes";
              return (
                <div key={it.id} className={`${GLASS_CARD} overflow-hidden`}>
                  <button
                    className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-white/4"
                    onClick={() => setOpen(isOpen ? null : it.id)}
                  >
                    <span className={BADGE_WARNING}>
                      {Number(it.payload.days_since ?? 0)} days
                    </span>
                    <span className={T_BODY}>
                      Last yield {String(it.payload.last_date ?? "")}
                      {it.payload.last_by ? ` by ${String(it.payload.last_by)}` : ""}
                    </span>
                    {/* A re-ask after a chase is a different thing to do than
                        the first ask, and says so rather than repeating it. */}
                    {it.payload.chased_on ? (
                      <span className={BADGE_WARNING}>
                        chased {String(it.payload.chased_on)} — still nothing
                      </span>
                    ) : null}
                    {a ? <span className={BADGE_INFO}>
                           {review.options.salmon_missing_outcomes
                             .find((o) => o.key === a.outcome)?.label ?? a.outcome}
                         </span>
                       : <span className={`${T_CAPTION} ml-auto text-violet-300`}>Answer</span>}
                  </button>
                  {isOpen && (
                    <div className="border-t border-white/8 px-4 py-3">
                      {a ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <span className={T_BODY}>
                            {review.options.salmon_missing_outcomes
                              .find((o) => o.key === a.outcome)?.label ?? a.outcome}
                            {a.followed_up === "yes" ? " — Kitchen team followed up on Discord" : ""}
                            {a.note ? ` — ${a.note}` : ""}
                          </span>
                          <button className={`${SMALL_BUTTON} flex items-center gap-1.5`}
                                  disabled={busy === it.id || readOnly} onClick={() => void save(it, null)}>
                            <Undo2 className="h-3.5 w-3.5" /> Undo
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3">
                          <Chips label="Which is it" options={review.options.salmon_missing_outcomes}
                                 value={d.outcome ? [d.outcome] : []} single
                                 disabled={busy === it.id || readOnly}
                                 onChange={(v) => patch(it.id, { outcome: v[0] ?? null, followed_up: null })} />
                          {missing && (
                            <>
                              <Chips label="Have you sent a follow-up message to the Kitchen team on Discord?"
                                     options={[{ key: "yes", label: "Yes" }, { key: "no", label: "Not yet" }]}
                                     value={d.followed_up ? [d.followed_up] : []} single
                                     disabled={busy === it.id || readOnly}
                                     onChange={(v) => patch(it.id, { followed_up: v[0] ?? null })} />
                              {d.followed_up === "no" && (
                                <p className={`${T_CAPTION} flex items-center gap-1.5 text-amber-300`}>
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  Send it first — chasing it is the whole of what this item asks for.
                                </p>
                              )}
                            </>
                          )}
                          <textarea className={TEXTAREA_CLASS} rows={2}
                                    placeholder="Note (optional)"
                                    value={d.note}
                                    onChange={(e) => patch(it.id, { note: e.target.value })} />
                          <button className={PRIMARY_BUTTON}
                                  disabled={busy === it.id || readOnly || !d.outcome || (missing && !chased)}
                                  onClick={() => void save(it, { ...d })}>
                            Save
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── One comment for the whole morning, then done ── */}
      {readOnly ? (
        <div className={`${GLASS_CARD} p-4`}>
          <p className={T_SECTION}>Already completed</p>
          <p className={`${T_BODY} mt-1`}>
            {review.completed_by && review.completed_by !== review.assigned_to
              ? `${review.completed_by} answered this one for you`
              : "You completed this one"}
            {review.completed_local ? ` on ${review.completed_local}` : ""}.
            {" "}What they recorded is above, and it stays as they left it.
          </p>
          {review.manager_comment && (
            <p className={`${T_BODY} mt-2 rounded-lg bg-white/5 p-3`}>{review.manager_comment}</p>
          )}
        </div>
      ) : (
      <div className={`${GLASS_CARD} p-4`}>
        <p className={`${T_LABEL} mb-1.5`}>What happened and what you did</p>
        <textarea
          className={TEXTAREA_CLASS} rows={3}
          placeholder="A few lines covering both quality and prep time."
          value={comment}
          onChange={(e) => setComment(e.target.value)}
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button className={PRIMARY_BUTTON} disabled={busy === -1 || left > 0}
                  onClick={() => void complete(false)}>
            Complete morning review
          </button>
          {left > 0 && (
            <span className={T_CAPTION}>
              {left} still to answer
            </span>
          )}
          {left > 0 && (
            /* A way to finish anyway, because a manager pulled onto the floor
               mid-review should not be stuck with a button that refuses. What
               was skipped stays visible on the record. */
            <button className={SMALL_BUTTON} disabled={busy === -1}
                    onClick={() => void complete(true)}>
              Finish without the rest
            </button>
          )}
        </div>
      </div>
      )}
    </div>
  );
}
