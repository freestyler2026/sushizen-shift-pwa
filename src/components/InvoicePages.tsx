"use client";

/**
 * An invoice printed on two sheets under one number (Kanan, Dubai, 2026-12-11).
 *
 * The second sheet of a long invoice carries the same number. The Hub keeps
 * one photo per number, so the second sheet was refused ("already held by
 * another approved photo") and its lines never reached the Hub; with the same
 * total read on both, the duplicate check set one aside. Here the reviewer says
 * "this photo is another page of that invoice": its lines join that invoice,
 * its amount is counted once. A second photo of the SAME sheet is still
 * rejected -- the system cannot tell the two apart, so a person decides.
 */
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { money } from "@/lib/currency";

interface Candidate {
  id: number; vendor_name: string; invoice_number: string; invoice_date: string | null;
  total_amount: number | null; store_name: string; lines: number; review_status?: string;
  file_name?: string; uploaded_at?: string | null; reviewed_by?: string; reviewed_at?: string | null;
  /** Byte for byte the same file as this photo; null when either has no fingerprint. */
  same_file?: boolean | null;
  /** What the Supplier Invoice Hub holds from that photo. */
  in_hub?: { invoice_no: string; grand_total: number | null } | null;
}
interface PagesInfo {
  page_of: number | null;
  pages: { id: number; review_status: string; lines: number }[];
  duplicate_of: number | null;
  main_candidate: Candidate | null;
}

export async function attachAsPage(invoiceId: number, mainId: number, authHeaders: Record<string, string>) {
  const res = await fetch(`/api/admin/drive-invoices/${invoiceId}/attach-page`, {
    method: "POST",
    headers: { ...authHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ main_id: mainId }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j as { detail?: string }).detail || `Could not add the page (${res.status}).`);
  return j as { main_id: number; total_moved_to_main?: boolean };
}

interface Props {
  invoiceId: number;
  city: string;
  authHeaders: Record<string, string>;
  refreshKey: number;
  onChanged: (change: { review_status: string; page_of: number | null }) => void;
  /** This photo's file name, for the side-by-side view. */
  fileName?: string;
}

export default function InvoicePages({ invoiceId, city, authHeaders, refreshKey, onChanged, fileName }: Props) {
  const [info, setInfo] = useState<PagesInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [compare, setCompare] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/drive-invoices/${invoiceId}/pages`, { headers: authHeaders });
      if (!res.ok) return;
      const j = (await res.json()) as Partial<PagesInfo>;
      setInfo({ page_of: j.page_of ?? null, pages: Array.isArray(j.pages) ? j.pages : [],
                duplicate_of: j.duplicate_of ?? null, main_candidate: j.main_candidate ?? null });
    } catch { /* the banner is optional */ }
  }, [invoiceId, authHeaders]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  async function attach(mainId: number) {
    setBusy(true); setError("");
    try {
      await attachAsPage(invoiceId, mainId, authHeaders);
      onChanged({ review_status: "approved", page_of: mainId });
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add the page."); }
    finally { setBusy(false); }
  }

  async function detach() {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/admin/drive-invoices/${invoiceId}/detach-page`, { method: "POST", headers: authHeaders });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((j as { detail?: string }).detail || `Could not undo (${res.status}).`);
      onChanged({ review_status: "pending_review", page_of: null });
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not undo."); }
    finally { setBusy(false); }
  }

  if (!info) return null;
  const c = info.main_candidate;
  const box = "mx-5 mt-3 rounded-xl border px-4 py-2.5 text-xs";
  return (
    <>
      {info.page_of ? (
        <div className={`${box} border-sky-500/30 bg-sky-500/10 text-sky-100`} data-testid="invoice-page-of">
          <p>
            <span className="font-semibold">Page of row #{info.page_of}.</span> Its lines are part of that invoice in the Hub;
            its amount is counted there, once.
          </p>
          <button type="button" disabled={busy} onClick={() => void detach()}
            className="mt-1.5 text-[11px] text-sky-300 underline hover:text-sky-200 disabled:opacity-50">
            Not a page of it — review this photo on its own
          </button>
        </div>
      ) : info.pages.length > 0 ? (
        <div className={`${box} border-sky-500/30 bg-sky-500/10 text-sky-100`} data-testid="invoice-has-pages">
          This invoice has {info.pages.length + 1} pages: this photo and {info.pages.map((p) => `row #${p.id} (${p.lines} line${p.lines === 1 ? "" : "s"})`).join(", ")}.
          Their lines are sent to the Hub with this one.
        </div>
      ) : c ? (
        <div className={`${box} border-amber-500/30 bg-amber-500/10 text-amber-100`} data-testid="invoice-page-offer">
          <p>
            Invoice <span className="font-semibold">{c.invoice_number}</span> from {c.vendor_name || "this supplier"} is already{" "}
            {c.review_status && c.review_status !== "approved" ? `in the Inbox (${c.review_status.replace("_", " ")})` : "approved"} as
            row #{c.id} ({c.total_amount != null ? money(city, c.total_amount) : "no total"}, {c.lines} line{c.lines === 1 ? "" : "s"}).
          </p>
          <p className="mt-1 text-amber-200/80">
            A long invoice printed on two sheets: add this photo as its next page — its lines join that invoice, the amount is
            counted once. A second photo of the same sheet: Reject.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setCompare(true)} data-testid="compare-registered"
              className="rounded-lg border border-sky-400/40 bg-sky-500/20 px-3 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-500/30">
              Compare with row #{c.id} side by side
            </button>
            <button type="button" disabled={busy} onClick={() => void attach(c.id)}
              className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-50">
              {busy ? "Adding…" : `Add as another page of row #${c.id}`}
            </button>
          </div>
        </div>
      ) : null}
      {compare && c && (
        <ComparePhotos thisId={invoiceId} thisFile={fileName || ""} other={c} city={city} authHeaders={authHeaders} busy={busy}
          onAttach={() => { setCompare(false); void attach(c.id); }} onClose={() => setCompare(false)} />
      )}
      {error && <p className="mx-5 mt-1 text-xs text-red-300">{error}</p>}
    </>
  );
}

/** One Inbox photo, fetched through the server (only the upload service
 *  account can read the Drive file). */
function usePhoto(id: number, authHeaders: Record<string, string>) {
  const [state, setState] = useState<{ photo: string | null; failed: boolean }>({ photo: null, failed: false });
  useEffect(() => {
    let alive = true;
    setState({ photo: null, failed: false });
    fetch(`/api/admin/drive-invoices/${id}/file`, { headers: authHeaders })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (alive) setState({ photo: d?.photo ?? null, failed: !d?.photo }); })
      .catch(() => { if (alive) setState({ photo: null, failed: true }); });
    return () => { alive = false; };
  }, [id, authHeaders]);
  return state;
}

function PhotoPane({ id, title, lines, authHeaders }: {
  id: number; title: string; lines: string[]; authHeaders: Record<string, string>;
}) {
  const { photo, failed } = usePhoto(id, authHeaders);
  const [big, setBig] = useState(false);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col rounded-xl border border-white/10 bg-black/30">
      <div className="border-b border-white/10 px-3 py-2 text-xs">
        <p className="font-semibold text-white">{title}</p>
        {lines.filter(Boolean).map((l) => <p key={l} className="text-white/55">{l}</p>)}
      </div>
      <div className={`min-h-0 flex-1 overflow-auto p-2 ${big ? "cursor-zoom-out" : "cursor-zoom-in"}`}
           onClick={() => setBig((b) => !b)} title={big ? "Click to fit" : "Click to enlarge"}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt={title} className={big ? "max-w-none w-[200%]" : "mx-auto max-h-full w-auto object-contain"} />
        ) : (
          <p className="p-4 text-xs text-white/40">{failed ? "The photo could not be loaded." : "Loading the photo…"}</p>
        )}
      </div>
    </div>
  );
}

/** This photo and the registered one, side by side (Kanan, 2026-12-14: the
 *  banner named "row #7351", but that photo was nowhere she could see it, so
 *  whether the photo set aside was the same sheet could not be decided). */
function ComparePhotos({ thisId, thisFile, other, city, authHeaders, busy, onAttach, onClose }: {
  thisId: number; thisFile: string; other: Candidate; city: string; authHeaders: Record<string, string>;
  busy: boolean; onAttach: () => void; onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const day = (v?: string | null) => (v ? String(v).slice(0, 10) : "");
  const registered = [
    other.file_name ? `File ${other.file_name}` : "",
    [other.vendor_name, other.invoice_number, other.invoice_date].filter(Boolean).join(" · "),
    `${other.total_amount != null ? money(city, other.total_amount) : "no total"} · ${other.lines} line${other.lines === 1 ? "" : "s"}${other.store_name ? ` · ${other.store_name}` : ""}`,
    other.uploaded_at ? `Uploaded ${day(other.uploaded_at)}` : "",
    other.review_status === "approved" || !other.review_status
      ? `Approved${other.reviewed_by ? ` by ${other.reviewed_by}` : ""}${other.reviewed_at ? ` on ${day(other.reviewed_at)}` : ""}`
      : `In the Inbox (${other.review_status.replace("_", " ")})`,
    other.in_hub
      ? `In the Supplier Invoice Hub as ${other.in_hub.invoice_no}${other.in_hub.grand_total != null ? ` (${money(city, other.in_hub.grand_total)})` : ""}, read from this photo`
      : "",
  ];
  // On document.body: inside the Inbox modal (z-50, its own stacking context)
  // the desktop sidebar (z-60) covered the left photo, whatever z this had.
  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-black/90 p-3 backdrop-blur-sm" role="dialog" aria-label="Compare photos"
         data-testid="compare-photos">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-white/80">
        <p>
          {other.same_file === true ? (
            <span className="font-semibold text-amber-200">The same file was uploaded twice (identical bytes). </span>
          ) : null}
          Is this photo the same sheet as row #{other.id}, or the next page of it? Click a photo to enlarge it.
        </p>
        <div className="flex items-center gap-2">
          <button type="button" disabled={busy} onClick={onAttach}
            className="rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-50">
            Another page — add it to row #{other.id}
          </button>
          <button type="button" onClick={onClose}
            className="rounded-lg border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-semibold text-white hover:bg-white/20">
            Close
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
        <PhotoPane id={thisId} title={`This photo (row #${thisId})`} lines={thisFile ? [`File ${thisFile}`] : []} authHeaders={authHeaders} />
        <PhotoPane id={other.id} title={`Registered: row #${other.id}`} lines={registered} authHeaders={authHeaders} />
      </div>
    </div>,
    document.body,
  );
}
