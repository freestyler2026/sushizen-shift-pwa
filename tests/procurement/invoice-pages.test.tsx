// An invoice printed on two sheets under one number (Kanan, Dubai, 2026-12-11):
// ROYAL HYGIENE LLC 78741, twelve lines on one photo and the total on the other.
// Approving the second said "already held by another approved photo" and sent
// nothing to the Hub. The reviewer can now add it as a page of the first.
import React from "react";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import DriveInvoiceModal from "@/components/DriveInvoiceModal";

const mockFetch = vi.fn();
global.fetch = mockFetch as unknown as typeof fetch;
const ok = (b: unknown, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: async () => b } as Response);

function invoice(over: Record<string, unknown> = {}) {
  return {
    id: 6827, drive_file_id: "f1", drive_file_name: "IMG_20261029_5.jpg", drive_web_url: "", store_name: "Warehouse",
    city: "dubai", uploaded_at: "2026-10-29T11:25:24Z", ocr_status: "done", vendor_name: "ROYAL HYGIENE LLC",
    invoice_number: "78741", invoice_date: "2026-10-29", due_date: null, total_amount: null, currency: "AED",
    line_items: [], confidence_notes: [], review_status: "pending_review", reviewed_by: "", reviewed_at: null, notes: "",
    ...over,
  } as never;
}

const MAIN = { id: 6826, vendor_name: "ROYAL HYGIENE LLC", invoice_number: "78741", invoice_date: "2026-10-29",
  total_amount: 3663.45, store_name: "Warehouse", lines: 1 };

function serve(pages: Record<string, unknown>, putBody: Record<string, unknown> = { ok: true }) {
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/pages")) return ok({ ok: true, ...pages });
    if (u.endsWith("/attach-page")) return ok({ ok: true, main_id: 6826 });
    if (u.endsWith("/detach-page")) return ok({ ok: true, main_id: 6826 });
    if (u.includes("/drive-invoices/stores")) return ok({ ok: true, stores: ["Warehouse"] });
    if (init?.method === "PUT") return ok(putBody);
    return ok({ ok: true });
  });
}
const calls = (end: string) => mockFetch.mock.calls.filter((c) => String(c[0]).endsWith(end));

describe("A second sheet of the same invoice", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it("offers to add the photo as a page of the approved one, and does it", async () => {
    serve({ page_of: null, pages: [], duplicate_of: null, main_candidate: MAIN });
    const onUpdated = vi.fn();
    render(<DriveInvoiceModal invoice={invoice()} authHeaders={{}} onClose={() => {}} onUpdated={onUpdated} />);
    expect(await screen.findByTestId("invoice-page-offer")).toBeTruthy();
    expect(screen.getByText(/already approved as/).textContent).toMatch(/row #6826 \(AED 3,663.45, 1 line\)/);
    fireEvent.click(screen.getByText("Add as another page of row #6826"));
    await waitFor(() => expect(calls("/attach-page")).toHaveLength(1));
    expect(JSON.parse(String((calls("/attach-page")[0][1] as RequestInit).body))).toEqual({ main_id: 6826 });
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(expect.objectContaining({ review_status: "approved", total_amount: null })));
  });

  it("asks on Approve when the Hub already holds the number for the same supplier", async () => {
    serve({ page_of: null, pages: [], duplicate_of: null, main_candidate: null }, {
      ok: true, to_hub: { skipped_number_held: [{ invoice_no: "78741", held_by: "ROYAL HYGIENE LLC",
        why: "another approved photo", held_by_invoice_id: 6826, same_supplier: true }] } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    render(<DriveInvoiceModal invoice={invoice()} authHeaders={{}} onClose={() => {}} onUpdated={() => {}} />);
    fireEvent.click(await screen.findByText("Approve"));
    await waitFor(() => expect(calls("/attach-page")).toHaveLength(1));
    expect(confirm.mock.calls[0][0]).toMatch(/ANOTHER PAGE/);
    expect(alert).not.toHaveBeenCalled();
    confirm.mockRestore(); alert.mockRestore();
  });

  it("keeps the old warning when the reviewer says it is not a page", async () => {
    serve({ page_of: null, pages: [], duplicate_of: null, main_candidate: null }, {
      ok: true, to_hub: { skipped_number_held: [{ invoice_no: "78741", held_by: "ROYAL HYGIENE LLC",
        why: "another approved photo", held_by_invoice_id: 6826, same_supplier: true }] } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
    render(<DriveInvoiceModal invoice={invoice()} authHeaders={{}} onClose={() => {}} onUpdated={() => {}} />);
    fireEvent.click(await screen.findByText("Approve"));
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(calls("/attach-page")).toHaveLength(0);
    confirm.mockRestore(); alert.mockRestore();
  });

  it("says when a photo is a page, and can undo it", async () => {
    serve({ page_of: 6826, pages: [], duplicate_of: null, main_candidate: null });
    render(<DriveInvoiceModal invoice={invoice({ review_status: "approved" })} authHeaders={{}} onClose={() => {}} onUpdated={() => {}} />);
    expect(await screen.findByText(/Page of row #6826/)).toBeTruthy();
    fireEvent.click(screen.getByText(/Not a page of it/));
    await waitFor(() => expect(calls("/detach-page")).toHaveLength(1));
  });
});
