// Aliana Manuel, 2026-12-11: Taft's invoice was received under Paranaque's
// order and could not be taken off. Back office replaces or removes it.
import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock({}));
vi.mock("@/lib/auth", () => ({ getAuthHeaders: () => ({}), getUploadHeaders: () => ({}) }));
vi.mock("@/lib/image-compress", () => ({
  prepareUpload: async (f: File) => f,
  readError: async (_r: Response, d: string) => d,
}));

import InvoiceFix from "@/components/store-supplier/InvoiceFix";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(b) } as Response);

beforeEach(() => mockFetch.mockReset());

const base = { orderId: 233, store: "PAR", orderDate: "2026-10-05", hasInvoice: true, canFix: true, changes: [] };

describe("Replacing or removing an order's invoice", () => {
  it("uploads the right photo and replaces the wrong one, with a reason", async () => {
    mockFetch.mockImplementation((url: string) => String(url).includes("upload-invoice-photo")
      ? ok({ ok: true, photo_url: "https://drive/par" })
      : ok({ ok: true, action: "replaced", order: { id: 233 } }));
    const onChanged = vi.fn();
    render(<InvoiceFix {...base} onChanged={onChanged} />);
    fireEvent.click(screen.getByText("Replace invoice"));
    const replace = screen.getByText("Replace").closest("button")!;
    expect(replace.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Correct invoice photo"), { target: { files: [new File(["x"], "inv.jpg", { type: "image/jpeg" })] } });
    expect(await screen.findByText("View the new photo")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Invoice number"), { target: { value: "02767" } });
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Taft's invoice under Paranaque's order" } });
    fireEvent.click(replace);
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith({ id: 233 }));
    const call = mockFetch.mock.calls.find((c) => String(c[0]).endsWith("/233/invoice/change"))!;
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual(
      { reason: "Taft's invoice under Paranaque's order", invoice_photo_url: "https://drive/par", invoice_number: "02767" });
  });

  it("removes it with only a reason, and says why the server refused", async () => {
    mockFetch.mockImplementation(() => ok({ detail: "Only a received order has an invoice to change." }, 409));
    render(<InvoiceFix {...base} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByText("Remove invoice"));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Not this branch's invoice" } });
    fireEvent.click(screen.getByText("Remove").closest("button")!);
    expect(await screen.findByText(/Only a received order/)).toBeTruthy();
    expect(JSON.parse(String((mockFetch.mock.calls[0][1] as RequestInit).body))).toEqual({ reason: "Not this branch's invoice" });
  });

  it("shows the history to everyone and the buttons only to back office", () => {
    render(<InvoiceFix {...base} canFix={false} onChanged={vi.fn()} changes={[{
      action: "replaced", old_number: "02768", old_photo_url: "https://drive/taft", new_number: "02767",
      new_photo_url: "https://drive/par", reason: "Taft's invoice", changed_by: "Aliana Manuel", changed_at: "2026-12-11T06:00:00Z" }]} />);
    expect(screen.queryByText("Replace invoice")).toBeNull();
    expect(screen.getByText("Invoice replaced by Aliana Manuel")).toBeTruthy();
    expect(screen.getByText(/was 02768 → 02767/)).toBeTruthy();
    expect(screen.getByText("old photo").getAttribute("href")).toBe("https://drive/taft");
  });
});
