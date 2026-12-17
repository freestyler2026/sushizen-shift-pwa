"use client";

/**
 * The store-funded GrabFood discount, day by day per Manila store (owner, 2026-12-15).
 *
 * Taft's ran at 75% from 11/17 20:46 to 11/21 19:18 against the Company's 50%, and nobody
 * knew for four weeks. The price checks below this section watch menu prices and cannot
 * see a campaign; this reads what each store was actually charged (Grab transactions).
 */
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import { getAuth } from "@/lib/auth";
import {
  BADGE_ERROR, BADGE_SUCCESS, BADGE_WARNING, GLASS_CARD,
  T_BODY, T_CAPTION, T_SECTION, TABLE_CELL, TABLE_HEADER, TABLE_ROW,
} from "@/lib/ui-tokens";

type Cell = {
  rate: number; orders: number; order_value: number; store_discount: number;
  excess_discount: number; high_orders: number; flagged: boolean;
};
type Alert = {
  id: number; store_code: string; day: string; orders: number; order_value: number;
  store_discount: number; rate: number; high_orders: number; first_high_at: string | null;
  last_high_at: string | null; excess_discount: number; notified_at: string | null; notify_error: string | null;
};
export type Watch = {
  target_rate: number; alert_rate: number; high_order_rate: number; high_orders: number;
  stores: { code: string; name: string; last_day: string }[];
  days: { day: string; stores: Record<string, Cell> }[];
  alerts: Alert[];
  /** Stores whose GrabFood data has stopped (nothing for 3+ days): almost always an expired Grab login. */
  stale?: { code: string; name: string; last_day: string; days_behind: number | null; session: string }[];
  recipients: string[];
};

const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
const peso = (n: number) => `₱${Math.round(n).toLocaleString("en-PH")}`;
const hhmm = (s: string | null) => (s ? s.slice(11, 16) : "");

function cellClass(c: Cell | undefined, target: number): string {
  if (!c) return "text-zinc-600";
  if (c.flagged) return "bg-red-500/15 text-red-300 font-semibold";
  if (c.rate > target + 0.005) return "bg-amber-500/10 text-amber-300";
  return "text-zinc-300";
}

export default function GrabDiscountWatch() {
  const [data, setData] = useState<Watch | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const auth = getAuth();
    fetch("/api/admin/grab-discount-watch?days=30", {
      headers: auth?.accessToken ? { Authorization: `Bearer ${auth.accessToken}` } : {},
    })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error(await r.text()))))
      .then((j: Watch) => setData(j))
      .catch((e) => setError(String(e?.message || e)));
  }, []);

  return (
    <section className={`${GLASS_CARD} p-5 space-y-4`} data-testid="grab-discount-watch">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className={T_SECTION}>GrabFood store-funded discount · Manila</h2>
          <p className={T_BODY}>
            The share of each day&apos;s GrabFood order value the store paid as discount. HQ sets it at{" "}
            {pct(data?.target_rate ?? 0.5)}. A day above {pct(data?.alert_rate ?? 0.52)}, or with{" "}
            {data?.high_orders ?? 10} or more orders discounted above {pct(data?.high_order_rate ?? 0.6)}, is
            sent to HQ on Discord once, the evening after (Grab&apos;s data comes in at about 18:00–20:00).
          </p>
          {data && (
            <p className={T_CAPTION} data-testid="grab-discount-recipients">
              Sent to: {data.recipients.join(", ")} · data to{" "}
              {data.stores.map((s) => `${s.name} ${s.last_day.slice(5)}`).join(", ")}
            </p>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-red-400">Could not load: {error}</p>}
      {!data && !error && (
        <div className="flex items-center gap-2 text-sm opacity-60">
          <RefreshCw className="w-4 h-4 animate-spin" /> Loading…
        </div>
      )}

      {data && (data.stale?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200 space-y-1" data-testid="grab-data-stale">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4" /> GrabFood data has stopped
          </p>
          <p>
            {data.stale!.map((s) => `${s.name} (last ${s.last_day || "none"})`).join(", ")}. The Grab Merchant login
            for {data.stale!.length === 1 ? "this store" : "these stores"} has most likely expired, so the days below
            stop there and nothing new is checked. HQ is told on Discord once a day until it is renewed. Run Check Now
            does not fetch this data.
          </p>
        </div>
      )}

      {data && (
        <>
          <div>
            <h3 className="text-sm font-semibold text-white mb-2">Alerts</h3>
            {data.alerts.length === 0 ? (
              <p className={`${T_BODY} flex items-center gap-2`}>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" /> No day has gone above the line.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-sm [&_th]:px-2 [&_td]:px-2 [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap" data-testid="grab-discount-alerts">
                  <thead>
                    <tr>
                      <th className={`${TABLE_HEADER} text-left`}>Day</th>
                      <th className={`${TABLE_HEADER} text-left`}>Store</th>
                      <th className={`${TABLE_HEADER} text-right`}>Discount</th>
                      <th className={`${TABLE_HEADER} text-right`}>Orders</th>
                      <th className={`${TABLE_HEADER} text-left`}>Orders above {pct(data.high_order_rate)}</th>
                      <th className={`${TABLE_HEADER} text-right`}>More than at {pct(data.target_rate)}</th>
                      <th className={`${TABLE_HEADER} text-left`}>Discord</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.alerts.map((a) => (
                      <tr key={a.id} className={TABLE_ROW}>
                        <td className={TABLE_CELL}>{a.day}</td>
                        <td className={TABLE_CELL}>{data.stores.find((s) => s.code === a.store_code)?.name || a.store_code}</td>
                        <td className={`${TABLE_CELL} text-right tabular-nums`}><span className="text-red-300 font-semibold">{pct(a.rate)}</span></td>
                        <td className={`${TABLE_CELL} text-right tabular-nums`}>{a.orders}</td>
                        <td className={TABLE_CELL}>
                          {a.high_orders}
                          {a.first_high_at ? ` (${hhmm(a.first_high_at)}–${hhmm(a.last_high_at)})` : ""}
                        </td>
                        <td className={`${TABLE_CELL} text-right tabular-nums`}>{peso(a.excess_discount)}</td>
                        <td className={TABLE_CELL}>
                          {a.notify_error === "recorded without a message" ? (
                            <span className={BADGE_WARNING}>Found later, not sent</span>
                          ) : a.notified_at && !a.notify_error ? (
                            <span className={BADGE_SUCCESS}>Sent {a.notified_at.slice(5, 16)}</span>
                          ) : (
                            <span className={BADGE_ERROR}>
                              <AlertTriangle className="w-3 h-3" /> {a.notify_error || "Not sent"}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-white mb-2">Last 30 days</h3>
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full min-w-[420px] text-sm [&_th]:px-2 [&_th]:whitespace-nowrap [&_td]:whitespace-nowrap" data-testid="grab-discount-days">
                <thead>
                  <tr>
                    <th className={`${TABLE_HEADER} text-left`}>Day</th>
                    {data.stores.map((s) => (
                      <th key={s.code} className={`${TABLE_HEADER} text-right`}>{s.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.days.map((d) => (
                    <tr key={d.day} className={TABLE_ROW}>
                      <td className={TABLE_CELL}>{d.day}</td>
                      {data.stores.map((s) => {
                        const c = d.stores[s.code];
                        return (
                          <td key={s.code} className={`${TABLE_CELL} text-right tabular-nums px-2 rounded ${cellClass(c, data.target_rate)}`}
                              title={c ? `${c.orders} orders · ${peso(c.store_discount)} of ${peso(c.order_value)}` : "no data"}>
                            <span className={c?.flagged ? "text-red-300" : c && c.rate > data.target_rate + 0.005 ? "text-amber-300" : ""}>{c ? pct(c.rate) : "—"}</span>
                            {c && <span className="ml-1 text-[11px] text-zinc-500">{c.orders}</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className={`${T_CAPTION} mt-2`}>Small number: orders that day. Red: a day sent to HQ. Amber: above {pct(data.target_rate)} but under the line.</p>
          </div>
        </>
      )}
    </section>
  );
}
