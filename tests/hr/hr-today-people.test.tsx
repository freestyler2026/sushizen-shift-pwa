// HR Today names who each line is about (yuejim, 2026-12-14): both onboarding
// lines opened the same list and it was not clear who either was about.
import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getAuth: () => ({ staffName: "Peter Villafuerte", role: "HQ", city: "manila" }),
  getAuthHeaders: () => ({}),
  canAccessAdminNav: () => true,
}));
vi.mock("@/lib/api", () => ({ API_BASE: "" }));

import HrTodayPage from "@/app/admin/hr/today/page";

global.fetch = vi.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({
  city: "manila", item_count: 1, red_count: 1, items: [{
    key: "followups", title: "2 new hires with follow-up talks overdue",
    detail: "Check-in talks (Day 1 to 1 month, PIC consultation) — …", count: 2, severity: "red",
    href: "/admin/hr/onboarding",
    people: [{ name: "Angelo Terminez", href: "/admin/hr/onboarding?open=o2&section=followup" },
             { name: "Joshua Angelo C. Dayrit", href: "/admin/hr/onboarding?open=o3&section=followup" }],
  }] }) } as Response)) as unknown as typeof fetch;

describe("HR Today", () => {
  it("links each person on a line to their own record", async () => {
    render(<HrTodayPage />);
    const row = await screen.findByTestId("people-followups");
    const links = Array.from(row.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toEqual([
      ["Angelo Terminez", "/admin/hr/onboarding?open=o2&section=followup"],
      ["Joshua Angelo C. Dayrit", "/admin/hr/onboarding?open=o3&section=followup"],
    ]);
    // The line itself still opens the page that owns it.
    expect(screen.getByText("2 new hires with follow-up talks overdue").closest("a")?.getAttribute("href"))
      .toBe("/admin/hr/onboarding");
  });
});
