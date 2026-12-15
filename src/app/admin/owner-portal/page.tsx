"use client";
import { Fragment, useCallback, useEffect, useState } from "react";
import SelectDark from "@/components/SelectDark";
import { getAuthHeaders } from "@/lib/auth";

// HQ: franchise owner accounts. An owner sees only the stores ticked here, and
// sets their own password from a one-time link -- HQ never knows it. Sending a
// new link is also the reset: the old password and sessions stop working.

type Owner = {
  id: number; login_id: string; display_name: string; stores: string[]; active: boolean;
  has_password: boolean; invite_pending: boolean; invite_expires_at: string | null; last_login_at: string | null;
};
type StoreOpt = { code: string; name: string };

async function api(path: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(await getAuthHeaders()), ...(init?.headers || {}) },
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Request failed (${res.status})`);
  return data;
}

export default function OwnerPortalAdminPage() {
  const [owners, setOwners] = useState<Owner[]>([]);
  const [stores, setStores] = useState<StoreOpt[]>([]);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ login_id: "", display_name: "", stores: [] as string[] });
  const [links, setLinks] = useState<Record<number, { url: string; expires: string }>>({});

  const load = useCallback(async () => {
    try {
      const d = await api("/api/admin/owner-portal/owners");
      setOwners(d.owners);
      setStores(d.stores);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load.");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api("/api/admin/owner-portal/owners", { method: "POST", body: JSON.stringify(form) });
      setForm({ login_id: "", display_name: "", stores: [] });
      load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create."); }
  }

  async function invite(o: Owner) {
    if (o.has_password && !confirm(`Send ${o.display_name} a new link? Their current password stops working.`)) return;
    try {
      const d = await api(`/api/admin/owner-portal/owners/${o.id}/invite`, { method: "POST" });
      setLinks((l) => ({ ...l, [o.id]: { url: `${window.location.origin}${d.path}`, expires: d.expires_at } }));
      load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create the link."); }
  }

  async function toggle(o: Owner) {
    try {
      await api(`/api/admin/owner-portal/owners/${o.id}`, { method: "PATCH", body: JSON.stringify({ active: !o.active }) });
      load();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not update."); }
  }

  const storeName = (c: string) => stores.find((s) => s.code === c)?.name || c;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white">Owner Portal accounts</h1>
        <p className="text-sm text-slate-400">Franchise owners sign in at <span className="font-mono">/owner</span> and see only their own stores.</p>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}

      <form onSubmit={create} className="grid gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4 md:grid-cols-4">
        <input placeholder="Display name" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} required
          className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white" />
        <input placeholder="Login ID" value={form.login_id} onChange={(e) => setForm({ ...form, login_id: e.target.value })} required minLength={3}
          className="rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white" />
        <div className="flex items-center gap-3 text-sm text-slate-200">
          {stores.map((s) => (
            <label key={s.code} className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.stores.includes(s.code)}
                onChange={(e) => setForm({ ...form, stores: e.target.checked ? [...form.stores, s.code] : form.stores.filter((x) => x !== s.code) })} />
              {s.name}
            </label>
          ))}
        </div>
        <button type="submit" className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950">Add owner</button>
      </form>

      <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-white/[0.04] text-left text-xs uppercase tracking-wider text-slate-400">
            <tr><th className="px-3 py-2">Owner</th><th className="px-3 py-2">Login ID</th><th className="px-3 py-2">Stores</th>
              <th className="px-3 py-2">Status</th><th className="px-3 py-2">Last sign-in</th><th className="px-3 py-2" /></tr>
          </thead>
          <tbody>
            {owners.map((o) => (
              <tr key={o.id} className="border-t border-white/5 align-top">
                <td className="px-3 py-2 text-white">{o.display_name}</td>
                <td className="px-3 py-2 font-mono text-slate-300">{o.login_id}</td>
                <td className="px-3 py-2">{o.stores.map(storeName).join(", ")}</td>
                <td className="px-3 py-2">
                  {!o.active ? <span className="text-slate-500">Switched off</span>
                    : o.has_password ? <span className="text-emerald-300">Active</span>
                    : o.invite_pending ? <span className="text-amber-300">Waiting for password</span>
                    : <span className="text-slate-400">No link sent</span>}
                  {links[o.id] && (
                    <div className="mt-2 max-w-md space-y-1">
                      <p className="text-xs text-slate-400">Send this link to the owner (valid until {new Date(links[o.id].expires).toLocaleString()}):</p>
                      <div className="flex gap-2">
                        <input readOnly value={links[o.id].url} className="w-full rounded border border-white/10 bg-slate-900 px-2 py-1 font-mono text-xs text-white" />
                        <button type="button" onClick={() => navigator.clipboard.writeText(links[o.id].url)}
                          className="rounded border border-white/10 px-2 py-1 text-xs text-slate-200">Copy</button>
                      </div>
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 text-slate-400">{o.last_login_at ? new Date(o.last_login_at).toLocaleString() : "—"}</td>
                <td className="space-x-2 whitespace-nowrap px-3 py-2 text-right">
                  <button onClick={() => invite(o)} disabled={!o.active}
                    className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/5 disabled:opacity-40">
                    {o.has_password ? "Reset password link" : "Create password link"}
                  </button>
                  <button onClick={() => toggle(o)} className="rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/5">
                    {o.active ? "Switch off" : "Switch on"}
                  </button>
                </td>
              </tr>
            ))}
            {owners.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No owner accounts yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <MonthClose />
      <CostSheet />
    </div>
  );
}

// ── HQ only: the store's month, line by line (FOCO ledger stage 1) ───────────
type SheetLine = { group: "sales" | "cost" | "support"; key: string; label: string; amount: number | null; source: string; status: string; note: string };
type Sheet = {
  store: string; month: string; period_from: string; period_to: string; lines: SheetLine[]; gaps: string[]; notes?: string[]; missing: string[];
  complete: boolean; net_sales: number; store_costs: number; ck_cost: number; food_cost: number; labor: number; profit_before_fees: number;
};
const SHEET_STORES = [{ code: "TAFT", name: "Taft" }, { code: "PAR", name: "Paranaque" }];
// The month sheet also covers the Company's own store, for the Company's P&L (owner, 2026-11-02).
// It has no owner, so it is never in the ledger below.
const COST_SHEET_STORES = [...SHEET_STORES, { code: "CUB", name: "Cubao (company)" }];
const FIRST_MONTH = "2026-10";

function sheetMonths(): string[] {
  const now = new Date(Date.now() + (new Date().getTimezoneOffset() + 8 * 60) * 60000);
  const last = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const out: string[] = [];
  for (let c = FIRST_MONTH; c <= last;) {
    out.push(c);
    const [y, m] = c.split("-").map(Number);
    c = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return out.reverse();
}

const peso = (n: number | null) => (n == null ? "—" : `₱${n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const STATUS_STYLE: Record<string, string> = {
  actual: "text-slate-400", unreviewed: "text-amber-300", estimate: "text-sky-300", missing: "text-red-300",
  adjustment: "text-violet-300", not_counted: "text-slate-500 line-through", company_paid: "text-sky-300",
};
const STATUS_TEXT: Record<string, string> = {
  actual: "Recorded", unreviewed: "Invoice not checked yet", estimate: "Estimate", missing: "Not in the OS",
  adjustment: "Entered by HQ", not_counted: "Not counted (bill is in)", company_paid: "Paid by the Company",
};

function CostSheet() {
  const months = sheetMonths();
  const [store, setStore] = useState("TAFT");
  const [month, setMonth] = useState(months[0]);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    setSheet(null); setError("");
    api(`/api/admin/owner-portal/cost-sheet?store=${store}&month=${month}`)
      .then((d) => { if (live) setSheet(d); })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not load."); });
    return () => { live = false; };
  }, [store, month]);

  const pick = (on: boolean) => `rounded-lg border px-3 py-1.5 text-xs ${on ? "border-emerald-400 bg-emerald-500/15 text-emerald-200" : "border-white/10 text-slate-300 hover:bg-white/5"}`;
  const rows = (g: "sales" | "cost" | "support") => (sheet?.lines || []).filter((l) => l.group === g);

  return (
    <section className="space-y-4 border-t border-white/10 pt-6">
      <div>
        <h2 className="text-lg font-bold text-white">Store month sheet <span className="text-xs font-normal text-slate-400">HQ only</span></h2>
        <p className="text-sm text-slate-400">What the owner ledger will be built from: net sales and every store cost for the calendar month, with where each figure comes from. Owners do not see this page.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {COST_SHEET_STORES.map((s) => <button key={s.code} onClick={() => setStore(s.code)} className={pick(store === s.code)}>{s.name}</button>)}
        <span className="mx-1 h-5 w-px bg-white/10" />
        {months.map((m) => (
          <button key={m} onClick={() => setMonth(m)} className={pick(month === m)}>
            {new Date(`${m}-01T00:00:00`).toLocaleDateString("en-PH", { month: "short", year: "numeric" })}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {!sheet && !error && <p className="text-sm text-slate-400">Loading…</p>}
      {sheet && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[["Net sales (VAT out)", sheet.net_sales], ["Store costs", sheet.store_costs],
              // Cubao takes CK's food without a note-by-note bill (one kitchen): the Company pays for it as CK's purchases.
              ...(sheet.store === "CUB"
                ? [["Store profit (before CK's food)", sheet.profit_before_fees], ["CK goods", "not billed (same kitchen)"]]
                : [["Profit before FOCO fees", sheet.profit_before_fees], ["CK goods (at CK cost)", sheet.ck_cost]])].map(([k, v]) => (
              <div key={k as string} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <p className="text-xs text-slate-400">{k}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-white">{typeof v === "string" ? <span className="text-sm font-normal text-slate-400">{v}</span> : peso(v as number)}</p>
              </div>
            ))}
          </div>
          {!sheet.complete && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              Not final: {sheet.missing.length} cost line(s) are not in the OS, and some figures are estimates or unchecked invoices. {sheet.period_from} – {sheet.period_to}.
            </p>
          )}
          <div className="overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full text-sm tabular-nums">
              <thead className="bg-white/[0.04] text-left text-xs uppercase tracking-wider text-slate-400">
                <tr><th className="px-3 py-2">Line</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Source and detail</th></tr>
              </thead>
              <tbody>
                {(["sales", "cost", "support"] as const).filter((g) => g !== "support" || rows(g).length > 0).map((g) => (
                  <Fragment key={g}>
                    <tr className="border-t border-white/10 bg-white/[0.02]"><td colSpan={4} className="px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">{g === "sales" ? "Net sales" : g === "cost" ? "Store costs" : "Paid by the Company (not a store cost)"}</td></tr>
                    {rows(g).map((l, i) => (
                      <tr key={`${g}-${i}`} className="border-t border-white/5 align-top">
                        <td className="px-3 py-2 text-white">{l.label}</td>
                        <td className="px-3 py-2 text-right text-white">{peso(l.amount)}</td>
                        <td className={`px-3 py-2 text-xs ${STATUS_STYLE[l.status] || ""}`}>{STATUS_TEXT[l.status] || l.status}</td>
                        <td className="px-3 py-2 text-xs text-slate-400"><span className="text-slate-300">{l.source}</span>{l.note ? ` — ${l.note}` : ""}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          {(sheet.notes || []).length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-slate-500">{(sheet.notes || []).map((n) => <li key={n}>{n}</li>)}</ul>
          )}
          {sheet.gaps.length > 0 && (
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-slate-200">To check</p>
              <ul className="list-disc space-y-0.5 pl-5 text-slate-400">{sheet.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ── HQ only: closing the month, HQ entries, the year's tax, payments ─────────
type CloseRow = {
  month: string; status: "open" | "approved" | "published"; revision: number; net_sales: number; store_costs: number;
  foco_fees: number; operating_profit: number; corp_tax: number; corp_tax_rate: number; corp_tax_basis: string;
  after_tax_profit: number; ytd_after_tax_profit: number; interim_distribution: number; paid: number | null;
  ytd_payable: number; ytd_paid: number; year_end_due: number | null;
  complete: boolean; missing: string[]; gaps: string[]; approved_by: string | null; published_by: string | null;
  sheet: { lines: { status: string }[] } | null;
  company_support?: { fees_waived: Record<string, number>; fees_waived_total: number; trainee_labor: number; trainee_people: number; cost_share?: number; total: number };
};
type Support = { id: number; kind: "fee_waiver" | "trainee_labor" | "cost_share"; month_from: string; month_to: string; fees: string[]; staff_name: string; cost_key: string; amount: number | null; reason: string; entered_by: string; withdrawn_at: string | null };
const FEE_LABEL: Record<string, string> = { ck_supply_fee: "Food Supply Fee", operating_fee: "Operating Fee", royalty: "Royalty" };
// Support can be planned ahead: every contract month, not only those that have started.
const CONTRACT_MONTHS = Array.from({ length: 36 }, (_, i) => { const d = new Date(2026, 9 + i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })
  .map((m) => ({ value: m, label: m }));
type Adjustment = { id: number; month: string; key: string; label: string; amount: number; note: string; entered_by: string; withdrawn_at: string | null };
type HqLedger = {
  rows: CloseRow[]; adjustments: Adjustment[]; support: Support[]; year_tax_rates: Record<string, number>;
  payments: { id: number; month: string; amount: number; paid_on: string; reference: string }[];
  // Planned, not paid (owner, 2026-12-16: paid once a quarter).
  scheduled?: { id: number; month: string; amount: number; due_on: string; due_label: string; note: string }[];
  kpi: { paid_to_date: number; due_not_paid: number; scheduled_total?: number };
  history: { id: number; month: string; revision: number; status: string; approved_by: string; published_by: string; superseded_by: string; reopen_reason: string }[];
};
const ADJ_KEYS = [
  ["rent", "Rent"], ["cusa", "CUSA"], ["utilities", "Utilities and sanitation"], ["delivery_logistics", "Delivery and logistics"],
  ["kitchen_equipment", "Kitchen equipment"], ["pos_fees", "POS, Wi-Fi and card terminal fees"], ["pest", "Pest control"],
  ["repairs", "Repairs and maintenance"], ["marketing_local", "Local marketing"], ["business_taxes", "Business taxes"],
  ["food", "Food (correction)"], ["packaging", "Packaging (correction)"], ["labor", "Store payroll (correction)"],
  ["platform_fees", "Platform fees (correction)"], ["other", "Other store cost"], ["sales_other", "Sales (correction)"],
].map(([value, label]) => ({ value, label }));
// What the Company can pay part of: the lines the OS does not hold, food, and store payroll
// (owner, 2026-12-15: half of Taft's November payroll rise). Same keys as the server's.
const SUPPORT_COST_KEYS = [
  ...ADJ_KEYS.slice(0, 10),
  { value: "food", label: "Food" },
  { value: "labor", label: "Store staff payroll" },
  { value: "platform_fees", label: "GrabFood / foodpanda fees and discounts" },
];
const STATUS_CHIP: Record<string, string> = {
  open: "border-slate-500/40 text-slate-300", approved: "border-amber-500/40 text-amber-200", published: "border-emerald-500/40 text-emerald-200",
};

function MonthClose() {
  const [store, setStore] = useState("TAFT");
  const [data, setData] = useState<HqLedger | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adj, setAdj] = useState({ month: "", key: "rent", amount: "", note: "", label: "" });
  const [pay, setPay] = useState({ month: "", amount: "", paid_on: "", reference: "" });
  const [plan, setPlan] = useState({ month: "", amount: "", due_on: "", due_label: "" });
  const [tax, setTax] = useState({ fy: "2026", rate: "0.25", note: "" });
  const [sup, setSup] = useState({ kind: "fee_waiver", month_from: "", month_to: "", fees: [] as string[], staff_name: "", cost_key: "rent", amount: "", reason: "" });

  const load = useCallback(async () => {
    setError("");
    try { setData(await api(`/api/admin/foco/ledger?store=${store}`)); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load."); }
  }, [store]);
  useEffect(() => { setData(null); load(); }, [load]);

  async function act(body: Record<string, unknown>, path = "/api/admin/foco/close") {
    setBusy(true); setError("");
    try { await api(path, { method: "POST", body: JSON.stringify({ store, ...body }) }); await load(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save."); return false; }
    finally { setBusy(false); }
  }
  const openItems = (r: CloseRow) => r.missing.length + r.gaps.length
    + (r.sheet?.lines || []).filter((l) => l.status === "estimate" || l.status === "unreviewed").length;
  function approve(r: CloseRow) {
    const open = openItems(r);
    if (open && !confirm(`${r.month} still has ${open} open item(s) (missing lines and checks). Approve it as it stands?`)) return;
    act({ action: "approve", month: r.month, acknowledge_gaps: open > 0 });
  }
  function reopen(r: CloseRow) {
    const reason = prompt(`Why is ${r.month} reopened? The reason stays on record${r.status === "published" ? " and the owner will see a new revision" : ""}.`);
    if (reason) act({ action: "reopen", month: r.month, reason });
  }

  const months = (data?.rows || []).map((r) => ({ value: r.month, label: r.month }));
  const published = (data?.rows || []).filter((r) => r.status === "published").map((r) => ({ value: r.month, label: r.month }));
  const pick = (on: boolean) => `rounded-lg border px-3 py-1.5 text-xs ${on ? "border-emerald-400 bg-emerald-500/15 text-emerald-200" : "border-white/10 text-slate-300 hover:bg-white/5"}`;
  const input = "rounded-lg border border-white/10 bg-slate-900 px-3 py-2 text-sm text-white";

  return (
    <section className="space-y-4 border-t border-white/10 pt-6">
      <div>
        <h2 className="text-lg font-bold text-white">Monthly close and distributions <span className="text-xs font-normal text-slate-400">HQ only</span></h2>
        <p className="text-sm text-slate-400">Owners see a month only after it is approved and then published, in order. Corporate tax is 25% until the year&apos;s filed rate is set; the year is then worked out again and the difference becomes due.</p>
      </div>
      <div className="flex gap-2">{SHEET_STORES.map((s) => <button key={s.code} onClick={() => setStore(s.code)} className={pick(store === s.code)}>{s.name}</button>)}</div>
      {error && <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {!data ? <p className="text-sm text-slate-400">Loading…</p> : (
        <>
          <div className="overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full min-w-[900px] text-sm tabular-nums">
              <thead className="bg-white/[0.04] text-left text-xs uppercase tracking-wider text-slate-400">
                <tr><th className="px-3 py-2">Month</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Net sales</th>
                  <th className="px-3 py-2 text-right">Operating profit</th><th className="px-3 py-2 text-right">Tax</th>
                  <th className="px-3 py-2 text-right">After tax</th><th className="px-3 py-2 text-right">Payable YTD</th><th className="px-3 py-2 text-right">Paid YTD</th>
                  <th className="px-3 py-2">Open items</th><th className="px-3 py-2" /></tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.month} className="border-t border-white/5 align-top">
                    <td className="px-3 py-2 text-white">{r.month}{r.revision > 0 && <span className="ml-1 text-[10px] text-slate-500">rev {r.revision}</span>}</td>
                    <td className="px-3 py-2"><span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_CHIP[r.status]}`}>{r.status}</span></td>
                    <td className="px-3 py-2 text-right">{peso(r.net_sales)}</td>
                    <td className="px-3 py-2 text-right">{peso(r.operating_profit)}{r.company_support?.total ? <div className="text-[10px] text-sky-300">incl. Company support {peso(r.company_support.total)}</div> : null}</td>
                    <td className="px-3 py-2 text-right">{peso(r.corp_tax)}<div className="text-[10px] text-slate-500">{(r.corp_tax_rate * 100).toFixed(0)}% {r.corp_tax_basis}</div></td>
                    <td className="px-3 py-2 text-right">{peso(r.after_tax_profit)}</td>
                    <td className="px-3 py-2 text-right text-white">{peso(r.ytd_payable)}{r.year_end_due ? <div className="text-[10px] text-emerald-300">settle {peso(r.year_end_due)}</div> : null}</td>
                    <td className="px-3 py-2 text-right">{peso(r.ytd_paid)}{r.paid ? <div className="text-[10px] text-slate-500">this month {peso(r.paid)}</div> : null}</td>
                    <td className="px-3 py-2 text-xs text-slate-400">{r.missing.length} missing · {r.gaps.length} to check · {openItems(r) - r.missing.length - r.gaps.length} unchecked/estimate</td>
                    <td className="space-x-1 whitespace-nowrap px-3 py-2 text-right">
                      {r.status === "open" && <button disabled={busy} onClick={() => approve(r)} className="rounded border border-amber-500/40 px-2 py-1 text-xs text-amber-200 disabled:opacity-40">Approve</button>}
                      {r.status === "approved" && <button disabled={busy} onClick={() => act({ action: "publish", month: r.month })} className="rounded border border-emerald-500/40 px-2 py-1 text-xs text-emerald-200 disabled:opacity-40">Publish to owner</button>}
                      {r.status !== "open" && <button disabled={busy} onClick={() => reopen(r)} className="rounded border border-white/10 px-2 py-1 text-xs text-slate-300 disabled:opacity-40">Reopen</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-400">Paid to date {peso(data.kpi.paid_to_date)} · due, not yet paid {peso(data.kpi.due_not_paid)}{data.kpi.scheduled_total ? ` · planned ${peso(data.kpi.scheduled_total)}` : ""}. The month&apos;s line-by-line sheet is in the section below.</p>

          <form onSubmit={(e) => { e.preventDefault(); act({ ...sup }, "/api/admin/foco/support").then((ok) => ok && setSup({ ...sup, staff_name: "", reason: "" })); }}
            className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/[0.05] p-4">
            <p className="text-sm font-semibold text-white">Company support <span className="text-xs font-normal text-slate-400">the Company gives up a fee, or pays for a person in training</span></p>
            <p className="text-xs text-slate-400">The owner&apos;s ledger shows it as the Company&apos;s support (an amount, and a number of people -- never names). Costs stay as they are; only open months change, a closed month keeps what it was closed with.</p>
            <div className="flex flex-wrap items-center gap-2">
              <SelectDark value={sup.kind} onChange={(v) => setSup({ ...sup, kind: v })} aria-label="Kind"
                options={[{ value: "fee_waiver", label: "Waive fees" }, { value: "trainee_labor", label: "Pay for a person in training" }, { value: "cost_share", label: "Pay part of a store cost" }]} />
              <SelectDark value={sup.month_from} onChange={(v) => setSup({ ...sup, month_from: v })} options={CONTRACT_MONTHS} placeholder="From" aria-label="From month" />
              <SelectDark value={sup.month_to} onChange={(v) => setSup({ ...sup, month_to: v })} options={CONTRACT_MONTHS} placeholder="To" aria-label="To month" />
              {sup.kind === "fee_waiver" ? Object.entries(FEE_LABEL).map(([k, label]) => (
                <label key={k} className="flex items-center gap-1 text-xs text-slate-300">
                  <input type="checkbox" checked={sup.fees.includes(k)} onChange={(e) => setSup({ ...sup, fees: e.target.checked ? [...sup.fees, k] : sup.fees.filter((f) => f !== k) })} />{label}
                </label>
              )) : sup.kind === "trainee_labor" ? <input value={sup.staff_name} onChange={(e) => setSup({ ...sup, staff_name: e.target.value })} placeholder="Staff name as in payroll" className={input} />
                : <>
                  <SelectDark value={sup.cost_key} onChange={(v) => setSup({ ...sup, cost_key: v })} aria-label="Cost line" options={SUPPORT_COST_KEYS} />
                  <input value={sup.amount} onChange={(e) => setSup({ ...sup, amount: e.target.value })} placeholder="PHP a month, without VAT" inputMode="decimal" className={input} />
                </>}
            </div>
            <input value={sup.reason} onChange={(e) => setSup({ ...sup, reason: e.target.value })} placeholder="Why (kept on record)" required className={`${input} w-full`} />
            <button disabled={busy || !sup.month_from || !sup.month_to} className="rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-40">Add support</button>
            <ul className="space-y-1 pt-2 text-xs text-slate-400">
              {(data.support || []).filter((x) => !x.withdrawn_at).map((x) => (
                <li key={x.id} className="flex items-start justify-between gap-2">
                  <span>{x.month_from}–{x.month_to} · {x.kind === "fee_waiver" ? `waive ${x.fees.map((f) => FEE_LABEL[f] || f).join(", ")}` : x.kind === "trainee_labor" ? `pays for ${x.staff_name}` : `pays ${peso(x.amount)} a month of ${x.cost_key}`} — {x.reason} ({x.entered_by})</span>
                  <button type="button" onClick={() => { const r = prompt("Why is this support withdrawn?"); if (r) act({ reason: r }, `/api/admin/foco/support/${x.id}/withdraw`); }} className="text-red-300">Withdraw</button>
                </li>
              ))}
            </ul>
          </form>

          <div className="grid gap-4 lg:grid-cols-3">
            <form onSubmit={(e) => { e.preventDefault(); act({ ...adj }, "/api/admin/foco/adjustments").then((ok) => ok && setAdj({ ...adj, amount: "", note: "", label: "" })); }}
              className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
              <p className="text-sm font-semibold text-white">Add a cost the OS does not hold</p>
              <p className="text-xs text-slate-400">The rent from the lease until the mall&apos;s bill comes in, or a correction found when checking. Only while the month is open.</p>
              <SelectDark value={adj.month} onChange={(v) => setAdj({ ...adj, month: v })} options={months} placeholder="Month" aria-label="Month" />
              <SelectDark value={adj.key} onChange={(v) => setAdj({ ...adj, key: v })} options={ADJ_KEYS} aria-label="Line" />
              <input value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} placeholder="Amount (PHP, without VAT; negative for a credit)" inputMode="decimal" required className={`${input} w-full`} />
              <input value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} placeholder="Where it comes from (shown with the line)" required className={`${input} w-full`} />
              <button disabled={busy || !adj.month} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-40">Add</button>
              <ul className="space-y-1 pt-2 text-xs text-slate-400">
                {data.adjustments.filter((a) => !a.withdrawn_at).map((a) => (
                  <li key={a.id} className="flex items-start justify-between gap-2">
                    <span>{a.month} · {a.label || a.key} · {peso(a.amount)} — {a.note} ({a.entered_by})</span>
                    <button type="button" onClick={() => { const r = prompt("Why is this entry withdrawn?"); if (r) act({ reason: r }, `/api/admin/foco/adjustments/${a.id}/withdraw`); }} className="text-red-300">Withdraw</button>
                  </li>
                ))}
              </ul>
            </form>

            <form onSubmit={(e) => { e.preventDefault(); act({ ...pay }, "/api/admin/foco/payments").then((ok) => ok && setPay({ month: "", amount: "", paid_on: "", reference: "" })); }}
              className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
              <p className="text-sm font-semibold text-white">Record a distribution paid</p>
              <p className="text-xs text-slate-400">For a published month. The owner sees it as paid; what is due next counts it.</p>
              <SelectDark value={pay.month} onChange={(v) => setPay({ ...pay, month: v })} options={published} placeholder="Month" aria-label="Month paid for" />
              <input value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} placeholder="Amount paid (PHP)" inputMode="decimal" required className={`${input} w-full`} />
              <input type="date" value={pay.paid_on} onChange={(e) => setPay({ ...pay, paid_on: e.target.value })} required className={`${input} w-full`} aria-label="Paid on" />
              <input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} placeholder="Bank reference" required className={`${input} w-full`} />
              <button disabled={busy || !pay.month} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-40">Record</button>
              <ul className="space-y-1 pt-2 text-xs text-slate-400">
                {data.payments.map((p) => (
                  <li key={p.id} className="flex items-start justify-between gap-2">
                    <span>{p.paid_on} · for {p.month} · {peso(p.amount)} · {p.reference}</span>
                    <button type="button" onClick={() => { const r = prompt("Why is this payment record voided?"); if (r) act({ reason: r }, `/api/admin/foco/payments/${p.id}/void`); }} className="text-red-300">Void</button>
                  </li>
                ))}
              </ul>
            </form>

            <form onSubmit={(e) => { e.preventDefault(); act({ ...plan }, "/api/admin/foco/schedule").then((ok) => ok && setPlan({ month: "", amount: "", due_on: "", due_label: "" })); }}
              className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-4" data-testid="plan-distribution">
              <p className="text-sm font-semibold text-white">Plan a distribution</p>
              <p className="text-xs text-slate-400">Distributions are paid once a quarter. The owner sees a planned payment as planned, with its date; it counts as paid only when the transfer is recorded above, which marks it paid.</p>
              <SelectDark value={plan.month} onChange={(v) => setPlan({ ...plan, month: v })} options={published} placeholder="Month" aria-label="Month planned for" />
              <input value={plan.amount} onChange={(e) => setPlan({ ...plan, amount: e.target.value })} placeholder="Amount (PHP)" inputMode="decimal" required className={`${input} w-full`} />
              <input type="date" value={plan.due_on} onChange={(e) => setPlan({ ...plan, due_on: e.target.value })} required className={`${input} w-full`} aria-label="Planned date" />
              <input value={plan.due_label} onChange={(e) => setPlan({ ...plan, due_label: e.target.value })} placeholder="As the owner reads it, e.g. 2027年1月中旬" className={`${input} w-full`} />
              <button disabled={busy || !plan.month} className="rounded-lg bg-sky-500 px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-40">Plan</button>
              <ul className="space-y-1 pt-2 text-xs text-slate-400">
                {(data.scheduled || []).map((p) => (
                  <li key={p.id} className="flex items-start justify-between gap-2">
                    <span>{p.due_label || p.due_on} ({p.due_on}) · for {p.month} · {peso(p.amount)}</span>
                    <button type="button" onClick={() => { const r = prompt("Why is this planned payment cancelled?"); if (r) act({ reason: r }, `/api/admin/foco/schedule/${p.id}/cancel`); }} className="text-red-300">Cancel</button>
                  </li>
                ))}
              </ul>
            </form>

            <form onSubmit={(e) => { e.preventDefault(); act({ ...tax }, "/api/admin/foco/year-tax"); }}
              className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
              <p className="text-sm font-semibold text-white">Corporate tax rate for the year</p>
              <p className="text-xs text-slate-400">The rate the company filed for the financial year (one entity: both stores). 20% only when its taxable income is at most ₱5M and its total assets at most ₱100M.</p>
              <input value={tax.fy} onChange={(e) => setTax({ ...tax, fy: e.target.value })} placeholder="Year" inputMode="numeric" className={`${input} w-full`} aria-label="Financial year" />
              <SelectDark value={tax.rate} onChange={(v) => setTax({ ...tax, rate: v })} options={[{ value: "0.25", label: "25%" }, { value: "0.20", label: "20%" }]} aria-label="Rate" />
              <input value={tax.note} onChange={(e) => setTax({ ...tax, note: e.target.value })} placeholder="From (return filed, accountant)" required className={`${input} w-full`} />
              <button disabled={busy} className="rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-40">Set</button>
              <p className="pt-2 text-xs text-slate-400">Set: {Object.keys(data.year_tax_rates).length ? Object.entries(data.year_tax_rates).map(([fy, r]) => `${fy} ${(r * 100).toFixed(0)}%`).join(", ") : "none yet (25% provisional)"}</p>
            </form>
          </div>

          {data.history.length > 0 && (
            <details className="rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs text-slate-400">
              <summary className="cursor-pointer text-sm text-white">Close history ({data.history.length})</summary>
              <ul className="mt-2 space-y-1">
                {data.history.map((h) => (
                  <li key={h.id}>{h.month} rev {h.revision} · {h.status} · approved by {h.approved_by || "—"}{h.published_by ? ` · published by ${h.published_by}` : ""}{h.reopen_reason ? ` · reopened by ${h.superseded_by}: ${h.reopen_reason}` : ""}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
