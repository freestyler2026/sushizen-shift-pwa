// Mahalo, 2026-11-28: Taft's December shifts start at 06:00, 06:30, 07:00 and
// 07:30. The Draft grid began at 08 and offered no earlier start.
//
// Also: the Count row stepped hour by hour from start_hour, so a half-hour
// start (Taft's 15:30-00:30) was never counted in any hour.

import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

vi.mock("lucide-react", async () => (await import("#tests/lucide-mock")).lucideMock());

import ShiftScheduleView, { type DraftRow } from "@/app/admin/draft/ShiftScheduleView";

const row = (id: string, start: number, end: number, staff: string): DraftRow =>
  ({ id, work_date: "2026-12-01", staff_name: staff, role: "Cook", start_hour: start, end_hour: end });

function grid(rows: DraftRow[]) {
  render(<ShiftScheduleView rows={rows} month="2026-12" versionId="v1"
    onUpdateRow={vi.fn()} onDeleteRow={vi.fn()} onAddRow={vi.fn()} />);
  const table = screen.getAllByRole("table")[0];
  const heads = within(table).getAllByRole("columnheader").map((h) => h.textContent);
  const count = within(table).getByText("Count").closest("tr")!;
  const cells = Array.from(count.querySelectorAll("td")).slice(2, 2 + heads.length - 4).map((c) => c.textContent);
  const at = (label: string) => cells[heads.indexOf(label) - 2];
  return { heads, at };
}

describe("Draft grid: early starts", () => {
  it("begins at 06 and counts a 06:00 start", () => {
    const { heads, at } = grid([row("a", 6, 15, "Early Cook")]);
    expect(heads.slice(2, 5)).toEqual(["06", "07", "08"]);
    expect(at("06")).toBe("1");
    expect(at("14")).toBe("1");
    expect(at("15")).toBe("");
  });

  it("counts a half-hour start from the next full hour, like its bar", () => {
    const { at } = grid([row("a", 15.5, 24.5, "Late Cook"), row("b", 6.5, 15.5, "Early Cook")]);
    expect(at("15")).toBe("1");                     // Early Cook; Late Cook starts 15:30
    expect(at("16")).toBe("1");
    expect(at("00+")).toBe("1");
    expect(at("06")).toBe("");
    expect(at("07")).toBe("1");
  });

  it("offers 06:00, 06:30, 07:00 and 07:30 as start times", () => {
    grid([row("a", 9, 18, "Some Cook")]);
    fireEvent.click(screen.getAllByTitle("Edit: 09–18")[0]);
    fireEvent.click(screen.getByText("09:00"));
    const labels = screen.getAllByRole("option").map((o) => o.textContent);
    expect(labels.slice(0, 5)).toEqual(["06:00", "06:30", "07:00", "07:30", "08:00"]);
  });
});
