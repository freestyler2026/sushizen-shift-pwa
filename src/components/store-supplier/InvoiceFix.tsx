"use client";

/**
 * Back office replaces or removes the invoice on a received supplier order.
 *
 * Aliana Manuel, 2026-12-11: a Taft staff member received Paranaque's Three-S
 * order with Taft's invoice, and the invoice could not be taken off once the
 * order was received. The server moves the PO Match record and the VAT
 * reading along with it, and undoes the back-office check.
 */
import { useState } from "react";
import { Camera, ExternalLink, History, RefreshCw, Trash2 } from "lucide-react";
import { getAuthHeaders, getUploadHeaders } from "@/lib/auth";
import { prepareUpload, readError } from "@/lib/image-compress";
import { INPUT_CLASS } from "@/lib/ui-tokens";

export interface InvoiceChange {
  action: "replaced" | "removed";
  old_number: string | null; old_photo_url: string | null;
  new_number: string | null; new_photo_url: string | null;
  reason: string; changed_by: string; changed_at: string;
}

interface Props {
  orderId: number;
  store: string;
  orderDate: string;
  hasInvoice: boolean;
  canFix: boolean;
  changes: InvoiceChange[];
  onChanged: (order: unknown) => void;
}

export default function InvoiceFix({ orderId, store, orderDate, hasInvoice, canFix, changes, onChanged }: Props) {
  const [mode, setMode] = useState<"" | "replace" | "remove">("");
  const [photo, setPhoto] = useState("");
  const [uploading, setUploading] = useState(false);
  const [number, setNumber] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function reset() { setMode(""); setPhoto(""); setNumber(""); setReason(""); setError(""); }

  async function upload(file: File) {
    setUploading(true); setError(""); setPhoto("");
    try {
      const fd = new FormData();
      fd.append("file", await prepareUpload(file));
      fd.append("store", store);
      fd.append("order_date", orderDate);
      const res = await fetch(`/api/admin/store-supplier/orders/${orderId}/upload-invoice-photo`,
        { method: "POST", headers: getUploadHeaders(), body: fd });
      if (!res.ok) { setError(await readError(res, "Photo upload failed.")); return; }
      setPhoto((await res.json()).photo_url ?? "");
    } catch (e) { setError(e instanceof Error ? e.message : "Photo upload failed."); }
    finally { setUploading(false); }
  }

  async function save() {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/admin/store-supplier/orders/${orderId}/invoice/change`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(mode === "replace"
          ? { reason, invoice_photo_url: photo, invoice_number: number.trim() || null }
          : { reason }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError((j as { detail?: string }).detail || `Could not save (${res.status}).`); return; }
      reset();
      onChanged((j as { order: unknown }).order);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }

  const ready = reason.trim().length >= 5 && (mode === "remove" || (!!photo && !uploading));

  return (
    <div className="space-y-2" data-testid="invoice-fix">
      {canFix && !mode && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setMode("replace")}
            className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10">
            <RefreshCw className="h-3 w-3" /> Replace invoice
          </button>
          {hasInvoice && (
            <button type="button" onClick={() => setMode("remove")}
              className="flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] text-red-200 hover:bg-red-500/20">
              <Trash2 className="h-3 w-3" /> Remove invoice
            </button>
          )}
        </div>
      )}

      {mode && (
        <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs">
          <p className="font-semibold text-zinc-200">
            {mode === "replace" ? "Replace the invoice on this order" : "Remove the invoice from this order"}
          </p>
          <p className="text-[11px] text-zinc-500">
            {mode === "replace"
              ? "The new photo takes the old one's place here and on PO Match. The invoice check is undone, and the VAT ledger reads the new photo."
              : "The order is left with no invoice until the right one is attached. The invoice check is undone, and the old photo leaves the VAT ledger."}
          </p>
          {mode === "replace" && (
            <>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-white/15 px-3 py-2 text-zinc-400 hover:bg-white/5">
                <Camera className="h-4 w-4" />
                {uploading ? "Uploading…" : photo ? "Photo attached — tap to choose another" : "Upload the correct invoice photo"}
                <input type="file" accept="image/*,application/pdf" className="hidden" aria-label="Correct invoice photo"
                  disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
              </label>
              {photo && (
                <a href={photo} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-blue-400">
                  View the new photo <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <input className={INPUT_CLASS} placeholder="Invoice number on the correct invoice" aria-label="Invoice number"
                value={number} onChange={(e) => setNumber(e.target.value)} />
            </>
          )}
          <textarea className={INPUT_CLASS} rows={2} aria-label="Reason"
            placeholder="Why (for example: Taft's invoice, received under Paranaque's order)"
            value={reason} onChange={(e) => setReason(e.target.value)} />
          {error && <p className="text-red-300">{error}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={!ready || busy} onClick={() => void save()}
              className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white disabled:opacity-40 ${mode === "replace" ? "bg-violet-600 hover:bg-violet-500" : "bg-red-600 hover:bg-red-500"}`}>
              {busy ? "Saving…" : mode === "replace" ? "Replace" : "Remove"}
            </button>
            <button type="button" onClick={reset} className="rounded-lg px-3 py-1.5 text-[11px] text-zinc-400 hover:text-zinc-200">Cancel</button>
          </div>
        </div>
      )}

      {changes.length > 0 && (
        <ul className="space-y-1 text-[11px] text-zinc-500">
          {changes.map((c, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-1.5">
              <History className="h-3 w-3 self-center" />
              <span className="text-zinc-300">Invoice {c.action} by {c.changed_by}</span>
              <span>{new Date(c.changed_at).toLocaleDateString()}</span>
              <span>· was {c.old_number || "no number"}{c.action === "replaced" ? ` → ${c.new_number || "no number"}` : ""}</span>
              {c.old_photo_url && (
                <a href={c.old_photo_url} target="_blank" rel="noopener noreferrer" className="text-blue-400/80">old photo</a>
              )}
              <span className="text-zinc-400">· {c.reason}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
