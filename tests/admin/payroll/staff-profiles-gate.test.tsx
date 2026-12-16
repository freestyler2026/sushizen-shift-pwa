// tests/admin/payroll/staff-profiles-gate.test.tsx
//
// Peter, 2026-12-16: the new payroll officer (a STAFF login holding the
// Payroll Officer role) needs to add and edit Manila staff profiles. The
// server already let him; the page sent him back to /week on his login role.

import React from "react";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const auth = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getAuth: vi.fn(() => auth.current), getAuthHeaders: vi.fn(() => ({})) };
});
vi.mock("@/lib/api", () => ({ API_BASE: "" }));

const mockFetch = vi.fn();
Object.defineProperty(globalThis, "fetch", { writable: true, configurable: true, value: mockFetch });

import StaffProfilesPage from "@/app/admin/payroll/manila/staff-profiles/page";
import DtrUploadPage from "@/app/admin/payroll/manila/dtr-upload/page";
import { routerMock } from "../../setup";

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body, text: async () => "", headers: new Headers(), clone() { return this as Response; } } as unknown as Response;
}

describe("Manila Staff Profiles gate", () => {
  beforeEach(() => {
    routerMock.replace.mockClear();
    mockFetch.mockReset();
    mockFetch.mockImplementation(() => Promise.resolve(ok([])));
  });
  afterEach(() => cleanup());

  it("lets a STAFF login with the payroll channel in, with Add Staff", async () => {
    auth.current = { staffName: "Payroll Officer", city: "manila", role: "STAFF", accessToken: "t",
      permissions: ["channel.admin.payroll.view", "channel.admin.payroll.manage"] };
    render(<StaffProfilesPage />);
    expect(await screen.findByText(/Add Staff/)).toBeTruthy();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(routerMock.replace).not.toHaveBeenCalledWith("/week");
  });

  it("still sends a STAFF login without the payroll channel to /week", async () => {
    auth.current = { staffName: "Someone", city: "manila", role: "STAFF", accessToken: "t", permissions: [] };
    render(<StaffProfilesPage />);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith("/week"));
  });

  it("lets the payroll officer into Manila DTR Upload too", async () => {
    auth.current = { staffName: "Payroll Officer", city: "manila", role: "STAFF", accessToken: "t",
      permissions: ["channel.admin.payroll.view", "channel.admin.payroll.manage"] };
    render(<DtrUploadPage />);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(routerMock.replace).not.toHaveBeenCalledWith("/week");
  });

  it("still sends a STAFF login without the payroll channel away from DTR Upload", async () => {
    auth.current = { staffName: "Someone", city: "manila", role: "STAFF", accessToken: "t", permissions: [] };
    render(<DtrUploadPage />);
    await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith("/week"));
  });
});
