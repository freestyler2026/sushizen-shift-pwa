// Owner, 2026-12-11: SSO-233 (Paranaque) holds Taft's delivery. Back office
// corrects the received quantities, with a reason.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("@/lib/auth", () => ({ getAuthHeaders: () => ({}) }));

import ReceivedFix from "@/components/store-supplier/ReceivedFix";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(b) } as Response);
beforeEach(() => mockFetch.mockReset());

const items = [
  { id: 1, item_name: "Fresh Salmon Fillet", unit: "kg", qty_received: 12.7 },
  { id: 2, item_name: "Mango", unit: "kg", qty_received: 7 },
];

describe("Correcting received quantities", () => {
  it("sends only the lines that changed, with the reason", async () => {
    mockFetch.mockImplementation(() => ok({ ok: true, order: { id: 233 } }));
    const onChanged = vi.fn();
    render(<ReceivedFix orderId={233} items={items} onChanged={onChanged} />);
    fireEvent.click(screen.getByText("Correct received quantities"));
    const save = () => screen.getByText(/^Save \d+ change/).closest("button")!;
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Fresh Salmon Fillet received"), { target: { value: "11.2" } });
    expect(save().disabled).toBe(true);                       // no reason yet
    fireEvent.change(screen.getByLabelText("Reason for the correction"), { target: { value: "Taft's delivery was entered" } });
    expect(screen.getByText("Save 1 change")).toBeTruthy();
    fireEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith({ id: 233 }));
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("/api/admin/store-supplier/orders/233/received-fix");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual(
      { reason: "Taft's delivery was entered", items: [{ item_id: 1, qty_received: 11.2 }] });
  });

  it("refuses a negative quantity before sending", () => {
    render(<ReceivedFix orderId={233} items={items} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByText("Correct received quantities"));
    fireEvent.change(screen.getByLabelText("Mango received"), { target: { value: "-1" } });
    expect(screen.getByText(/0 or more/)).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
