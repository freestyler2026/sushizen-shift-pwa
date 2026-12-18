"use client";

/**
 * Retired (owner, 2026-12-17). This screen showed 14-day probation cycles that ran at
 * check-out and wrote a PHP 2,000 "bonus" into the old meal-allowance ledger. Nobody
 * paid from there -- Camilla paid the real 2,000 by hand -- absences were counted only
 * at a check-out, and 149 cycles never closed. The 2,000 is now judged from payroll
 * attendance in HR Onboarding → Transport support. The old cycles stay in the
 * database (staff_probation) but are no longer updated.
 */
import Link from "next/link";
import { GLASS_CARD, T_PAGE_TITLE } from "@/lib/ui-tokens";

export default function ProbationRetired() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-6">
      <h1 className={T_PAGE_TITLE}>Probation</h1>
      <div className={`${GLASS_CARD} space-y-3 p-5 text-sm text-zinc-300`} data-testid="probation-retired">
        <p>
          The new-hire PHP 2,000 is now in <strong className="text-white">HR Onboarding → Transport support</strong>.
          It is judged from payroll attendance: the first 14 days from the first clock-in, with no lateness and no unexcused absence (one try only).
          HR records each payment there, and payroll decides any PHP 1,000 taken back in month 1 or month 2.
        </p>
        <p className="text-zinc-400">
          The cycles that used to show here are no longer updated. Hire dates are confirmed in HR Onboarding → Employee profiles.
        </p>
        <Link href="/admin/hr/onboarding?tab=transport" className="inline-block text-violet-300 hover:text-violet-200">
          Open Transport support →
        </Link>
      </div>
    </main>
  );
}
