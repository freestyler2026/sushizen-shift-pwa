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
import { money } from "@/lib/currency";

interface Candidate {
  id: number; vendor_name: string; invoice_number: string; invoice_date: string | null;
  total_amount: number | null; store_name: string; lines: number; review_status?: string;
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
}

export default function InvoicePages({ invoiceId, city, authHeaders, refreshKey, onChanged }: Props) {
  const [info, setInfo] = useState<PagesInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
          <button type="button" disabled={busy} onClick={() => void attach(c.id)}
            className="mt-2 rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-50">
            {busy ? "Adding…" : `Add as another page of row #${c.id}`}
          </button>
        </div>
      ) : null}
      {error && <p className="mx-5 mt-1 text-xs text-red-300">{error}</p>}
    </>
  );
}
