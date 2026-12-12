"use client";

/**
 * The item name of a Store → CK catalogue row, picked from the names the CK
 * already uses: the Item Master's Central Kitchen tab and CK Par Levels.
 *
 * Owner, 2026-12-13: a store→CK order is priced by name (and unit), so a CK
 * price typed as "Salmon main portion" next to an Item Master "Salmon Main
 * Portion" prices nothing, and the store's order to the CK -- and the
 * franchise invoice built from it -- goes out at 0. Typing it was the mistake
 * to make impossible.
 *
 * The unit comes with the pick, from the Item Master (the unit the store
 * counts and orders in), or from CK Par Levels when the Item Master has none.
 */

import { useEffect, useMemo, useState } from "react";

import SelectDark from "@/components/SelectDark";
import { API_BASE } from "@/lib/api";
import { getAuthHeaders } from "@/lib/auth";
import { withCity, asInventoryCity } from "@/lib/daily-inventory-city";
import { SELECT_CLASS } from "@/lib/ui-tokens";

export interface CkName {
  name: string;
  unit: string;
  inItemMaster: boolean;
  inParLevels: boolean;
}

const key = (s: string) => s.trim().toLowerCase();

/** One list of CK names, the Item Master's spelling first. */
export function mergeCkNames(
  itemMaster: { item_name: string; default_unit?: string | null; is_active?: boolean }[],
  parLevels: { item_name: string; unit?: string | null }[],
): CkName[] {
  const out = new Map<string, CkName>();
  for (const it of itemMaster) {
    if (it.is_active === false || !it.item_name?.trim()) continue;
    const k = key(it.item_name);
    if (!out.has(k)) out.set(k, { name: it.item_name.trim(), unit: (it.default_unit || "").trim(), inItemMaster: true, inParLevels: false });
  }
  for (const r of parLevels) {
    if (!r.item_name?.trim()) continue;
    const k = key(r.item_name);
    const hit = out.get(k);
    if (hit) { hit.inParLevels = true; if (!hit.unit) hit.unit = (r.unit || "").trim(); }
    else out.set(k, { name: r.item_name.trim(), unit: (r.unit || "").trim(), inItemMaster: false, inParLevels: true });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The CK name this text is, spelt as the list spells it; null if none. */
export function findCkName(names: CkName[], text: string | undefined): CkName | null {
  const k = key(text || "");
  return k ? names.find((n) => key(n.name) === k) ?? null : null;
}

function where(n: CkName): string {
  if (n.inItemMaster && n.inParLevels) return "Item Master + CK Par Levels";
  return n.inItemMaster ? "Item Master" : "CK Par Levels only";
}

interface Props {
  city: string;
  value: string;
  onPick: (n: CkName) => void;
  /** Names that already have a CK price, to say so in the list. */
  priced?: Set<string>;
  /** Reports the loaded list, so the form can refuse a name not in it. */
  onLoaded?: (names: CkName[]) => void;
}

export default function CkItemPicker({ city, value, onPick, priced, onLoaded }: Props) {
  const [names, setNames] = useState<CkName[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let gone = false;
    (async () => {
      setNames(null);
      setError("");
      const c = asInventoryCity(city);
      const headers = getAuthHeaders();
      try {
        const [im, pl] = await Promise.all([
          fetch(API_BASE + withCity("/api/daily-inventory/items?source_type=ck&active_only=true", c), { headers, cache: "no-store" }),
          fetch(`${API_BASE}/api/admin/ck/par-levels?city=${c}&item_type=ck_produced`, { headers, cache: "no-store" }),
        ]);
        if (!im.ok) throw new Error(`Could not read the Item Master (${im.status}).`);
        const imRows = (await im.json()) as { item_name: string; default_unit?: string; is_active?: boolean }[];
        // CK Par Levels is a help, not a requirement: without it the Item
        // Master's names are still the right ones.
        const plRows = pl.ok ? (((await pl.json()) as { rows?: { item_name: string; unit?: string | null }[] }).rows ?? []) : [];
        const merged = mergeCkNames(Array.isArray(imRows) ? imRows : [], plRows);
        if (!gone) { setNames(merged); onLoaded?.(merged); }
      } catch (e) {
        if (!gone) setError(e instanceof Error ? e.message : "Could not read the CK item names.");
      }
    })();
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city]);

  const current = names ? findCkName(names, value) : null;
  const options = useMemo(() => {
    const list = (names ?? []).map((n) => {
      const bits = [n.unit || "no unit", where(n)];
      if (priced?.has(key(n.name))) bits.push("already priced");
      return { value: n.name, label: `${n.name}  ·  ${bits.join(" · ")}` };
    });
    // A row saved before this picker, under a name no list has: show it, so
    // opening it to fix the price does not blank the name.
    if (value.trim() && names && !current) list.unshift({ value, label: `${value} (current — not on Item Master or CK Par Levels)` });
    return [{ value: "", label: names ? "— Pick a CK item —" : "Loading CK items…" }, ...list];
  }, [names, priced, value, current]);

  if (error) {
    return <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>;
  }
  return (
    <div className="space-y-1">
      <SelectDark
        className={SELECT_CLASS}
        aria-label="CK item"
        value={current ? current.name : value}
        onChange={(v) => { const n = names && findCkName(names, v); if (n) onPick(n); }}
        options={options}
        disabled={!names}
      />
      <p className="text-[11px] text-zinc-500">
        From the Item Master (Central Kitchen) and CK Par Levels, spelt as they are. Not listed? Add it on the
        Item Master&rsquo;s Central Kitchen tab first.
      </p>
      {value.trim() && names && !current && (
        <p className="text-[11px] text-amber-300">
          &ldquo;{value}&rdquo; is not on the Item Master or CK Par Levels, so a store&rsquo;s order to the CK would
          find no price under it. Pick the item it is.
        </p>
      )}
    </div>
  );
}
