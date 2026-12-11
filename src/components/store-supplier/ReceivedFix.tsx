"use client";

/**
 * Back office corrects the received quantities of a received supplier order.
 *
 * Owner, 2026-12-11: Paranaque's Three-S order of 5 October (SSO-233) was
 * received by a Taft staff member with Taft's delivery and invoice. The
 * quantities are corrected from Paranaque's own invoice; each change is kept
 * with the reason in the order's manual changes.
 */
import { useState } from "react";
import { Scale } from "lucide-react";
import { getAuthHeaders } from "@/lib/auth";
import { INPUT_CLASS } from "@/lib/ui-tokens";

export interface FixItem { id: number; item_name: string; unit: string; qty_received: number | null }

interface Props {
  orderId: number;
  items: FixItem[];
  onChanged: (order: unknown) => void;
}

export default function ReceivedFix({ orderId, items, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function start() {
    setQty(Object.fromEntries(items.map((i) => [i.id, i.qty_received == null ? "" : String(Number(i.qty_received))])));
    setReason(""); setError(""); setOpen(true);
  }

  const changed = items.filter((i) => {
    const v = qty[i.id];
    if (v === undefined || v.trim() === "") return false;
    return Number(v) !== Number(i.qty_received ?? NaN);
  });
  const invalid = items.some((i) => (qty[i.id] ?? "").trim() !== "" && !(Number(qty[i.id]) >= 0));

  async function save() {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/admin/store-supplier/orders/${orderId}/received-fix`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ reason, items: changed.map((i) => ({ item_id: i.id, qty_received: Number(qty[i.id]) })) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setError((j as { detail?: string }).detail || `Could not save (${res.status}).`); return; }
      setOpen(false);
      onChanged((j as { order: unknown }).order);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  }

  if (!open) {
    return (
      <button type="button" onClick={start}
        className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10">
        <Scale className="h-3 w-3" /> Correct received quantities
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs" data-testid="received-fix">
      <p className="font-semibold text-zinc-200">Correct received quantities</p>
      <p className="text-[11px] text-zinc-500">Change only the lines that are wrong. Each change is kept with the reason under Manual changes.</p>
      <div className="max-h-72 space-y-1 overflow-y-auto">
        {items.map((i) => (
          <label key={i.id} className="flex items-center gap-2">
            <span className="flex-1 text-zinc-300">{i.item_name}</span>
            <span className="w-14 text-right tabular-nums text-zinc-500">{i.qty_received == null ? "—" : Number(i.qty_received)}</span>
            <input type="number" min={0} step="0.01" inputMode="decimal" aria-label={`${i.item_name} received`}
              className={`${INPUT_CLASS} w-24 py-1 text-right`} value={qty[i.id] ?? ""}
              onChange={(e) => setQty((q) => ({ ...q, [i.id]: e.target.value }))} />
            <span className="w-8 text-zinc-500">{i.unit}</span>
          </label>
        ))}
      </div>
      <textarea className={INPUT_CLASS} rows={2} aria-label="Reason for the correction"
        placeholder="Why (for example: Taft's delivery was entered; quantities from Paranaque's invoice 02767)"
        value={reason} onChange={(e) => setReason(e.target.value)} />
      {invalid && <p className="text-red-300">A quantity must be a number, 0 or more.</p>}
      {error && <p className="text-red-300">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="button" disabled={busy || invalid || changed.length === 0 || reason.trim().length < 5}
          onClick={() => void save()}
          className="rounded-lg bg-violet-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-500 disabled:opacity-40">
          {busy ? "Saving…" : `Save ${changed.length} change${changed.length === 1 ? "" : "s"}`}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-[11px] text-zinc-400 hover:text-zinc-200">Cancel</button>
      </div>
    </div>
  );
}
