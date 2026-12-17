// The store-funded GrabFood discount on the Aggregator Price Monitor (owner, 2026-12-15):
// Taft ran at 75% from 11/17 to 11/21 and nobody knew; HQ sees each store-day and the alerts.
import React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => ({ staffName: "Yusuke Uejima", role: "HQ", city: "dubai", accessToken: "t" }),
}));

import GrabDiscountWatch from "@/app/admin/aggregator-price-monitor/GrabDiscountWatch";

const cell = (rate: number, flagged = false) => ({
  rate, orders: 100, order_value: 140000, store_discount: 140000 * rate, excess_discount: 0, high_orders: 0, flagged });

global.fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
  ok: true, target_rate: 0.5, alert_rate: 0.52, high_order_rate: 0.6, high_orders: 10,
  stores: [{ code: "TAFT", name: "Taft", last_day: "2026-12-12" }, { code: "PAR", name: "Paranaque", last_day: "2026-12-11" }],
  days: [
    { day: "2026-11-18", stores: { TAFT: cell(0.739, true), PAR: cell(0.494) } },
    { day: "2026-11-16", stores: { TAFT: cell(0.496), PAR: cell(0.494) } },
  ],
  alerts: [{ id: 1, store_code: "TAFT", day: "2026-11-18", orders: 127, order_value: 188277, store_discount: 139094,
             rate: 0.7388, high_orders: 119, first_high_at: "2026-11-18 10:02:00", last_high_at: "2026-11-18 22:41:00",
             excess_discount: 44956, notified_at: "2026-12-15 15:00:00+00:00", notify_error: "recorded without a message" }],
  stale: [{ code: "TAFT", name: "Taft", last_day: "2026-12-12", days_behind: 4, session: "taft" }],
  recipients: ["Ayako Nishimura", "Yukihiro Nishimura", "Yuri Yamada", "Yusuke Uejima"],
}) } as Response)) as unknown as typeof fetch;

describe("GrabFood store-funded discount", () => {
  it("lists the alert, the day in red, and who is told", async () => {
    render(<GrabDiscountWatch />);
    const alerts = await screen.findByTestId("grab-discount-alerts");
    expect(within(alerts).getByText("73.9%")).toBeTruthy();
    expect(within(alerts).getByText("Found later, not sent")).toBeTruthy();
    expect(within(alerts).getByText("119 (10:02–22:41)")).toBeTruthy();
    const days = screen.getByTestId("grab-discount-days");
    const red = within(days).getAllByText("73.9%")[0].closest("td");
    expect(red?.className).toContain("bg-red-500/15");
    expect(screen.getByTestId("grab-discount-recipients").textContent).toContain("Yusuke Uejima");
  });

  // yuejim, 2026-12-16: the days stopped at 12-13 and Run Check Now did not move them.
  it("says when the data has stopped, and that Run Check Now does not fetch it", async () => {
    render(<GrabDiscountWatch />);
    const banner = await screen.findByTestId("grab-data-stale");
    expect(banner.textContent).toContain("Taft (last 2026-12-12)");
    expect(banner.textContent).toContain("Run Check Now");
  });
});
